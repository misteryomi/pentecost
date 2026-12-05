import OpenAI from 'openai'
import { SYSTEM_PROMPT, outputSchema, parseTranslations, userMessage } from './prompt.ts'
import { TranslationError, type TranslationRequest, type Translations, type Translator } from './types.ts'

export const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1'

/**
 * OpenAI, and OpenRouter (which speaks the same API and gives access to many models
 * with one key).
 */
export class OpenAITranslator implements Translator {
  readonly targets = 'any' as const
  private readonly client: OpenAI

  constructor(
    readonly id: 'openai' | 'openrouter',
    apiKey: string,
    private readonly model: string,
  ) {
    this.client = new OpenAI({
      apiKey,
      baseURL: id === 'openrouter' ? OPENROUTER_BASE_URL : undefined,
      timeout: 30_000,
      maxRetries: 1,
    })
  }

  async translate(req: TranslationRequest): Promise<Translations> {
    try {
      const completion = await this.client.chat.completions.create({
        model: this.model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userMessage(req) },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'translations', strict: true, schema: outputSchema(req.targets) },
        },
      })
      const choice = completion.choices[0]
      if (choice?.message.refusal) throw new TranslationError(`The model declined to translate this sentence: ${choice.message.refusal}`)
      const content = choice?.message.content
      if (!content) throw new TranslationError('The model returned no text.')
      return parseTranslations(content, req.targets)
    } catch (error) {
      throw toTranslationError(error, this.id)
    }
  }
}

export async function listOpenAIModels(id: 'openai' | 'openrouter', apiKey: string): Promise<string[]> {
  const client = new OpenAI({ apiKey, baseURL: id === 'openrouter' ? OPENROUTER_BASE_URL : undefined, timeout: 15_000, maxRetries: 1 })
  try {
    // OpenRouter lists models without checking the key, so check it explicitly.
    if (id === 'openrouter') await client.get('/key')
    const ids: string[] = []
    for await (const model of client.models.list()) ids.push(model.id)
    // OpenAI also lists embedding, image and audio models; keep the chat ones.
    return id === 'openai' ? ids.filter((m) => /^(gpt|o\d|chatgpt)/.test(m) && !/(audio|realtime|image|tts|transcribe|search)/.test(m)).sort().reverse() : ids
  } catch (error) {
    throw toTranslationError(error, id)
  }
}

function toTranslationError(error: unknown, id: string): TranslationError {
  if (error instanceof TranslationError) return error
  const name = id === 'openrouter' ? 'OpenRouter' : 'OpenAI'
  if (error instanceof OpenAI.AuthenticationError) return new TranslationError(`The ${name} API key was not accepted.`, true)
  if (error instanceof OpenAI.PermissionDeniedError) return new TranslationError(`This ${name} key is not allowed to use that model.`, true)
  if (error instanceof OpenAI.NotFoundError) return new TranslationError(`${name} does not know that model. Pick another one.`, true)
  if (error instanceof OpenAI.RateLimitError) return new TranslationError(`${name} rate limit or credit limit reached. Some sentences may be skipped.`)
  if (error instanceof OpenAI.APIConnectionError) return new TranslationError(`Cannot reach ${name}. Check the internet connection.`)
  if (error instanceof OpenAI.APIError) return new TranslationError(`${name} error ${error.status ?? ''}: ${error.message}`)
  return new TranslationError((error as Error)?.message ?? String(error))
}

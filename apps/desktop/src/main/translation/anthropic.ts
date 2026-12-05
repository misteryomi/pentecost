import Anthropic from '@anthropic-ai/sdk'
import { SYSTEM_PROMPT, outputSchema, parseTranslations, userMessage } from './prompt.ts'
import { TranslationError, type TranslationRequest, type Translations, type Translator } from './types.ts'

export const ANTHROPIC_DEFAULT_MODEL = 'claude-opus-5-5'

/** Claude, with the church's own API key. */
export class AnthropicTranslator implements Translator {
  readonly id = 'anthropic'
  readonly targets = 'any' as const
  private readonly client: Anthropic

  constructor(
    apiKey: string,
    private readonly model: string = ANTHROPIC_DEFAULT_MODEL,
  ) {
    // Live captions are useless when late: fail fast and let the next sentence through.
    this.client = new Anthropic({ apiKey, timeout: 30_000, maxRetries: 1 })
  }

  async translate(req: TranslationRequest): Promise<Translations> {
    try {
      const response = await this.client.beta.messages.create({
        model: this.model,
        max_tokens: 16000,
        // If the model declines a sentence for policy reasons, the API retries it on its default fallback model.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: {
          // Translating one sentence is a simple, latency-sensitive task.
          effort: 'low',
          format: { type: 'json_schema', schema: outputSchema(req.targets) },
        },
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: userMessage(req) }],
      })

      if (response.stop_reason === 'refusal') {
        throw new TranslationError(`Claude declined to translate this sentence (${response.stop_details?.category ?? 'no category'}).`)
      }
      const text = response.content.find((b) => b.type === 'text')
      if (!text || text.type !== 'text') throw new TranslationError('Claude returned no text.')
      return parseTranslations(text.text, req.targets)
    } catch (error) {
      throw toTranslationError(error)
    }
  }
}

/** Checks a key and lists the models it can use, newest first. */
export async function listAnthropicModels(apiKey: string): Promise<string[]> {
  const client = new Anthropic({ apiKey, timeout: 15_000, maxRetries: 1 })
  try {
    const ids: string[] = []
    for await (const model of client.models.list({ limit: 100 })) ids.push(model.id)
    return ids
  } catch (error) {
    throw toTranslationError(error)
  }
}

function toTranslationError(error: unknown): TranslationError {
  if (error instanceof TranslationError) return error
  if (error instanceof Anthropic.AuthenticationError) return new TranslationError('The Anthropic API key was not accepted.', true)
  if (error instanceof Anthropic.PermissionDeniedError) return new TranslationError('This Anthropic key is not allowed to use that model.', true)
  if (error instanceof Anthropic.NotFoundError) return new TranslationError('Anthropic does not know that model. Pick another one.', true)
  if (error instanceof Anthropic.RateLimitError) return new TranslationError('Anthropic rate limit reached. Some sentences may be skipped.')
  if (error instanceof Anthropic.APIConnectionError) return new TranslationError('Cannot reach Anthropic. Check the internet connection.')
  if (error instanceof Anthropic.APIError) return new TranslationError(`Anthropic error ${error.status ?? ''}: ${error.message}`)
  return new TranslationError((error as Error)?.message ?? String(error))
}

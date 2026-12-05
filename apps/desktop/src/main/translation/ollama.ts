import { SYSTEM_PROMPT, outputSchema, parseTranslations, userMessage } from './prompt.ts'
import { TranslationError, type TranslationRequest, type Translations, type Translator } from './types.ts'

export const OLLAMA_DEFAULT_URL = 'http://127.0.0.1:11434'

/** A model running on this computer through Ollama. Free and offline; quality depends on the model. */
export class OllamaTranslator implements Translator {
  readonly id = 'ollama'
  readonly targets = 'any' as const

  constructor(
    private readonly baseUrl: string,
    private readonly model: string,
  ) {}

  async translate(req: TranslationRequest): Promise<Translations> {
    const body = {
      model: this.model,
      stream: false,
      // Ollama constrains the output to this JSON schema.
      format: outputSchema(req.targets),
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userMessage(req) },
      ],
    }
    const res = await ollamaFetch(this.baseUrl, '/api/chat', { method: 'POST', body: JSON.stringify(body) }, 60_000)
    const json = (await res.json()) as { message?: { content?: string } }
    const content = json.message?.content
    if (!content) throw new TranslationError('The local model returned no text.')
    try {
      return parseTranslations(content, req.targets)
    } catch (error) {
      throw new TranslationError(`The local model's answer could not be read: ${(error as Error).message}`)
    }
  }
}

export async function listOllamaModels(baseUrl: string): Promise<string[]> {
  const res = await ollamaFetch(baseUrl, '/api/tags', { method: 'GET' }, 5_000)
  const json = (await res.json()) as { models?: Array<{ name: string }> }
  return (json.models ?? []).map((m) => m.name)
}

async function ollamaFetch(baseUrl: string, path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  let res: Response
  try {
    res = await fetch(new URL(path, baseUrl), {
      ...init,
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    throw new TranslationError(`Cannot reach Ollama at ${baseUrl}. Is it installed and running?`)
  }
  if (res.status === 404) throw new TranslationError('Ollama does not have that model. Run "ollama pull <model>" first.', true)
  if (!res.ok) throw new TranslationError(`Ollama error ${res.status}: ${await res.text()}`)
  return res
}

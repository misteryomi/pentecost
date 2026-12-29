import { SYSTEM_PROMPT, outputSchema, parseTranslations, plainMessage, translateGemmaPrompt, userMessage } from './prompt.ts'
import { TranslationError, type TranslationRequest, type Translations, type Translator } from './types.ts'

export const OLLAMA_DEFAULT_URL = 'http://127.0.0.1:11434'
export const OLLAMA_CLOUD_URL = 'https://ollama.com'

/** Models we suggest downloading for use on the laptop, best first. */
export const RECOMMENDED_OLLAMA_MODELS = [
  { tag: 'translategemma:4b', size: '3.3 GB', note: 'Recommended. Made for translation; fine on most laptops. Cannot do Yoruba.' },
  { tag: 'translategemma:12b', size: '8.1 GB', note: 'Better translations. Needs 16 GB of memory; best on a Mac with Apple silicon.' },
  { tag: 'gemma4:e4b', size: 'about 7 GB', note: 'General model; translates all languages in one go. Needs 12 GB of memory.' },
] as const

/**
 * Just after it opens, Ollama accepts connections but can take 30 seconds to answer while it
 * looks for a GPU. When it isn't running at all the connection is refused at once, so waiting
 * this long only costs time when it is starting.
 */
const LOCAL_START_TIMEOUT_MS = 45_000

/** Where Ollama runs: this computer, or Ollama's cloud with an API key. */
export interface OllamaHost {
  baseUrl: string
  apiKey?: string
}

const isCloud = (host: OllamaHost) => Boolean(host.apiKey)
/** TranslateGemma only translates: one target language per request, its own prompt, no context. */
export const isTranslateGemma = (model: string) => /^translategemma/i.test(model)

/**
 * Ollama, on this computer (free, offline) or in Ollama's cloud (pay per use).
 * Local models are kept loaded for the whole service so each sentence isn't slowed by loading.
 */
export class OllamaTranslator implements Translator {
  readonly targets = 'any' as const

  constructor(
    readonly id: 'ollama' | 'ollamacloud',
    private readonly host: OllamaHost,
    private readonly model: string,
  ) {}

  async translate(req: TranslationRequest): Promise<Translations> {
    if (isTranslateGemma(this.model)) return this.translateEach(req)

    const cloud = isCloud(this.host)
    const body = {
      model: this.model,
      stream: false,
      // Ollama's cloud doesn't support structured output: the format goes in the message instead.
      ...(cloud
        ? { messages: [{ role: 'user', content: plainMessage(req) }] }
        : {
            format: outputSchema(req.targets),
            keep_alive: -1,
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              { role: 'user', content: userMessage(req) },
            ],
          }),
    }
    const content = await this.chat(body)
    try {
      return parseTranslations(content, req.targets)
    } catch (error) {
      throw new TranslationError(`The model's answer could not be read: ${(error as Error).message}`)
    }
  }

  /** One request per language. Ollama runs them one after another unless set up for more. */
  private async translateEach(req: TranslationRequest): Promise<Translations> {
    const out: Translations = {}
    const results = await Promise.allSettled(
      req.targets.map(async (target) => {
        const content = await this.chat({
          model: this.model,
          stream: false,
          ...(isCloud(this.host) ? {} : { keep_alive: -1 }),
          messages: [{ role: 'user', content: translateGemmaPrompt(req.text, req.source, target) }],
        })
        out[target] = content.trim()
      }),
    )
    const failed = results.find((r) => r.status === 'rejected')
    if (failed && Object.keys(out).length === 0) throw (failed as PromiseRejectedResult).reason
    return out
  }

  private async chat(body: unknown): Promise<string> {
    const res = await ollamaFetch(this.host, '/api/chat', { method: 'POST', body: JSON.stringify(body) }, 90_000)
    const json = (await res.json()) as { message?: { content?: string } }
    const content = json.message?.content
    if (!content) throw new TranslationError('The model returned no text.')
    return content
  }
}

interface TagsResponse {
  models?: Array<{ name: string; remote_model?: string; remote_host?: string }>
}

/**
 * Models available. On this computer, only those actually downloaded: Ollama also lists
 * cloud models, which would not work offline.
 */
export async function listOllamaModels(host: OllamaHost): Promise<string[]> {
  if (isCloud(host)) await checkCloudKey(host)
  const res = await ollamaFetch(host, '/api/tags', { method: 'GET' }, isCloud(host) ? 15_000 : LOCAL_START_TIMEOUT_MS)
  const json = (await res.json()) as TagsResponse
  const models = (json.models ?? []).filter((m) => isCloud(host) || (!m.remote_model && !m.remote_host)).map((m) => m.name)
  // Translation models first.
  return models.sort((a, b) => Number(isTranslateGemma(b)) - Number(isTranslateGemma(a)))
}

/** The model list on ollama.com is public, so check the key separately. */
async function checkCloudKey(host: OllamaHost): Promise<void> {
  try {
    await ollamaFetch(host, '/api/balance', { method: 'GET' }, 15_000)
  } catch (error) {
    if ((error as TranslationError).permanent) throw error
    // Anything else (e.g. the endpoint moved) isn't proof of a bad key.
  }
}

/** Downloads a model into the local Ollama, reporting bytes as it goes. */
export async function pullOllamaModel(
  host: OllamaHost,
  model: string,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<void> {
  let res: Response
  try {
    res = await fetch(new URL('/api/pull', host.baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model, stream: true }),
      signal,
    })
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error
    throw new TranslationError(`Cannot reach Ollama at ${host.baseUrl}. Is it installed and running?`)
  }
  if (!res.ok || !res.body) throw new TranslationError(`Ollama could not download ${model} (HTTP ${res.status}).`)

  // One JSON object per line: {status, digest?, total?, completed?} or {error}.
  const layers = new Map<string, { done: number; total: number }>()
  let buffer = ''
  const decoder = new TextDecoder()
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true })
    let nl: number
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (!line) continue
      const msg = JSON.parse(line) as { status?: string; digest?: string; total?: number; completed?: number; error?: string }
      if (msg.error) throw new TranslationError(`Ollama could not download ${model}: ${msg.error}`)
      if (msg.digest && msg.total) {
        layers.set(msg.digest, { done: msg.completed ?? 0, total: msg.total })
        let done = 0
        let total = 0
        for (const l of layers.values()) {
          done += l.done
          total += l.total
        }
        onProgress(done, total)
      }
      if (msg.status === 'success') return
    }
  }
}

async function ollamaFetch(host: OllamaHost, path: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const where = isCloud(host) ? 'Ollama Cloud' : `Ollama at ${host.baseUrl}`
  let res: Response
  try {
    res = await fetch(new URL(path, host.baseUrl), {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(host.apiKey ? { authorization: `Bearer ${host.apiKey}` } : {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    throw new TranslationError(isCloud(host) ? 'Cannot reach Ollama Cloud. Check the internet connection.' : `Cannot reach ${where}. Is it installed and running?`)
  }
  if (res.status === 401 || res.status === 403) throw new TranslationError('The Ollama API key was not accepted.', true)
  if (res.status === 404 && path === '/api/chat') throw new TranslationError(`${where} does not have that model.${isCloud(host) ? '' : ' Download it first.'}`, true)
  if (res.status === 429) throw new TranslationError(`${where} is busy or out of credit. Some sentences may be skipped.`)
  if (!res.ok) throw new TranslationError(`${where} error ${res.status}: ${(await res.text()).slice(0, 200)}`)
  return res
}

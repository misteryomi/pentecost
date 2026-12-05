import { ApiError, GoogleGenAI } from '@google/genai'
import { SYSTEM_PROMPT, outputSchema, parseTranslations, plainMessage, userMessage } from './prompt.ts'
import { TranslationError, type TranslationRequest, type Translations, type Translator } from './types.ts'

/**
 * Google's models with the church's own AI Studio key: Gemini, and the open Gemma models,
 * which the free tier allows far more requests for. Gemma takes no system instruction or
 * JSON schema, so its instructions go in the message.
 */
export class GoogleTranslator implements Translator {
  readonly id = 'google'
  readonly targets = 'any' as const
  private readonly ai: GoogleGenAI

  constructor(
    apiKey: string,
    private readonly model: string,
  ) {
    this.ai = new GoogleGenAI({ apiKey })
  }

  async translate(req: TranslationRequest): Promise<Translations> {
    try {
      const gemma = isGemma(this.model)
      const response = await this.ai.models.generateContent({
        model: this.model,
        contents: gemma ? plainMessage(req) : userMessage(req),
        config: gemma
          ? { httpOptions: { timeout: 30_000 } }
          : {
              systemInstruction: SYSTEM_PROMPT,
              responseMimeType: 'application/json',
              responseJsonSchema: outputSchema(req.targets),
              httpOptions: { timeout: 30_000 },
            },
      })
      const text = response.text
      if (!text) {
        const reason = response.candidates?.[0]?.finishReason ?? response.promptFeedback?.blockReason
        throw new TranslationError(`Gemini returned no translation${reason ? ` (${reason})` : ''}.`)
      }
      return parseTranslations(text, req.targets)
    } catch (error) {
      throw toTranslationError(error)
    }
  }
}

export async function listGoogleModels(apiKey: string): Promise<string[]> {
  const ai = new GoogleGenAI({ apiKey })
  try {
    const ids: string[] = []
    const pager = await ai.models.list({ config: { pageSize: 100 } })
    for await (const model of pager) {
      if (model.name && model.supportedActions?.includes('generateContent') && /gemini|gemma/.test(model.name) && !/(embedding|image|tts|audio|live|robotics)/.test(model.name)) {
        ids.push(model.name.replace(/^models\//, ''))
      }
    }
    return ids
  } catch (error) {
    throw toTranslationError(error)
  }
}

export function isGemma(model: string): boolean {
  return /^(models\/)?gemma/i.test(model)
}

function toTranslationError(error: unknown): TranslationError {
  if (error instanceof TranslationError) return error
  if (error instanceof ApiError) {
    if (error.status === 400 && /API key/i.test(error.message)) return new TranslationError('The Google API key was not accepted.', true)
    if (error.status === 401 || error.status === 403) return new TranslationError('The Google API key was not accepted.', true)
    if (error.status === 404) return new TranslationError('Google does not know that model. Pick another one.', true)
    if (error.status === 429) return new TranslationError('Google rate limit reached. Some sentences may be skipped.')
    return new TranslationError(`Google error ${error.status}: ${error.message}`)
  }
  return new TranslationError((error as Error)?.message ?? String(error))
}

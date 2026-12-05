import { ANTHROPIC_DEFAULT_MODEL, AnthropicTranslator, listAnthropicModels } from './anthropic.ts'
import { GoogleTranslator, listGoogleModels } from './google.ts'
import { OllamaTranslator, listOllamaModels } from './ollama.ts'
import { OpenAITranslator, listOpenAIModels } from './openai.ts'
import type { Translator } from './types.ts'
import type { ProviderId } from '../../shared/ipc.ts'

export interface ProviderInfo {
  id: ProviderId
  name: string
  needsKey: boolean
  /** Where a church gets a key. */
  keyUrl?: string
  note: string
}

export const PROVIDERS: ProviderInfo[] = [
  { id: 'demo', name: 'Demo (no AI)', needsKey: false, note: 'Prepared translations of the demo sermon only.' },
  { id: 'anthropic', name: 'Claude (Anthropic)', needsKey: true, keyUrl: 'https://platform.claude.com/settings/keys', note: 'Your church’s Anthropic API key.' },
  { id: 'openai', name: 'OpenAI', needsKey: true, keyUrl: 'https://platform.openai.com/api-keys', note: 'Your church’s OpenAI API key.' },
  { id: 'google', name: 'Google Gemini', needsKey: true, keyUrl: 'https://aistudio.google.com/apikey', note: 'Your church’s Google AI Studio key.' },
  { id: 'openrouter', name: 'OpenRouter', needsKey: true, keyUrl: 'https://openrouter.ai/keys', note: 'One key for models from many companies.' },
  { id: 'ollama', name: 'Ollama (this computer)', needsKey: false, note: 'Free and offline. Needs Ollama installed and a capable computer.' },
]

export function createTranslator(provider: ProviderId, model: string, key: string | null, ollamaUrl: string): Translator | null {
  switch (provider) {
    case 'anthropic':
      return key ? new AnthropicTranslator(key, model || ANTHROPIC_DEFAULT_MODEL) : null
    case 'openai':
    case 'openrouter':
      return key && model ? new OpenAITranslator(provider, key, model) : null
    case 'google':
      return key && model ? new GoogleTranslator(key, model) : null
    case 'ollama':
      return model ? new OllamaTranslator(ollamaUrl, model) : null
    case 'demo':
      return null
  }
}

/** Lists models the key can use. Also the way a key is checked before it is saved. */
export function listModels(provider: ProviderId, key: string | null, ollamaUrl: string): Promise<string[]> {
  switch (provider) {
    case 'anthropic':
      return listAnthropicModels(key ?? '')
    case 'openai':
    case 'openrouter':
      return listOpenAIModels(provider, key ?? '')
    case 'google':
      return listGoogleModels(key ?? '')
    case 'ollama':
      return listOllamaModels(ollamaUrl)
    case 'demo':
      return Promise.resolve([])
  }
}

/** A sensible starting model from the ones a key can use; the church can change it. */
export function suggestModel(provider: ProviderId, models: string[]): string {
  const pick = (...patterns: RegExp[]) => {
    for (const p of patterns) {
      const found = models.find((m) => p.test(m))
      if (found) return found
    }
    return models[0] ?? ''
  }
  switch (provider) {
    case 'anthropic':
      return models.includes(ANTHROPIC_DEFAULT_MODEL) ? ANTHROPIC_DEFAULT_MODEL : pick(/opus/, /sonnet/)
    case 'openrouter':
      return pick(new RegExp(`anthropic/${ANTHROPIC_DEFAULT_MODEL}`), /anthropic\/claude/)
    case 'google':
      return pick(/flash$/, /flash/, /pro/)
    case 'openai':
      return pick(/mini/, /^gpt/)
    default:
      return models[0] ?? ''
  }
}

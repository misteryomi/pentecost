import type { Caption, LangCode, Language } from '@pentecost/protocol'

export type DeliveryMode = 'local' | 'internet'

export type ProviderId = 'demo' | 'anthropic' | 'openai' | 'google' | 'openrouter' | 'ollama' | 'ollamacloud'

export interface Settings {
  church: string
  title: string
  source: LangCode
  /** Languages offered to listeners. */
  languages: LangCode[]
  /** local: this computer serves phones over the church Wi-Fi. internet: phones connect through a relay server. */
  mode: DeliveryMode
  /** Relay address for internet mode, e.g. https://relay.example.org */
  relayUrl: string
  localPort: number
  /** Stable room id, so a printed QR code keeps working week to week. */
  room: string
  /** Secret proving this desktop owns the room. */
  key: string
  /** Who translates. 'demo' uses prepared translations of the demo sermon. */
  provider: ProviderId
  model: string
  ollamaUrl: string
  /** Names and church words to keep untranslated. */
  keep: string[]
  /** Microphone or sound-card input ('' = the system default). */
  audioDevice: string
  /** Help the recognizer hear Bible books, church words and the names in `keep`. */
  boostChurchWords: boolean
}

export interface SpeechState {
  /** false on computers the speech engine doesn't run on (e.g. Intel Macs). */
  supported: boolean
  model: 'missing' | 'downloading' | 'ready'
  progress: { done: number; total: number } | null
  starting: boolean
  listening: boolean
  error: string | null
}

export interface ProviderState {
  id: ProviderId
  name: string
  needsKey: boolean
  keyUrl?: string
  note: string
  hasKey: boolean
}

export type RelayStatus = 'off' | 'connecting' | 'live' | 'reconnecting' | 'error'

export interface AppState {
  settings: Settings
  sessionOn: boolean
  relay: RelayStatus
  relayDetail?: string
  joinUrl: string | null
  /** QR code for joinUrl, as a data: URL. */
  qr: string | null
  demo: boolean
  listeners: Record<LangCode, number>
  totalListeners: number
  /** Languages the current translator can produce. */
  available: Language[]
  providers: ProviderState[]
  /** Models the chosen provider offers with the saved key. */
  models: string[]
  /** false when the OS offers no keychain, so keys are stored unencrypted. */
  keysEncrypted: boolean
  /** false until a real translator is set up: only the demo sermon can be translated. */
  canTranslate: boolean
  /** The latest translation problem, cleared when translation works again. */
  translationError: string | null
  speech: SpeechState
  /** Ollama on this computer. */
  ollama: OllamaState
}

export interface OllamaState {
  /** null until checked. */
  running: boolean | null
  recommended: Array<{ tag: string; size: string; note: string }>
  pull: { model: string; done: number; total: number } | null
  pullError: string | null
}

export type AppEvent = { type: 'state'; state: AppState } | { type: 'caption'; caption: Caption }

/** What the preload script exposes to the window as `window.pentecost`. */
export interface Api {
  getState(): Promise<AppState>
  updateSettings(patch: Partial<Settings>): Promise<AppState>
  startSession(): Promise<AppState>
  stopSession(): Promise<AppState>
  setDemo(on: boolean): Promise<AppState>
  openJoinUrl(): Promise<void>
  copyJoinUrl(): Promise<void>
  /** Checks the key with the provider, then stores it encrypted. */
  saveKey(provider: ProviderId, key: string): Promise<{ ok: boolean; error?: string }>
  removeKey(provider: ProviderId): Promise<AppState>
  refreshModels(): Promise<{ ok: boolean; error?: string }>
  downloadSpeechModel(): Promise<AppState>
  cancelSpeechModel(): Promise<AppState>
  startListening(): Promise<AppState>
  stopListening(): Promise<AppState>
  /** Downloads a model into Ollama on this computer, then selects it. */
  pullOllamaModel(model: string): Promise<AppState>
  cancelOllamaPull(): Promise<AppState>
  /** 16 kHz mono 16-bit PCM from the microphone. */
  sendAudio(pcm: ArrayBuffer): void
  onEvent(listener: (event: AppEvent) => void): () => void
}

export const IPC = {
  getState: 'pentecost:get-state',
  updateSettings: 'pentecost:update-settings',
  startSession: 'pentecost:start-session',
  stopSession: 'pentecost:stop-session',
  setDemo: 'pentecost:set-demo',
  openJoinUrl: 'pentecost:open-join-url',
  copyJoinUrl: 'pentecost:copy-join-url',
  saveKey: 'pentecost:save-key',
  removeKey: 'pentecost:remove-key',
  refreshModels: 'pentecost:refresh-models',
  downloadSpeechModel: 'pentecost:download-speech-model',
  cancelSpeechModel: 'pentecost:cancel-speech-model',
  startListening: 'pentecost:start-listening',
  stopListening: 'pentecost:stop-listening',
  audio: 'pentecost:audio',
  pullOllamaModel: 'pentecost:pull-ollama-model',
  cancelOllamaPull: 'pentecost:cancel-ollama-pull',
  event: 'pentecost:event',
} as const

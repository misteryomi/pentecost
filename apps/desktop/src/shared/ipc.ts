import type { Caption, LangCode, Language } from '@pentecost/protocol'

export type DeliveryMode = 'local' | 'internet'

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
  event: 'pentecost:event',
} as const

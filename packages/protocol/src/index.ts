/**
 * Message protocol shared by the desktop app (publisher), the relay and the
 * listener web app. Everything travels as JSON over one WebSocket per client.
 *
 *   desktop ──PublisherMessage──► relay ──RelayToListener──► phones
 *   desktop ◄──RelayToPublisher── relay ◄──ListenerMessage── phones
 */

export const PROTOCOL_VERSION = 1

/** BCP-47 language tag, e.g. "en", "ar", "pl". */
export type LangCode = string

export type TextDirection = 'ltr' | 'rtl'

export interface Language {
  code: LangCode
  /** Name in the language itself, e.g. "العربية", "Polski". */
  name: string
  dir: TextDirection
}

export interface SessionInfo {
  /** Shown at the top of the listener page, e.g. "Sunday Service". */
  title: string
  /** Church name shown to listeners. */
  church: string
  /** The language being preached in. */
  source: Language
  /** Languages listeners can pick. */
  languages: Language[]
}

export interface Caption {
  /** One sentence = one seq, shared by the source text and every translation of it. */
  seq: number
  lang: LangCode
  text: string
  /** false while the source sentence is still being spoken (partial text). */
  final: boolean
  /** Set when the text is Bible text from a named translation, not machine translation. */
  verse?: { ref: string; bible: string }
  /** Milliseconds since epoch when the desktop produced it. */
  ts: number
}

// ---- desktop → relay

export type PublisherMessage =
  | { type: 'publish'; v: number; room: string; key: string; session: SessionInfo }
  | { type: 'session'; session: SessionInfo }
  | { type: 'caption'; caption: Caption }
  | { type: 'end' }

// ---- relay → desktop

export type RelayToPublisher =
  | { type: 'ready'; room: string }
  | { type: 'stats'; listeners: Record<LangCode, number>; total: number }
  | { type: 'error'; code: 'bad-key' | 'bad-message' | 'version'; message: string }

// ---- phone → relay

export type ListenerMessage =
  | { type: 'listen'; v: number; room: string; lang?: LangCode; afterSeq?: number }
  | { type: 'lang'; lang: LangCode }

// ---- relay → phone

export type RelayToListener =
  | { type: 'session'; session: SessionInfo | null; live: boolean }
  /** Recent final captions in the listener's language, oldest first. */
  | { type: 'backlog'; lang: LangCode; captions: Caption[] }
  | { type: 'caption'; caption: Caption }
  | { type: 'ended' }
  | { type: 'error'; code: 'bad-message' | 'version'; message: string }

/** Room ids are short, URL-safe and case-insensitive. */
export const ROOM_PATTERN = /^[a-z0-9][a-z0-9-]{2,39}$/

export function isValidRoom(room: unknown): room is string {
  return typeof room === 'string' && ROOM_PATTERN.test(room)
}

/** Parses a JSON message; returns null for anything that isn't an object with a string `type`. */
export function parseMessage<T extends { type: string }>(raw: unknown): T | null {
  try {
    const value: unknown = JSON.parse(String(raw))
    if (value && typeof value === 'object' && typeof (value as { type?: unknown }).type === 'string') {
      return value as T
    }
  } catch {
    // fall through
  }
  return null
}

/** Languages the apps know how to label. Names are in the language itself. */
export const LANGUAGES: Record<LangCode, Language> = {
  en: { code: 'en', name: 'English', dir: 'ltr' },
  ar: { code: 'ar', name: 'العربية', dir: 'rtl' },
  pl: { code: 'pl', name: 'Polski', dir: 'ltr' },
  ro: { code: 'ro', name: 'Română', dir: 'ltr' },
  pt: { code: 'pt', name: 'Português', dir: 'ltr' },
  es: { code: 'es', name: 'Español', dir: 'ltr' },
  fr: { code: 'fr', name: 'Français', dir: 'ltr' },
  yo: { code: 'yo', name: 'Yorùbá', dir: 'ltr' },
  uk: { code: 'uk', name: 'Українська', dir: 'ltr' },
  fa: { code: 'fa', name: 'فارسی', dir: 'rtl' },
  it: { code: 'it', name: 'Italiano', dir: 'ltr' },
  zh: { code: 'zh', name: '中文', dir: 'ltr' },
}

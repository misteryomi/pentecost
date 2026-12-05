import type { WebSocket } from 'ws'
import type {
  Caption,
  LangCode,
  RelayToListener,
  RelayToPublisher,
  SessionInfo,
} from '@pentecost/protocol'

/** Final captions kept per language, so late joiners and reconnecting phones can catch up. */
export const BACKLOG_PER_LANG = 50
/** Captions longer than this are rejected. */
export const MAX_TEXT_LENGTH = 2000

export function send(ws: WebSocket, msg: RelayToListener | RelayToPublisher): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg))
}

export class Room {
  /** Set by the first desktop that publishes; later publishers must present the same key. */
  key: string | null = null
  publisher: WebSocket | null = null
  session: SessionInfo | null = null
  readonly listeners = new Map<WebSocket, LangCode | undefined>()
  private readonly backlog = new Map<LangCode, Caption[]>()
  private statsTimer: NodeJS.Timeout | null = null
  lastActivity = Date.now()

  constructor(readonly id: string) {}

  get live(): boolean {
    return this.publisher !== null && this.session !== null
  }

  // ---- publisher side

  /** Returns false when the key doesn't match the room's owner. */
  attachPublisher(ws: WebSocket, key: string, session: SessionInfo): boolean {
    if (this.key !== null && this.key !== key) return false
    this.key = key
    if (this.publisher && this.publisher !== ws) this.publisher.close(4000, 'replaced by a newer connection')
    this.publisher = ws
    this.setSession(session)
    this.sendStats()
    return true
  }

  detachPublisher(ws: WebSocket): void {
    if (this.publisher !== ws) return
    this.publisher = null
    this.broadcastSession()
  }

  setSession(session: SessionInfo): void {
    const previous = this.session
    this.session = session
    // A different source language means a new service: drop old captions.
    if (previous && previous.source.code !== session.source.code) this.backlog.clear()
    this.touch()
    this.broadcastSession()
  }

  /** Returns an error message, or null when the caption was accepted. */
  publish(caption: Caption): string | null {
    const session = this.session
    if (!session) return 'no session'
    if (!isCaption(caption)) return 'malformed caption'
    if (caption.text.length > MAX_TEXT_LENGTH) return 'caption too long'
    const isSource = caption.lang === session.source.code
    if (!isSource && !session.languages.some((l) => l.code === caption.lang)) return `language ${caption.lang} not offered`

    this.touch()
    if (caption.final) this.remember(caption)

    const msg: RelayToListener = { type: 'caption', caption }
    for (const [ws, lang] of this.listeners) {
      // Everyone sees the source text as it is spoken; translations go only to their language.
      if (isSource || lang === caption.lang) send(ws, msg)
    }
    return null
  }

  end(): void {
    this.backlog.clear()
    for (const ws of this.listeners.keys()) send(ws, { type: 'ended' })
    this.session = null
    this.touch()
  }

  // ---- listener side

  addListener(ws: WebSocket, lang: LangCode | undefined, afterSeq?: number): void {
    this.listeners.set(ws, lang)
    this.touch()
    send(ws, { type: 'session', session: this.session, live: this.live })
    if (lang) this.sendBacklog(ws, lang, afterSeq)
    this.scheduleStats()
  }

  setListenerLang(ws: WebSocket, lang: LangCode): void {
    if (!this.listeners.has(ws)) return
    this.listeners.set(ws, lang)
    this.sendBacklog(ws, lang)
    this.scheduleStats()
  }

  removeListener(ws: WebSocket): void {
    if (this.listeners.delete(ws)) this.scheduleStats()
  }

  isEmpty(): boolean {
    return this.publisher === null && this.listeners.size === 0
  }

  dispose(): void {
    if (this.statsTimer) clearTimeout(this.statsTimer)
  }

  // ---- internals

  private sendBacklog(ws: WebSocket, lang: LangCode, afterSeq?: number): void {
    const source = this.session?.source.code
    const relevant = [...(this.backlog.get(lang) ?? [])]
    // Source text too, so a listener can see what was just said while its translation arrives.
    if (source && source !== lang) relevant.push(...(this.backlog.get(source) ?? []))
    const captions = relevant
      .filter((c) => afterSeq === undefined || c.seq > afterSeq)
      // By sentence; within a sentence, what was said comes before its translation.
      .sort((a, b) => a.seq - b.seq || Number(b.lang === source) - Number(a.lang === source))
    send(ws, { type: 'backlog', lang, captions })
  }

  private remember(caption: Caption): void {
    const list = this.backlog.get(caption.lang) ?? []
    const existing = list.findIndex((c) => c.seq === caption.seq)
    if (existing >= 0) list[existing] = caption
    else list.push(caption)
    if (list.length > BACKLOG_PER_LANG) list.splice(0, list.length - BACKLOG_PER_LANG)
    this.backlog.set(caption.lang, list)
  }

  private broadcastSession(): void {
    const msg: RelayToListener = { type: 'session', session: this.session, live: this.live }
    for (const ws of this.listeners.keys()) send(ws, msg)
  }

  private scheduleStats(): void {
    if (this.statsTimer) return
    this.statsTimer = setTimeout(() => {
      this.statsTimer = null
      this.sendStats()
    }, 300)
  }

  private sendStats(): void {
    if (!this.publisher) return
    const listeners: Record<LangCode, number> = {}
    for (const lang of this.listeners.values()) {
      if (lang) listeners[lang] = (listeners[lang] ?? 0) + 1
    }
    send(this.publisher, { type: 'stats', listeners, total: this.listeners.size })
  }

  private touch(): void {
    this.lastActivity = Date.now()
  }
}

function isCaption(value: unknown): value is Caption {
  const c = value as Caption
  return (
    !!c &&
    typeof c === 'object' &&
    Number.isInteger(c.seq) &&
    typeof c.lang === 'string' &&
    typeof c.text === 'string' &&
    typeof c.final === 'boolean' &&
    typeof c.ts === 'number'
  )
}

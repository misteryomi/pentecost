import {
  PROTOCOL_VERSION,
  parseMessage,
  type Caption,
  type LangCode,
  type ListenerMessage,
  type RelayToListener,
  type SessionInfo,
} from '@pentecost/protocol'

/** One sentence: what was said, and its translation in the listener's language. */
export interface Line {
  seq: number
  source?: Caption
  translated?: Caption
}

export type Status = 'connecting' | 'open' | 'reconnecting'

const MAX_LINES = 200

/**
 * Keeps a WebSocket to the relay open for one room, reconnects with backoff, and
 * holds what the page shows. Reactive through Svelte runes.
 */
export class Connection {
  status = $state<Status>('connecting')
  session = $state<SessionInfo | null>(null)
  /** true while the church's desktop app is connected and sending. */
  live = $state(false)
  ended = $state(false)
  lang = $state<LangCode | null>(null)
  lines = $state<Line[]>([])

  private ws: WebSocket | null = null
  private retryMs = 1000
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private stopped = false

  constructor(
    readonly room: string,
    lang: LangCode | null,
  ) {
    this.lang = lang
    this.connect()
    document.addEventListener('visibilitychange', this.onVisible)
  }

  setLang(lang: LangCode): void {
    if (lang === this.lang) return
    this.lang = lang
    // Keep what was said; translations come again in the new language with the backlog.
    this.lines = this.lines.filter((l) => l.source).map((l) => ({ seq: l.seq, source: l.source }))
    this.send({ type: 'lang', lang })
  }

  stop(): void {
    this.stopped = true
    document.removeEventListener('visibilitychange', this.onVisible)
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.ws?.close()
  }

  private connect(): void {
    if (this.stopped) return
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws'
    const ws = new WebSocket(`${protocol}://${location.host}/ws`)
    this.ws = ws

    ws.onopen = () => {
      this.status = 'open'
      this.retryMs = 1000
      this.send({
        type: 'listen',
        v: PROTOCOL_VERSION,
        room: this.room,
        lang: this.lang ?? undefined,
        afterSeq: this.lastTranslatedSeq(),
      })
    }
    ws.onmessage = (event) => {
      const msg = parseMessage<RelayToListener>(event.data)
      if (msg) this.handle(msg)
    }
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      if (this.stopped) return
      this.status = 'reconnecting'
      this.retryTimer = setTimeout(() => this.connect(), this.retryMs)
      this.retryMs = Math.min(this.retryMs * 2, 10_000)
    }
  }

  /** Phones suspend pages in the background; reconnect at once when the page is visible again. */
  private onVisible = (): void => {
    if (document.visibilityState !== 'visible' || this.ws || this.stopped) return
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.retryMs = 1000
    this.connect()
  }

  private handle(msg: RelayToListener): void {
    switch (msg.type) {
      case 'session':
        this.session = msg.session
        this.live = msg.live
        if (msg.session) this.ended = false
        if (this.lang && msg.session && !msg.session.languages.some((l) => l.code === this.lang)) {
          this.lang = null // language no longer offered: ask again
        }
        break
      case 'backlog':
        if (msg.lang === this.lang) for (const c of msg.captions) this.add(c)
        break
      case 'caption':
        this.add(msg.caption)
        break
      case 'ended':
        this.ended = true
        this.live = false
        this.session = null
        this.lines = []
        break
      case 'error':
        console.warn('relay error:', msg.message)
        break
    }
  }

  private add(caption: Caption): void {
    const source = this.session?.source.code
    const isSource = caption.lang === source
    if (!isSource && caption.lang !== this.lang) return

    const lines = this.lines
    let line = lines.find((l) => l.seq === caption.seq)
    if (!line) {
      line = { seq: caption.seq }
      lines.push(line)
      lines.sort((a, b) => a.seq - b.seq)
      if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES)
      // Re-read the proxied line so the update below is reactive.
      line = lines.find((l) => l.seq === caption.seq)!
    }
    if (isSource) line.source = caption
    else line.translated = caption
  }

  private lastTranslatedSeq(): number | undefined {
    let last: number | undefined
    for (const l of this.lines) if (l.translated?.final) last = l.seq
    return last
  }

  private send(msg: ListenerMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg))
  }
}

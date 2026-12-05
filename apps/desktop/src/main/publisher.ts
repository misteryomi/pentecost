import { EventEmitter } from 'node:events'
import WebSocket from 'ws'
import {
  PROTOCOL_VERSION,
  parseMessage,
  type Caption,
  type LangCode,
  type PublisherMessage,
  type RelayToPublisher,
  type SessionInfo,
} from '@pentecost/protocol'

export type PublisherStatus = 'off' | 'connecting' | 'live' | 'reconnecting' | 'error'

export interface PublisherEvents {
  status: [status: PublisherStatus, detail?: string]
  stats: [listeners: Record<LangCode, number>, total: number]
}

/** Final captions kept while the relay is unreachable, sent when it comes back. */
const MAX_QUEUED = 100

/**
 * The desktop's connection to the relay. Reconnects on its own; while offline it keeps
 * finished sentences (not partial ones) and sends them once reconnected.
 */
export class RelayPublisher extends EventEmitter<PublisherEvents> {
  status: PublisherStatus = 'off'
  private ws: WebSocket | null = null
  private queue: Caption[] = []
  private retryMs = 1000
  private retryTimer: NodeJS.Timeout | null = null
  private wanted = false

  constructor(
    private readonly url: string,
    private readonly room: string,
    private readonly key: string,
    private session: SessionInfo,
  ) {
    super()
  }

  start(): void {
    this.wanted = true
    this.connect()
  }

  stop(): void {
    this.wanted = false
    if (this.retryTimer) clearTimeout(this.retryTimer)
    if (this.ws?.readyState === WebSocket.OPEN) this.send({ type: 'end' })
    this.ws?.close()
    this.ws = null
    this.queue = []
    this.setStatus('off')
  }

  updateSession(session: SessionInfo): void {
    this.session = session
    this.send({ type: 'session', session })
  }

  publish(caption: Caption): void {
    if (this.status === 'live' && this.ws?.readyState === WebSocket.OPEN) {
      this.send({ type: 'caption', caption })
    } else if (caption.final) {
      this.queue.push(caption)
      if (this.queue.length > MAX_QUEUED) this.queue.shift()
    }
  }

  private connect(): void {
    if (!this.wanted) return
    this.setStatus(this.status === 'off' ? 'connecting' : 'reconnecting')
    const ws = new WebSocket(this.url)
    this.ws = ws

    ws.on('open', () => {
      this.send({ type: 'publish', v: PROTOCOL_VERSION, room: this.room, key: this.key, session: this.session })
    })
    ws.on('message', (raw) => {
      const msg = parseMessage<RelayToPublisher>(raw)
      if (!msg) return
      if (msg.type === 'ready') {
        this.retryMs = 1000
        this.setStatus('live')
        for (const caption of this.queue.splice(0)) this.send({ type: 'caption', caption })
      } else if (msg.type === 'stats') {
        this.emit('stats', msg.listeners, msg.total)
      } else if (msg.type === 'error') {
        if (msg.code === 'bad-key' || msg.code === 'version') {
          this.wanted = false
          this.setStatus('error', msg.message)
        } else {
          console.warn('relay:', msg.message)
        }
      }
    })
    ws.on('close', () => {
      if (this.ws !== ws) return
      this.ws = null
      if (!this.wanted) return
      this.setStatus('reconnecting')
      this.retryTimer = setTimeout(() => this.connect(), this.retryMs)
      this.retryMs = Math.min(this.retryMs * 2, 15_000)
    })
    ws.on('error', (error) => console.warn('relay connection:', error.message))
  }

  private send(msg: PublisherMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg))
  }

  private setStatus(status: PublisherStatus, detail?: string): void {
    this.status = status
    this.emit('status', status, detail)
  }
}

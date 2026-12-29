import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import {
  PROTOCOL_VERSION,
  isValidRoom,
  parseMessage,
  type ListenerMessage,
  type PublisherMessage,
} from '@pentecost/protocol'
import { Room, send } from './rooms.ts'

export interface RelayOptions {
  port?: number
  host?: string
  /** Folder with the built listener web app. Not served when missing. */
  listenerDist?: string
  /** Rooms with nobody connected are removed after this long. */
  idleRoomMs?: number
}

export interface Relay {
  port: number
  rooms: Map<string, Room>
  close(): Promise<void>
}

const MAX_PAYLOAD = 16 * 1024
const HEARTBEAT_MS = 30_000

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
}

export async function startRelay(options: RelayOptions = {}): Promise<Relay> {
  const { port = 8787, host = '0.0.0.0', listenerDist, idleRoomMs = 6 * 60 * 60 * 1000 } = options
  const rooms = new Map<string, Room>()

  const getRoom = (id: string): Room => {
    let room = rooms.get(id)
    if (!room) {
      room = new Room(id)
      rooms.set(id, room)
    }
    return room
  }

  const server = createServer((req, res) => handleHttp(req, res, listenerDist))
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_PAYLOAD })
  const alive = new WeakMap<WebSocket, boolean>()

  wss.on('connection', (ws) => {
    alive.set(ws, true)
    ws.on('pong', () => alive.set(ws, true))

    // A socket becomes either a publisher (desktop) or a listener (phone) with its first message.
    let role: { kind: 'publisher'; room: Room } | { kind: 'listener'; room: Room } | null = null

    ws.on('message', (raw) => {
      if (role?.kind === 'publisher') return onPublisherMessage(ws, role.room, raw)
      if (role?.kind === 'listener') return onListenerMessage(ws, role.room, raw)

      const msg = parseMessage<PublisherMessage | ListenerMessage>(raw)
      if (!msg) return ws.close(1008, 'bad message')

      if (msg.type === 'publish') {
        if (msg.v !== PROTOCOL_VERSION) {
          send(ws, { type: 'error', code: 'version', message: `relay speaks protocol v${PROTOCOL_VERSION}` })
          return ws.close(1008, 'version')
        }
        if (!isValidRoom(msg.room) || typeof msg.key !== 'string' || msg.key.length < 16) {
          send(ws, { type: 'error', code: 'bad-message', message: 'invalid room or key' })
          return ws.close(1008, 'bad message')
        }
        const room = getRoom(msg.room)
        if (!room.attachPublisher(ws, msg.key, msg.session)) {
          send(ws, { type: 'error', code: 'bad-key', message: 'this room belongs to another desktop' })
          return ws.close(1008, 'bad key')
        }
        role = { kind: 'publisher', room }
        send(ws, { type: 'ready', room: room.id })
        return
      }

      if (msg.type === 'listen') {
        if (msg.v !== PROTOCOL_VERSION) {
          send(ws, { type: 'error', code: 'version', message: 'please reload the page' })
          return ws.close(1008, 'version')
        }
        if (!isValidRoom(msg.room)) return ws.close(1008, 'bad room')
        const room = getRoom(msg.room)
        role = { kind: 'listener', room }
        const afterSeq = Number.isInteger(msg.afterSeq) ? msg.afterSeq : undefined
        room.addListener(ws, typeof msg.lang === 'string' ? msg.lang : undefined, afterSeq)
        return
      }

      ws.close(1008, 'expected publish or listen')
    })

    ws.on('close', () => {
      if (!role) return
      if (role.kind === 'publisher') role.room.detachPublisher(ws)
      else role.room.removeListener(ws)
    })
    ws.on('error', () => ws.terminate())
  })

  function onPublisherMessage(ws: WebSocket, room: Room, raw: unknown): void {
    const msg = parseMessage<PublisherMessage>(raw)
    if (!msg) return send(ws, { type: 'error', code: 'bad-message', message: 'not JSON' })
    switch (msg.type) {
      case 'session':
        return room.setSession(msg.session)
      case 'caption': {
        const error = room.publish(msg.caption)
        if (error) send(ws, { type: 'error', code: 'bad-message', message: error })
        return
      }
      case 'end':
        return room.end()
      default:
        send(ws, { type: 'error', code: 'bad-message', message: `unknown type ${msg.type}` })
    }
  }

  function onListenerMessage(ws: WebSocket, room: Room, raw: unknown): void {
    const msg = parseMessage<ListenerMessage>(raw)
    if (msg?.type === 'lang' && typeof msg.lang === 'string') room.setListenerLang(ws, msg.lang)
  }

  // Drop dead connections and rooms nobody has used for a while.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) {
        ws.terminate()
        continue
      }
      alive.set(ws, false)
      ws.ping()
    }
    const now = Date.now()
    for (const [id, room] of rooms) {
      if (room.isEmpty() && now - room.lastActivity > idleRoomMs) {
        room.dispose()
        rooms.delete(id)
      }
    }
  }, HEARTBEAT_MS)

  // Reject (rather than hang) when the port is taken, so the app can say so.
  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(port, host, () => {
      server.off('error', fail)
      done()
    })
  })

  return {
    port: (server.address() as AddressInfo).port,
    rooms,
    close: () =>
      new Promise<void>((done) => {
        clearInterval(heartbeat)
        for (const ws of wss.clients) ws.terminate()
        for (const room of rooms.values()) room.dispose()
        wss.close(() => server.close(() => done()))
      }),
  }
}

function handleHttp(req: IncomingMessage, res: ServerResponse, dist: string | undefined): void {
  const url = new URL(req.url ?? '/', 'http://relay')
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok')
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405).end()
    return
  }
  if (!dist || !existsSync(dist)) {
    res
      .writeHead(503, { 'content-type': 'text/plain; charset=utf-8' })
      .end('Listener app not built. Run "npm run build -w @pentecost/listener".')
    return
  }

  const root = resolve(dist)
  let pathname: string
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    res.writeHead(400).end()
    return
  }
  let file = normalize(join(root, pathname))
  if (file !== root && !file.startsWith(root + sep)) {
    res.writeHead(403).end()
    return
  }
  // Anything that isn't a real file is a page of the single-page app, e.g. /r/my-church.
  if (!existsSync(file) || !statSync(file).isFile()) file = join(root, 'index.html')

  const ext = extname(file)
  res.writeHead(200, {
    'content-type': MIME[ext] ?? 'application/octet-stream',
    // Hashed assets can be cached forever; the page itself must always be fresh.
    'cache-control': file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  if (req.method === 'HEAD') res.end()
  else createReadStream(file).pipe(res)
}

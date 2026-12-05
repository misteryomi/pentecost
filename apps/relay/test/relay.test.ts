import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import WebSocket from 'ws'
import type { Caption, RelayToListener, RelayToPublisher, SessionInfo } from '@pentecost/protocol'
import { startRelay, type Relay } from '../src/server.ts'

const KEY = 'test-key-0123456789abcdef'

const session: SessionInfo = {
  title: 'Sunday Service',
  church: 'Test Church',
  source: { code: 'en', name: 'English', dir: 'ltr' },
  languages: [
    { code: 'ar', name: 'العربية', dir: 'rtl' },
    { code: 'pl', name: 'Polski', dir: 'ltr' },
  ],
}

type Msg = RelayToListener | RelayToPublisher

/** A WebSocket client that queues incoming messages so tests can await them in order. */
class Client {
  readonly ws: WebSocket
  private queue: Msg[] = []
  private waiters: Array<(m: Msg) => void> = []
  closed: Promise<number>

  constructor(port: number) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(String(raw)) as Msg
      const waiter = this.waiters.shift()
      if (waiter) waiter(msg)
      else this.queue.push(msg)
    })
    this.closed = new Promise((done) => this.ws.on('close', (code) => done(code)))
  }

  open(): Promise<void> {
    return new Promise((done, fail) => {
      this.ws.once('open', () => done())
      this.ws.once('error', fail)
    })
  }

  send(msg: unknown): void {
    this.ws.send(JSON.stringify(msg))
  }

  next(timeoutMs = 2000): Promise<Msg> {
    const queued = this.queue.shift()
    if (queued) return Promise.resolve(queued)
    return new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error('timed out waiting for a message')), timeoutMs)
      this.waiters.push((m) => {
        clearTimeout(timer)
        done(m)
      })
    })
  }

  /** Waits for the next message of a given type, skipping others (e.g. stats). */
  async nextOf<T extends Msg['type']>(type: T): Promise<Extract<Msg, { type: T }>> {
    for (;;) {
      const msg = await this.next()
      if (msg.type === type) return msg as Extract<Msg, { type: T }>
    }
  }

  /** Resolves true if no message arrives within the window. */
  async silent(ms = 200): Promise<boolean> {
    try {
      const msg = await this.next(ms)
      this.queue.unshift(msg)
      return false
    } catch {
      return true
    }
  }

  close(): void {
    this.ws.close()
  }
}

const caption = (seq: number, lang: string, text: string, final = true): Caption => ({
  seq,
  lang,
  text,
  final,
  ts: Date.now(),
})

describe('relay', () => {
  let relay: Relay
  const clients: Client[] = []
  const connect = async () => {
    const c = new Client(relay.port)
    clients.push(c)
    await c.open()
    return c
  }
  const publisher = async (room: string, key = KEY) => {
    const p = await connect()
    p.send({ type: 'publish', v: 1, room, key, session })
    return p
  }

  before(async () => {
    relay = await startRelay({ port: 0, host: '127.0.0.1' })
  })
  after(async () => {
    for (const c of clients) c.close()
    await relay.close()
  })

  it('sends each listener the source text and only its own language', async () => {
    const pub = await publisher('room-one')
    assert.equal((await pub.nextOf('ready')).room, 'room-one')

    const arabic = await connect()
    arabic.send({ type: 'listen', v: 1, room: 'room-one', lang: 'ar' })
    const s = await arabic.nextOf('session')
    assert.equal(s.live, true)
    assert.equal(s.session?.languages.length, 2)
    assert.deepEqual((await arabic.nextOf('backlog')).captions, [])

    const polish = await connect()
    polish.send({ type: 'listen', v: 1, room: 'room-one', lang: 'pl' })
    await polish.nextOf('backlog')

    pub.send({ type: 'caption', caption: caption(1, 'en', 'God’s grace', false) })
    assert.equal((await arabic.nextOf('caption')).caption.text, 'God’s grace')
    assert.equal((await polish.nextOf('caption')).caption.text, 'God’s grace')

    pub.send({ type: 'caption', caption: caption(1, 'ar', 'نعمة الله تجدنا حيث نحن.') })
    assert.equal((await arabic.nextOf('caption')).caption.lang, 'ar')
    assert.equal(await polish.silent(), true, 'Polish listener must not receive Arabic')

    // Counts are batched, so wait for the update that includes both listeners.
    for (;;) if ((await pub.nextOf('stats')).total === 2) break
  })

  it('gives late joiners a backlog of final captions, and only newer ones after a reconnect', async () => {
    const pub = await publisher('room-two')
    await pub.nextOf('ready')
    // A listener already in the room shows when the relay has handled every caption:
    // messages on one connection are processed in order, and the Polish one is sent last.
    const probe = await connect()
    probe.send({ type: 'listen', v: 1, room: 'room-two', lang: 'pl' })
    await probe.nextOf('backlog')

    pub.send({ type: 'caption', caption: caption(1, 'en', 'partial', false) })
    pub.send({ type: 'caption', caption: caption(1, 'en', 'First sentence.') })
    pub.send({ type: 'caption', caption: caption(1, 'pl', 'Pierwsze zdanie.') })
    pub.send({ type: 'caption', caption: caption(2, 'ar', 'الجملة الثانية.') })
    pub.send({ type: 'caption', caption: caption(2, 'pl', 'Drugie zdanie.') })
    for (;;) if ((await probe.nextOf('caption')).caption.text === 'Drugie zdanie.') break

    const late = await connect()
    late.send({ type: 'listen', v: 1, room: 'room-two', lang: 'pl' })
    const backlog = await late.nextOf('backlog')
    assert.deepEqual(
      backlog.captions.map((c) => `${c.seq}:${c.lang}`),
      ['1:en', '1:pl', '2:pl'],
      'final captions in Polish plus the source, no partials, no Arabic',
    )

    const back = await connect()
    back.send({ type: 'listen', v: 1, room: 'room-two', lang: 'pl', afterSeq: 1 })
    assert.deepEqual((await back.nextOf('backlog')).captions.map((c) => c.text), ['Drugie zdanie.'])
  })

  it('switches language and sends the new language’s backlog', async () => {
    const pub = await publisher('room-three')
    await pub.nextOf('ready')
    const probe = await connect()
    probe.send({ type: 'listen', v: 1, room: 'room-three', lang: 'ar' })
    await probe.nextOf('backlog')
    pub.send({ type: 'caption', caption: caption(1, 'ar', 'مرحبا') })
    await probe.nextOf('caption')

    const l = await connect()
    l.send({ type: 'listen', v: 1, room: 'room-three', lang: 'pl' })
    assert.equal((await l.nextOf('backlog')).captions.length, 0)
    l.send({ type: 'lang', lang: 'ar' })
    const switched = await l.nextOf('backlog')
    assert.equal(switched.lang, 'ar')
    assert.equal(switched.captions[0]?.text, 'مرحبا')
  })

  it('rejects a second desktop with a different key', async () => {
    const owner = await publisher('room-four')
    await owner.nextOf('ready')
    const intruder = await publisher('room-four', 'another-key-0123456789')
    const err = await intruder.nextOf('error')
    assert.equal(err.code, 'bad-key')
    assert.equal(await intruder.closed, 1008)
  })

  it('rejects captions in languages the session does not offer', async () => {
    const pub = await publisher('room-five')
    await pub.nextOf('ready')
    pub.send({ type: 'caption', caption: caption(1, 'de', 'Hallo') })
    assert.match((await pub.nextOf('error')).message, /not offered/)
  })

  it('tells listeners when the desktop drops and when it comes back', async () => {
    const first = await publisher('room-six')
    await first.nextOf('ready')
    const l = await connect()
    l.send({ type: 'listen', v: 1, room: 'room-six', lang: 'ar' })
    assert.equal((await l.nextOf('session')).live, true)

    first.close()
    assert.equal((await l.nextOf('session')).live, false)

    const again = await publisher('room-six')
    await again.nextOf('ready')
    assert.equal((await l.nextOf('session')).live, true)
  })

  it('lets listeners wait in a room before the desktop starts', async () => {
    const l = await connect()
    l.send({ type: 'listen', v: 1, room: 'room-seven', lang: 'pl' })
    const s = await l.nextOf('session')
    assert.equal(s.session, null)
    assert.equal(s.live, false)

    const pub = await publisher('room-seven')
    await pub.nextOf('ready')
    assert.equal((await l.nextOf('session')).live, true)
  })
})

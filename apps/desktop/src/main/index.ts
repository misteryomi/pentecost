import { app, BrowserWindow, clipboard, ipcMain, shell } from 'electron'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import QRCode from 'qrcode'
import { LANGUAGES, type Caption, type SessionInfo } from '@pentecost/protocol'
import { startRelay, type Relay } from '@pentecost/relay/server'
import { IPC, type AppEvent, type AppState, type Settings } from '../shared/ipc.ts'
import { DEMO_LANGUAGES, demoTranslationTable } from './demo-sermon.ts'
import { DemoSpeaker } from './demo-speaker.ts'
import { Pipeline } from './pipeline.ts'
import { RelayPublisher } from './publisher.ts'
import { SettingsStore } from './settings.ts'
import { FixtureTranslator } from './translator.ts'

// dist/main.cjs → apps/desktop/dist; the built phone app lives in apps/listener/dist.
const LISTENER_DIST = process.env.PENTECOST_LISTENER_DIST ?? join(__dirname, '..', '..', 'listener', 'dist')

let win: BrowserWindow | null = null
let settings: SettingsStore
let publisher: RelayPublisher | null = null
let localRelay: Relay | null = null

const translator = new FixtureTranslator(demoTranslationTable())

const state: Omit<AppState, 'settings' | 'available'> = {
  sessionOn: false,
  relay: 'off',
  joinUrl: null,
  qr: null,
  demo: false,
  listeners: {},
  totalListeners: 0,
}

const pipeline = new Pipeline({
  translator,
  source: () => settings.value.source,
  targets: () => settings.value.languages.filter((l) => translator.targets.includes(l)),
  publish: (caption: Caption) => {
    publisher?.publish(caption)
    emit({ type: 'caption', caption })
  },
  onError: (error, lang) => console.warn(`translation into ${lang} failed:`, error.message),
})
const demo = new DemoSpeaker(pipeline)

function snapshot(): AppState {
  return {
    ...state,
    demo: demo.running,
    settings: settings.value,
    available: DEMO_LANGUAGES.filter((code) => translator.targets.includes(code)).map((code) => LANGUAGES[code]!),
  }
}

function emit(event: AppEvent): void {
  win?.webContents.send(IPC.event, event)
}

function pushState(): AppState {
  const s = snapshot()
  emit({ type: 'state', state: s })
  return s
}

function sessionInfo(s: Settings): SessionInfo {
  const source = LANGUAGES[s.source] ?? { code: s.source, name: s.source, dir: 'ltr' as const }
  return {
    church: s.church,
    title: s.title,
    source,
    languages: s.languages.map((code) => LANGUAGES[code] ?? { code, name: code, dir: 'ltr' as const }),
  }
}

/** The address phones on the same Wi-Fi can reach this computer at. */
function lanAddress(): string {
  const candidates: string[] = []
  for (const [name, addresses] of Object.entries(networkInterfaces())) {
    for (const a of addresses ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue
      // Prefer Wi-Fi and Ethernet over VPNs and virtual adapters.
      if (/^(en|eth|wlan|wi-?fi)/i.test(name)) candidates.unshift(a.address)
      else candidates.push(a.address)
    }
  }
  return candidates[0] ?? '127.0.0.1'
}

async function startSession(): Promise<AppState> {
  if (state.sessionOn) return snapshot()
  const s = settings.value
  let wsUrl: string
  let joinBase: string

  try {
    if (s.mode === 'local') {
      localRelay ??= await startRelay({ port: s.localPort, host: '0.0.0.0', listenerDist: LISTENER_DIST })
      wsUrl = `ws://127.0.0.1:${localRelay.port}/ws`
      joinBase = `http://${lanAddress()}:${localRelay.port}`
    } else {
      const base = new URL(s.relayUrl)
      joinBase = base.origin
      wsUrl = `${base.protocol === 'https:' ? 'wss' : 'ws'}://${base.host}/ws`
    }
  } catch (error) {
    const message = (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
      ? `Port ${s.localPort} is already in use. Close the other program or change the port.`
      : s.mode === 'internet'
        ? 'Enter the relay address, for example https://relay.example.org'
        : (error as Error).message
    state.relay = 'error'
    state.relayDetail = message
    return pushState()
  }

  state.joinUrl = `${joinBase}/r/${s.room}`
  state.qr = await QRCode.toDataURL(state.joinUrl, { margin: 1, width: 480, color: { dark: '#111111', light: '#ffffff' } })
  state.sessionOn = true
  state.relayDetail = undefined

  publisher = new RelayPublisher(wsUrl, s.room, s.key, sessionInfo(s))
  publisher.on('status', (status, detail) => {
    state.relay = status
    state.relayDetail = detail
    pushState()
  })
  publisher.on('stats', (listeners, total) => {
    state.listeners = listeners
    state.totalListeners = total
    pushState()
  })
  publisher.start()
  return pushState()
}

async function stopSession(): Promise<AppState> {
  demo.stop()
  publisher?.stop()
  publisher?.removeAllListeners()
  publisher = null
  await localRelay?.close()
  localRelay = null
  Object.assign(state, { sessionOn: false, relay: 'off', relayDetail: undefined, joinUrl: null, qr: null, listeners: {}, totalListeners: 0 })
  return pushState()
}

function registerIpc(): void {
  ipcMain.handle(IPC.getState, () => snapshot())
  ipcMain.handle(IPC.updateSettings, (_e, patch: Partial<Settings>) => {
    const before = settings.value
    const next = settings.update(sanitize(patch))
    if (state.sessionOn) {
      const deliveryChanged = before.mode !== next.mode || before.relayUrl !== next.relayUrl || before.localPort !== next.localPort
      if (deliveryChanged) return stopSession().then(startSession)
      publisher?.updateSession(sessionInfo(next))
    }
    return pushState()
  })
  ipcMain.handle(IPC.startSession, () => startSession())
  ipcMain.handle(IPC.stopSession, () => stopSession())
  ipcMain.handle(IPC.setDemo, (_e, on: boolean) => {
    if (on && state.sessionOn) demo.start()
    else demo.stop()
    return pushState()
  })
  ipcMain.handle(IPC.openJoinUrl, () => {
    if (state.joinUrl) void shell.openExternal(state.joinUrl)
  })
  ipcMain.handle(IPC.copyJoinUrl, () => {
    if (state.joinUrl) clipboard.writeText(state.joinUrl)
  })
}

/** Only accept known fields with the right types from the window. */
function sanitize(patch: Partial<Settings>): Partial<Settings> {
  const out: Partial<Settings> = {}
  if (typeof patch.church === 'string') out.church = patch.church.slice(0, 80)
  if (typeof patch.title === 'string') out.title = patch.title.slice(0, 80)
  if (Array.isArray(patch.languages)) out.languages = patch.languages.filter((l) => typeof l === 'string' && l in LANGUAGES)
  if (patch.mode === 'local' || patch.mode === 'internet') out.mode = patch.mode
  if (typeof patch.relayUrl === 'string') out.relayUrl = patch.relayUrl.trim()
  if (typeof patch.localPort === 'number') out.localPort = patch.localPort
  return out
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0F1115',
    title: 'Pentecost',
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  void win.loadFile(join(__dirname, 'renderer', 'index.html'))
  // Links open in the real browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.on('closed', () => (win = null))
}

app.whenReady().then(() => {
  settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'))
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  void stopSession().finally(() => app.quit())
})

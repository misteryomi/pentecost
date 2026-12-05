import { app, BrowserWindow, clipboard, ipcMain, shell } from 'electron'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import QRCode from 'qrcode'
import { LANGUAGES, type Caption, type SessionInfo } from '@pentecost/protocol'
import { startRelay, type Relay } from '@pentecost/relay/server'
import { IPC, type AppEvent, type AppState, type ProviderId, type Settings } from '../shared/ipc.ts'
import { demoTranslationTable } from './demo-sermon.ts'
import { DemoSpeaker } from './demo-speaker.ts'
import { Pipeline } from './pipeline.ts'
import { RelayPublisher } from './publisher.ts'
import { SecretStore } from './secrets.ts'
import { SettingsStore } from './settings.ts'
import { PROVIDERS, createTranslator, listModels, suggestModel } from './translation/providers.ts'
import { FixtureTranslator, type Translator } from './translation/types.ts'

// dist/main.cjs → apps/desktop/dist; the built phone app lives in apps/listener/dist.
const LISTENER_DIST = process.env.PENTECOST_LISTENER_DIST ?? join(__dirname, '..', '..', 'listener', 'dist')

let win: BrowserWindow | null = null
let settings: SettingsStore
let secrets: SecretStore
let publisher: RelayPublisher | null = null
let localRelay: Relay | null = null

const demoTranslator = new FixtureTranslator(demoTranslationTable())
let translator: Translator = demoTranslator

const state: Omit<AppState, 'settings' | 'available' | 'providers' | 'keysEncrypted'> = {
  sessionOn: false,
  relay: 'off',
  joinUrl: null,
  qr: null,
  demo: false,
  listeners: {},
  totalListeners: 0,
  models: [],
  translationError: null,
}

const pipeline = new Pipeline({
  translator: () => translator,
  source: () => settings.value.source,
  targets: () => offeredLanguages(settings.value),
  keep: () => settings.value.keep,
  publish: (caption: Caption) => {
    publisher?.publish(caption)
    emit({ type: 'caption', caption })
  },
  onTranslationResult: (error) => {
    const message = error ? error.message : null
    if (message) console.warn('translation:', message)
    if (message !== state.translationError) {
      state.translationError = message
      pushState()
    }
  },
})
const demo = new DemoSpeaker(pipeline)

/** Languages the current translator can produce (never the language being preached). */
function availableLanguages(source: string): string[] {
  const codes = translator.targets === 'any' ? Object.keys(LANGUAGES) : translator.targets
  return codes.filter((code) => code !== source && code in LANGUAGES)
}

/** The chosen languages the current translator can actually serve. */
function offeredLanguages(s: Settings): string[] {
  const available = availableLanguages(s.source)
  return s.languages.filter((code) => available.includes(code))
}

/** Uses the chosen provider when it is ready; otherwise the demo translations. */
function rebuildTranslator(): void {
  const s = settings.value
  const key = PROVIDERS.find((p) => p.id === s.provider)?.needsKey ? secrets.get(s.provider) : null
  translator = createTranslator(s.provider, s.model, key, s.ollamaUrl) ?? demoTranslator
  state.translationError = null
}

async function refreshModels(): Promise<{ ok: boolean; error?: string }> {
  const s = settings.value
  const info = PROVIDERS.find((p) => p.id === s.provider)
  const key = info?.needsKey ? secrets.get(s.provider) : null
  if (s.provider === 'demo' || (info?.needsKey && !key)) {
    state.models = []
    pushState()
    return { ok: true }
  }
  try {
    const models = await listModels(s.provider, key, s.ollamaUrl)
    if (settings.value.provider !== s.provider) return { ok: true } // changed meanwhile
    state.models = models
    if (!models.includes(settings.value.model)) {
      settings.update({ model: suggestModel(s.provider, models) })
      rebuildTranslator()
      publisher?.updateSession(sessionInfo(settings.value))
    }
    pushState()
    return { ok: true }
  } catch (error) {
    state.models = []
    pushState()
    return { ok: false, error: (error as Error).message }
  }
}

function snapshot(): AppState {
  return {
    ...state,
    demo: demo.running,
    settings: settings.value,
    available: availableLanguages(settings.value.source).map((code) => LANGUAGES[code]!),
    providers: PROVIDERS.map((p) => ({ ...p, hasKey: p.needsKey ? secrets.has(p.id) : true })),
    keysEncrypted: secrets.encrypted,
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
    languages: offeredLanguages(s).map((code) => LANGUAGES[code]!),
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
    const translatorChanged = before.provider !== next.provider || before.model !== next.model || before.ollamaUrl !== next.ollamaUrl
    if (translatorChanged) rebuildTranslator()
    if (before.provider !== next.provider || before.ollamaUrl !== next.ollamaUrl) void refreshModels()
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
  ipcMain.handle(IPC.saveKey, async (_e, provider: ProviderId, key: string) => {
    const info = PROVIDERS.find((p) => p.id === provider)
    if (!info?.needsKey || typeof key !== 'string' || !key.trim()) return { ok: false, error: 'Enter a key.' }
    const trimmed = key.trim()
    try {
      // Listing models checks the key with the provider before anything is stored.
      await listModels(provider, trimmed, settings.value.ollamaUrl)
    } catch (error) {
      return { ok: false, error: (error as Error).message }
    }
    secrets.set(provider, trimmed)
    if (settings.value.provider === provider) {
      rebuildTranslator()
      await refreshModels()
    }
    pushState()
    return { ok: true }
  })
  ipcMain.handle(IPC.removeKey, (_e, provider: ProviderId) => {
    if (PROVIDERS.some((p) => p.id === provider)) secrets.delete(provider)
    if (settings.value.provider === provider) {
      rebuildTranslator()
      state.models = []
    }
    return pushState()
  })
  ipcMain.handle(IPC.refreshModels, () => refreshModels())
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
  if (typeof patch.provider === 'string' && PROVIDERS.some((p) => p.id === patch.provider)) out.provider = patch.provider
  if (typeof patch.model === 'string') out.model = patch.model.slice(0, 200)
  if (typeof patch.ollamaUrl === 'string' && /^https?:\/\//.test(patch.ollamaUrl.trim())) out.ollamaUrl = patch.ollamaUrl.trim()
  if (Array.isArray(patch.keep)) out.keep = patch.keep.filter((k) => typeof k === 'string').map((k) => k.slice(0, 80)).slice(0, 100)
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
  secrets = new SecretStore(join(app.getPath('userData'), 'secrets.json'))
  rebuildTranslator()
  void refreshModels()
  registerIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  void stopSession().finally(() => app.quit())
})

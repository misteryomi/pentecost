import { app, BrowserWindow, clipboard, ipcMain, session, shell, systemPreferences } from 'electron'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import QRCode from 'qrcode'
import { LANGUAGES, type Caption, type SessionInfo } from '@pentecost/protocol'
import { startRelay, type Relay } from '@pentecost/relay/server'
import { IPC, type AppEvent, type AppState, type ProviderId, type Settings } from '../shared/ipc.ts'
import { demoTranslationTable } from './demo-sermon.ts'
import { DemoSpeaker } from './demo-speaker.ts'
import { Pipeline, followedLanguages } from './pipeline.ts'
import { RelayPublisher } from './publisher.ts'
import { SecretStore } from './secrets.ts'
import { SettingsStore } from './settings.ts'
import { SpeechInput } from './speech/input.ts'
import { SpeechModel, speechSupported } from './speech/model.ts'
import { RECOMMENDED_OLLAMA_MODELS, listOllamaModels, pullOllamaModel } from './translation/ollama.ts'
import { PROVIDERS, createTranslator, listModels, suggestModel } from './translation/providers.ts'
import { FixtureTranslator, type Translator } from './translation/types.ts'

// The phone page: inside the installed app's resources, or apps/listener/dist when run from source.
const LISTENER_DIST =
  process.env.PENTECOST_LISTENER_DIST ?? (app.isPackaged ? join(process.resourcesPath, 'listener') : join(__dirname, '..', '..', 'listener', 'dist'))

let win: BrowserWindow | null = null
let settings: SettingsStore
let secrets: SecretStore
let publisher: RelayPublisher | null = null
let localRelay: Relay | null = null
let speechModel: SpeechModel
let speech: SpeechInput
let modelDownload: AbortController | null = null
let ollamaPull: AbortController | null = null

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
  speech: { supported: speechSupported(), model: 'missing', progress: null, starting: false, listening: false, error: null },
  ollama: { running: null, recommended: RECOMMENDED_OLLAMA_MODELS.map((m) => ({ ...m })), pull: null, pullError: null },
}

const pipeline = new Pipeline({
  translator: () => translator,
  source: () => settings.value.source,
  targets: () => offeredLanguages(settings.value),
  // The demo's translations are ready-made, so there is nothing to save by leaving any out.
  wanted: (offered) => (translator === demoTranslator ? offered : followedLanguages(offered, state.listeners)),
  // A model on this computer does one thing at a time; online providers can overlap sentences.
  concurrency: () => (translator.id === 'ollama' ? 1 : 3),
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
  if (s.provider === 'ollama' && state.ollama.running === false) {
    state.ollama.running = null // shows that it is looking
    pushState()
  }
  try {
    const models = await listModels(s.provider, key, s.ollamaUrl)
    if (s.provider === 'ollama') state.ollama.running = true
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
    if (s.provider === 'ollama') state.ollama.running = false
    pushState()
    return { ok: false, error: (error as Error).message }
  }
}

/** Notices Ollama on this computer even before it is chosen, so the window can suggest it. */
async function detectOllama(): Promise<void> {
  if (settings.value.provider === 'ollama') return // refreshModels does it
  try {
    await listOllamaModels({ baseUrl: settings.value.ollamaUrl })
    state.ollama.running = true
  } catch {
    state.ollama.running = false
  }
  pushState()
}

async function pullOllama(model: string): Promise<AppState> {
  if (ollamaPull || !RECOMMENDED_OLLAMA_MODELS.some((m) => m.tag === model)) return snapshot()
  ollamaPull = new AbortController()
  state.ollama.pull = { model, done: 0, total: 0 }
  state.ollama.pullError = null
  pushState()
  try {
    let last = 0
    await pullOllamaModel({ baseUrl: settings.value.ollamaUrl }, model, (done, total) => {
      state.ollama.pull = { model, done, total }
      if (Date.now() - last > 250) {
        last = Date.now()
        pushState()
      }
    }, ollamaPull.signal)
    settings.update({ provider: 'ollama', model })
    rebuildTranslator()
    publisher?.updateSession(sessionInfo(settings.value))
    await refreshModels()
  } catch (error) {
    if ((error as Error).name !== 'AbortError') state.ollama.pullError = (error as Error).message
  } finally {
    ollamaPull = null
    state.ollama.pull = null
  }
  return pushState()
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
      ? `Port ${s.localPort} is already in use. Is Pentecost already open in another window? Close the other copy, then click Try again.`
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
    void pipeline.translateWaiting() // someone may have picked a language nobody was following
  })
  publisher.start()
  return pushState()
}

async function stopSession(): Promise<AppState> {
  demo.stop()
  await stopListening()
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
    const speechChanged = before.source !== next.source || before.boostChurchWords !== next.boostChurchWords || before.keep.join('\n') !== next.keep.join('\n')
    if (speechChanged) preloadSpeech()
    if (state.sessionOn) {
      const deliveryChanged = before.mode !== next.mode || before.relayUrl !== next.relayUrl || before.localPort !== next.localPort
      if (deliveryChanged) return stopSession().then(startSession)
      publisher?.updateSession(sessionInfo(next))
    }
    return pushState()
  })
  ipcMain.handle(IPC.startSession, () => startSession())
  ipcMain.handle(IPC.stopSession, () => stopSession())
  ipcMain.handle(IPC.setDemo, async (_e, on: boolean) => {
    if (on && state.sessionOn) {
      await stopListening() // one source at a time
      demo.start()
    } else demo.stop()
    return pushState()
  })
  ipcMain.handle(IPC.downloadSpeechModel, () => downloadSpeechModel())
  ipcMain.handle(IPC.cancelSpeechModel, () => {
    modelDownload?.abort()
    return snapshot()
  })
  ipcMain.handle(IPC.startListening, () => startListening())
  ipcMain.handle(IPC.stopListening, async () => {
    await stopListening()
    return pushState()
  })
  ipcMain.on(IPC.audio, (_e, pcm: ArrayBuffer) => {
    if (pcm instanceof ArrayBuffer || ArrayBuffer.isView(pcm)) speech.push(new Uint8Array(pcm as ArrayBuffer))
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
  ipcMain.handle(IPC.pullOllamaModel, (_e, model: string) => pullOllama(String(model)))
  ipcMain.handle(IPC.cancelOllamaPull, () => {
    ollamaPull?.abort()
    return snapshot()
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
  if (typeof patch.provider === 'string' && PROVIDERS.some((p) => p.id === patch.provider)) out.provider = patch.provider
  if (typeof patch.model === 'string') out.model = patch.model.slice(0, 200)
  if (typeof patch.ollamaUrl === 'string' && /^https?:\/\//.test(patch.ollamaUrl.trim())) out.ollamaUrl = patch.ollamaUrl.trim()
  if (typeof patch.boostChurchWords === 'boolean') out.boostChurchWords = patch.boostChurchWords
  if (typeof patch.audioDevice === 'string') out.audioDevice = patch.audioDevice.slice(0, 300)
  if (Array.isArray(patch.keep)) out.keep = patch.keep.filter((k) => typeof k === 'string').map((k) => k.slice(0, 80)).slice(0, 100)
  return out
}

// ---- speech

async function downloadSpeechModel(): Promise<AppState> {
  if (modelDownload || speechModel.isReady() || !state.speech.supported) return snapshot()
  modelDownload = new AbortController()
  Object.assign(state.speech, { model: 'downloading', progress: { done: 0, total: 1 }, error: null })
  pushState()
  try {
    await speechModel.download((progress) => {
      state.speech.progress = progress
      pushState()
    }, modelDownload.signal)
    Object.assign(state.speech, { model: 'ready', progress: null })
    preloadSpeech()
  } catch (error) {
    const aborted = (error as Error).name === 'AbortError'
    Object.assign(state.speech, { model: 'missing', progress: null, error: aborted ? null : `Download failed: ${(error as Error).message}` })
  } finally {
    modelDownload = null
  }
  return pushState()
}

/** What the recognizer listens for, from the settings. */
function speechSettings(): [language: string, churchWords: string[] | null] {
  const s = settings.value
  return [s.source, s.boostChurchWords ? s.keep : null]
}

/** Load the speech model ahead of time, so Start listening hears the very first words. */
function preloadSpeech(): void {
  if (state.speech.model === 'ready' && !state.speech.listening && !state.speech.starting) void speech.preload(...speechSettings())
}

async function startListening(): Promise<AppState> {
  if (!state.sessionOn || speech.listening || state.speech.starting || state.speech.model !== 'ready') return snapshot()
  demo.stop()
  if (process.platform === 'darwin' && !(await systemPreferences.askForMediaAccess('microphone'))) {
    state.speech.error = 'Microphone access is off. Turn it on in System Settings › Privacy & Security › Microphone.'
    return pushState()
  }
  Object.assign(state.speech, { starting: true, error: null })
  pushState()
  try {
    await speech.start(...speechSettings())
    state.speech.listening = true
  } catch (error) {
    state.speech.error = (error as Error).message
  } finally {
    state.speech.starting = false
  }
  // The window starts the microphone when it sees listening = true.
  return pushState()
}

async function stopListening(): Promise<void> {
  if (!state.speech.listening && !speech.listening) return
  state.speech.listening = false
  pushState() // the window stops the microphone first
  await speech.stop()
  preloadSpeech() // ready for the next Start listening
}

function setupSpeech(): void {
  speechModel = new SpeechModel(join(app.getPath('userData'), 'models', 'nemotron-3.5-streaming'))
  speech = new SpeechInput(join(__dirname, 'speech-worker.cjs'), speechModel, join(app.getPath('userData'), 'hotwords.txt'))
  if (speechModel.isReady()) state.speech.model = 'ready'
  preloadSpeech()
  speech.on('partial', (text) => {
    if (text) pipeline.partial(text)
  })
  speech.on('final', (text) => void pipeline.final(text))
  speech.on('failed', (message) => {
    Object.assign(state.speech, { listening: false, error: message })
    pushState()
  })
}

/** Only this app's own page may use the microphone. */
function setupPermissions(): void {
  const ours = (url: string) => url.startsWith('file://')
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const audioOnly = permission === 'media' && (details as { mediaTypes?: string[] }).mediaTypes?.every((t) => t === 'audio')
    callback(Boolean(audioOnly && ours(webContents.getURL())))
  })
  session.defaultSession.setPermissionCheckHandler((_wc, permission, origin) => permission === 'media' && ours(origin))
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

/**
 * Self-test for installed builds: PENTECOST_SELFTEST_WAV=<16 kHz mono 16-bit WAV> runs it through the
 * real speech process and prints what was heard, with no window. Exit code 0 only if speech came out.
 */
async function selfTest(wavPath: string): Promise<void> {
  const { readFileSync, existsSync } = await import('node:fs')
  const out = (line: string) => process.stdout.write(`${line}\n`)
  try {
    out(`listener page: ${existsSync(join(LISTENER_DIST, 'index.html')) ? 'found' : 'MISSING'} (${LISTENER_DIST})`)
    if (!speechModel.isReady()) throw new Error('speech model not downloaded')
    const heard: string[] = []
    const t0 = Date.now()
    const at = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`
    speech.on('final', (t) => heard.push(t))
    speech.on('partial', (t) => t && out(`${at()} partial: ${t}`))
    // The same path as the app: load in advance, then start (which reuses the loaded model).
    await speech.preload('en', ['Pastor Ade'])
    out(`${at()} model loaded`)
    await speech.start('en', ['Pastor Ade'])
    const wav = readFileSync(wavPath)
    const data = wav.subarray(wav.indexOf(Buffer.from('data')) + 8)
    // 100 ms chunks at real speed, as the microphone sends them.
    for (let i = 0; i < data.length; i += 3200) {
      speech.push(new Uint8Array(data.subarray(i, i + 3200)))
      await new Promise((r) => setTimeout(r, 100))
    }
    out(`${at()} audio finished`)
    await speech.stop()
    for (const t of heard) out(`heard: ${t}`)
    app.exit(heard.length ? 0 : 1)
  } catch (error) {
    out(`self-test failed: ${(error as Error).message}`)
    app.exit(1)
  }
}

// One copy at a time: a second copy couldn't serve phones on the same port.
if (!process.env.PENTECOST_SELFTEST_WAV && !app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.focus()
})

app.whenReady().then(() => {
  settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'))
  if (process.env.PENTECOST_SELFTEST_WAV) {
    secrets = new SecretStore(join(app.getPath('userData'), 'secrets.json'))
    rebuildTranslator()
    setupSpeech()
    void selfTest(process.env.PENTECOST_SELFTEST_WAV)
    return
  }
  secrets = new SecretStore(join(app.getPath('userData'), 'secrets.json'))
  rebuildTranslator()
  void refreshModels()
  setupSpeech()
  setupPermissions()
  void detectOllama()
  registerIpc()
  createWindow()
  // The session runs whenever the app is open: phones can join straight away.
  void startSession()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  void stopSession().finally(() => app.quit())
})

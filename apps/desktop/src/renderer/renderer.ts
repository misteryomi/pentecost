import { LANGUAGES, type Caption } from '@pentecost/protocol'
import type { Api, AppState, DeliveryMode, ProviderId } from '../shared/ipc.ts'
import { AudioCapture, listInputs } from './audio.ts'

declare global {
  interface Window {
    pentecost: Api
  }
}

const api = window.pentecost
const MAX_SENTENCES = 60

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const els = {
  sessionLabel: $('session-label'),
  status: $('status'),
  demo: $<HTMLButtonElement>('demo'),
  listen: $<HTMLButtonElement>('listen'),
  device: $<HTMLSelectElement>('device'),
  meter: $('meter-fill'),
  boost: $<HTMLInputElement>('boost'),
  speechModel: $('speech-model'),
  speechError: $('speech-error'),
  session: $<HTMLButtonElement>('session'),
  church: $<HTMLInputElement>('church'),
  title: $<HTMLInputElement>('title'),
  languages: $('languages'),
  languagesHint: $('languages-hint'),
  provider: $<HTMLSelectElement>('provider'),
  providerNote: $('provider-note'),
  keyRow: $('key-row'),
  apiKey: $<HTMLInputElement>('api-key'),
  saveKey: $<HTMLButtonElement>('save-key'),
  keyStatus: $('key-status'),
  ollamaRow: $('ollama-row'),
  ollamaHelp: $('ollama-help'),
  ollamaUrl: $<HTMLInputElement>('ollama-url'),
  modelRow: $('model-row'),
  model: $<HTMLSelectElement>('model'),
  translationError: $('translation-error'),
  setupNotice: $('setup-notice'),
  setupNoticeText: $('setup-notice-text'),
  setupTranslation: $<HTMLButtonElement>('setup-translation'),
  keep: $<HTMLInputElement>('keep'),
  relayRow: $('relay-url-row'),
  relayUrl: $<HTMLInputElement>('relay-url'),
  feed: $('feed'),
  feedEmpty: $('feed-empty'),
  qr: $<HTMLImageElement>('qr'),
  qrEmpty: $('qr-empty'),
  joinUrl: $('join-url'),
  open: $<HTMLButtonElement>('open'),
  copy: $<HTMLButtonElement>('copy'),
  listeners: $('listeners'),
  total: $('total'),
}

let state: AppState

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { dataset?: Record<string, string> } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  const { dataset, ...rest } = props
  Object.assign(node, rest)
  if (dataset) Object.assign(node.dataset, dataset)
  node.append(...children)
  return node
}

// ---- state → screen

const STATUS_TEXT: Record<AppState['relay'], string> = {
  off: 'Not started',
  connecting: 'Connecting…',
  live: 'Live',
  reconnecting: 'Reconnecting…',
  error: 'Problem',
}

function render(next: AppState): void {
  state = next
  const s = next.settings

  els.sessionLabel.textContent = `${s.church} · ${s.title}`
  els.status.textContent = next.relay === 'error' && next.relayDetail ? next.relayDetail : STATUS_TEXT[next.relay]
  els.status.className = `pill ${next.relay === 'live' ? 'live' : next.relay === 'error' ? 'error' : next.relay === 'off' ? '' : 'warn'}`

  // The session starts with the app; the button only appears if starting it failed.
  els.session.hidden = next.sessionOn
  els.demo.disabled = !next.sessionOn
  els.demo.textContent = next.demo ? 'Stop demo sermon' : 'Play demo sermon'

  if (document.activeElement !== els.church) els.church.value = s.church
  if (document.activeElement !== els.title) els.title.value = s.title
  if (document.activeElement !== els.relayUrl) els.relayUrl.value = s.relayUrl
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) radio.checked = radio.value === s.mode
  els.relayRow.hidden = s.mode !== 'internet'

  els.languages.replaceChildren(
    ...next.available.map((lang) => {
      const on = s.languages.includes(lang.code)
      const chip = el('button', { type: 'button', className: 'chip', lang: lang.code, dir: lang.dir }, lang.name)
      chip.setAttribute('aria-pressed', String(on))
      chip.onclick = () =>
        api.updateSettings({ languages: on ? s.languages.filter((c) => c !== lang.code) : [...s.languages, lang.code] })
      return chip
    }),
  )

  renderTranslation(next)
  renderSpeech(next)

  els.qr.hidden = !next.qr
  els.qrEmpty.hidden = !!next.qr
  if (next.qr) els.qr.src = next.qr
  els.joinUrl.textContent = next.joinUrl ?? ''
  els.open.disabled = els.copy.disabled = !next.joinUrl

  els.listeners.replaceChildren(
    ...s.languages.map((code) => {
      const lang = LANGUAGES[code]
      return el('li', {}, el('span', { lang: code, dir: lang?.dir ?? 'ltr' }, lang?.name ?? code), el('strong', {}, String(next.listeners[code] ?? 0)))
    }),
  )
  els.total.textContent = next.sessionOn ? `${next.totalListeners} phone${next.totalListeners === 1 ? '' : 's'} connected` : ''
}

function renderTranslation(next: AppState): void {
  const s = next.settings
  const info = next.providers.find((p) => p.id === s.provider)

  els.provider.replaceChildren(
    ...next.providers.map((p) =>
      el('option', { value: p.id }, p.id === 'ollama' && next.ollama.running ? `${p.name} · found` : p.name),
    ),
  )
  els.provider.value = s.provider
  els.providerNote.textContent = info?.note ?? ''
  els.languagesHint.textContent = next.canTranslate ? '' : 'The demo only has translations for these languages. Set up translation for more.'

  els.setupNotice.hidden = next.canTranslate
  els.setupNoticeText.textContent = `Translation isn’t set up yet, so phones will only show what is said, not a translation. ${
    s.provider === 'ollama' ? 'Finish setting up Ollama under Translation.' : info?.needsKey && !info.hasKey ? `Add your key for ${info.name}.` : info?.needsKey ? 'Your key is saved, but no model is chosen. Check the internet connection.' : 'Add a free Google key.'
  }`

  els.keyRow.hidden = !info?.needsKey
  if (info?.needsKey) {
    const link = info.keyUrl ? el('a', { href: info.keyUrl, target: '_blank', rel: 'noreferrer' }, 'Get a key') : null
    if (info.hasKey) {
      const remove = el('button', { type: 'button', className: 'linkish' }, 'Remove')
      remove.onclick = () => api.removeKey(info.id)
      const where = next.keysEncrypted ? 'kept in this computer’s keychain' : 'stored on this computer (no keychain available)'
      els.keyStatus.replaceChildren(el('span', { className: 'ok-text' }, 'Key saved'), ` · ${where} · `, remove)
      els.apiKey.placeholder = 'Paste a new key to replace it'
    } else {
      els.keyStatus.replaceChildren('No key yet. ', ...(link ? [link] : []))
      els.apiKey.placeholder = 'Paste the key'
    }
  }

  els.ollamaRow.hidden = s.provider !== 'ollama' || next.ollama.running !== false
  if (document.activeElement !== els.ollamaUrl) els.ollamaUrl.value = s.ollamaUrl
  renderOllamaHelp(next)

  const showModels = s.provider !== 'demo' && (next.models.length > 0 || !!s.model)
  els.modelRow.hidden = !showModels
  const models = next.models.includes(s.model) || !s.model ? next.models : [s.model, ...next.models]
  els.model.replaceChildren(...models.map((m) => el('option', { value: m }, m)))
  els.model.value = s.model

  els.translationError.hidden = !next.translationError
  els.translationError.textContent = next.translationError ?? ''
  if (document.activeElement !== els.keep) els.keep.value = s.keep.join(', ')
}

function renderOllamaHelp(next: AppState): void {
  const o = next.ollama
  els.ollamaHelp.hidden = next.settings.provider !== 'ollama'
  if (els.ollamaHelp.hidden) return

  if (o.running === false) {
    const download = el('a', { href: 'https://ollama.com/download', target: '_blank', rel: 'noreferrer' }, 'ollama.com/download')
    const check = el('button', { type: 'button', className: 'secondary' }, 'Check again')
    check.onclick = () => api.refreshModels()
    els.ollamaHelp.replaceChildren(
      el('p', { className: 'hint' }, 'Ollama isn’t running on this computer yet. It’s free:'),
      el('ol', { className: 'guide' },
        el('li', {}, 'Download it from ', download, ' (Windows or Mac) and install it.'),
        el('li', {}, 'Open Ollama. It runs quietly in the background.'),
        el('li', {}, 'Come back here and click Check again.'),
      ),
      check,
    )
    return
  }
  if (o.running === null) {
    els.ollamaHelp.replaceChildren(el('p', { className: 'hint' }, 'Looking for Ollama on this computer…'))
    return
  }

  const rows: HTMLElement[] = []
  if (o.pull) {
    const pct = o.pull.total ? Math.round((o.pull.done / o.pull.total) * 100) : 0
    const bar = el('div', { className: 'progress' }, el('div'))
    ;(bar.firstElementChild as HTMLElement).style.width = `${pct}%`
    const cancel = el('button', { type: 'button', className: 'linkish' }, 'Cancel')
    cancel.onclick = () => api.cancelOllamaPull()
    rows.push(bar, el('p', { className: 'hint' }, `Downloading ${o.pull.model}… ${o.pull.total ? `${mb(o.pull.done)} of ${mb(o.pull.total)}` : 'starting'} · `, cancel))
  }
  const missing = o.recommended.filter((m) => m.tag !== o.pull?.model && !next.models.includes(m.tag))
  if (missing.length) {
    rows.push(el('p', { className: 'hint' }, next.models.length ? 'Other models you can add:' : 'Ollama is running. Download a model to translate with:'))
    for (const m of missing) {
      const button = el('button', { type: 'button', className: 'secondary' }, 'Download')
      button.disabled = Boolean(o.pull)
      button.onclick = () => api.pullOllamaModel(m.tag)
      rows.push(el('div', { className: 'model-choice' }, el('div', {}, el('strong', {}, `${m.tag} · ${m.size}`), el('span', {}, m.note)), button))
    }
  }
  if (o.pullError) rows.push(el('p', { className: 'error-text' }, o.pullError))
  els.ollamaHelp.replaceChildren(...rows)
}

// ---- sound in

const capture = new AudioCapture(
  (pcm) => api.sendAudio(pcm),
  (level) => (els.meter.style.width = `${Math.round(level * 100)}%`),
)

function mb(bytes: number): string {
  return `${Math.round(bytes / 1_000_000)} MB`
}

function renderSpeech(next: AppState): void {
  const sp = next.speech
  els.listen.disabled = !next.sessionOn || sp.model !== 'ready' || sp.starting
  els.listen.textContent = sp.starting ? 'Starting…' : sp.listening ? 'Stop listening' : 'Start listening'
  els.listen.classList.toggle('listening', sp.listening)
  els.listen.title = sp.model !== 'ready' ? 'Download the speech model first (Sound in).' : !next.sessionOn ? 'Phones can’t connect yet. See the message at the top.' : ''

  if (!sp.supported) {
    els.speechModel.replaceChildren(el('p', { className: 'hint' }, 'Speech recognition does not run on this computer yet (Intel Macs are not supported). The demo sermon still works.'))
  } else if (sp.model === 'ready') {
    els.speechModel.replaceChildren(el('p', { className: 'hint' }, el('span', { className: 'ok-text' }, 'Speech recognition ready'), ' · runs on this computer, nothing leaves it'))
  } else if (sp.model === 'downloading' && sp.progress) {
    const pct = Math.min(100, Math.round((sp.progress.done / sp.progress.total) * 100))
    const bar = el('div', { className: 'progress' }, el('div'))
    ;(bar.firstElementChild as HTMLElement).style.width = `${pct}%`
    const cancel = el('button', { type: 'button', className: 'linkish' }, 'Cancel')
    cancel.onclick = () => api.cancelSpeechModel()
    els.speechModel.replaceChildren(bar, el('p', { className: 'hint' }, `Downloading speech model… ${mb(sp.progress.done)} of about ${mb(sp.progress.total)} · `, cancel))
  } else {
    const button = el('button', { type: 'button', className: 'secondary' }, 'Download speech model (680 MB)')
    button.onclick = () => api.downloadSpeechModel()
    els.speechModel.replaceChildren(
      button,
      el('p', { className: 'hint' }, 'Needed once. It turns the sermon into text on this computer, in about 40 languages, without an internet connection.'),
    )
  }
  els.speechError.hidden = !sp.error
  els.speechError.textContent = sp.error ?? ''

  if (document.activeElement !== els.device) els.device.value = next.settings.audioDevice
  els.boost.checked = next.settings.boostChurchWords
  void syncCapture(next)
}

let syncing = Promise.resolve()
/** The main process decides when to listen; the window owns the microphone. */
function syncCapture(next: AppState): Promise<void> {
  syncing = syncing.then(async () => {
    if (next.speech.listening && !capture.running) {
      try {
        await capture.start(next.settings.audioDevice)
        void refreshDevices() // names are only visible once the microphone is allowed
      } catch (error) {
        els.speechError.hidden = false
        els.speechError.textContent = `The microphone could not start: ${(error as Error).message}`
        await api.stopListening()
      }
    } else if (!next.speech.listening && capture.running) {
      await capture.stop()
    }
  })
  return syncing
}

async function refreshDevices(): Promise<void> {
  let inputs: MediaDeviceInfo[] = []
  try {
    inputs = await listInputs()
  } catch (error) {
    console.warn('could not list audio inputs:', error)
  }
  const current = state?.settings.audioDevice ?? ''
  els.device.replaceChildren(
    el('option', { value: '' }, 'System default'),
    ...inputs.filter((d) => d.deviceId !== 'default').map((d, i) => el('option', { value: d.deviceId }, d.label || `Input ${i + 1}`)),
  )
  els.device.value = [...els.device.options].some((o) => o.value === current) ? current : ''
}

// ---- captions → transcript

const sentences = new Map<number, { root: HTMLElement; source: HTMLElement; translations: HTMLElement }>()

function addCaption(c: Caption): void {
  if (!state) return
  let entry = sentences.get(c.seq)
  if (!entry) {
    const source = el('div', { className: 'source' })
    const translations = el('div')
    const root = el('article', { className: 'sentence' }, source, translations)
    entry = { root, source, translations }
    sentences.set(c.seq, entry)
    els.feedEmpty.remove()
    els.feed.append(root)
    while (sentences.size > MAX_SENTENCES) {
      const oldest = sentences.keys().next().value as number
      sentences.get(oldest)?.root.remove()
      sentences.delete(oldest)
    }
  }

  if (c.lang === state.settings.source) {
    entry.source.replaceChildren(...(c.final ? [] : [el('span', { className: 'speaking-label' }, 'SPEAKING  ')]), c.text)
    entry.root.classList.toggle('speaking', !c.final)
  } else {
    const lang = LANGUAGES[c.lang]
    const text = el('span', { lang: c.lang, dir: lang?.dir ?? 'ltr' }, c.text)
    if (c.verse) text.prepend(el('span', { className: 'verse' }, `${c.verse.ref} · ${c.verse.bible}`))
    const row = el('div', { className: 'tr', dataset: { lang: c.lang } }, el('span', { className: 'lang' }, lang?.name ?? c.lang), text)
    entry.translations.querySelector(`[data-lang="${CSS.escape(c.lang)}"]`)?.remove()
    entry.translations.append(row)
  }

  // Keep the newest sentence in view unless the operator scrolled up.
  const panel = els.feed.parentElement!
  if (panel.scrollHeight - panel.scrollTop - panel.clientHeight < 120) panel.scrollTop = panel.scrollHeight
}

// ---- screen → actions

els.session.onclick = () => api.startSession()
els.demo.onclick = () => api.setDemo(!state.demo)
els.church.onchange = () => api.updateSettings({ church: els.church.value })
els.title.onchange = () => api.updateSettings({ title: els.title.value })
els.relayUrl.onchange = () => api.updateSettings({ relayUrl: els.relayUrl.value })
for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
  radio.onchange = () => api.updateSettings({ mode: radio.value as DeliveryMode })
}
els.listen.onclick = () => (state.speech.listening ? api.stopListening() : api.startListening())
els.device.onchange = async () => {
  await api.updateSettings({ audioDevice: els.device.value })
  if (capture.running) {
    await capture.stop()
    await syncCapture(state)
  }
}
els.boost.onchange = () => api.updateSettings({ boostChurchWords: els.boost.checked })
navigator.mediaDevices.addEventListener('devicechange', () => void refreshDevices())
void refreshDevices()
els.provider.onchange = () => api.updateSettings({ provider: els.provider.value as ProviderId })
els.setupTranslation.onclick = async () => {
  if (state.settings.provider === 'demo') render(await api.updateSettings({ provider: 'google' }))
  const target = els.keyRow.hidden ? els.provider : els.apiKey
  target.scrollIntoView({ block: 'center' })
  target.focus()
}
els.model.onchange = () => api.updateSettings({ model: els.model.value })
els.ollamaUrl.onchange = () => api.updateSettings({ ollamaUrl: els.ollamaUrl.value })
els.keep.onchange = () => api.updateSettings({ keep: els.keep.value.split(',') })
els.saveKey.onclick = async () => {
  const key = els.apiKey.value
  els.saveKey.disabled = true
  els.saveKey.textContent = 'Checking…'
  const result = await api.saveKey(state.settings.provider, key)
  els.saveKey.disabled = false
  els.saveKey.textContent = 'Save'
  if (result.ok) els.apiKey.value = ''
  else els.keyStatus.replaceChildren(el('span', { className: 'error-text' }, result.error ?? 'The key did not work.'))
}
els.apiKey.onkeydown = (e) => {
  if (e.key === 'Enter') els.saveKey.click()
}
els.open.onclick = () => api.openJoinUrl()
els.copy.onclick = async () => {
  await api.copyJoinUrl()
  els.copy.textContent = 'Copied'
  setTimeout(() => (els.copy.textContent = 'Copy link'), 1500)
}

api.onEvent((event) => {
  if (event.type === 'state') render(event.state)
  else addCaption(event.caption)
})
void api.getState().then(render)

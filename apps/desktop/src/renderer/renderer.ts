import { LANGUAGES, type Caption } from '@pentecost/protocol'
import type { Api, AppState, DeliveryMode } from '../shared/ipc.ts'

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
  session: $<HTMLButtonElement>('session'),
  church: $<HTMLInputElement>('church'),
  title: $<HTMLInputElement>('title'),
  languages: $('languages'),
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

  els.session.textContent = next.sessionOn ? 'End session' : 'Start session'
  els.session.classList.toggle('stop', next.sessionOn)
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

els.session.onclick = () => (state.sessionOn ? api.stopSession() : api.startSession())
els.demo.onclick = () => api.setDemo(!state.demo)
els.church.onchange = () => api.updateSettings({ church: els.church.value })
els.title.onchange = () => api.updateSettings({ title: els.title.value })
els.relayUrl.onchange = () => api.updateSettings({ relayUrl: els.relayUrl.value })
for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
  radio.onchange = () => api.updateSettings({ mode: radio.value as DeliveryMode })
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

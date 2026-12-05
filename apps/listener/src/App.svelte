<script lang="ts">
  import { onDestroy, tick } from 'svelte'
  import type { Language } from '@pentecost/protocol'
  import { Connection, type Line } from './connection.svelte.ts'
  import { strings } from './i18n.ts'

  const LANG_KEY = 'pentecost.lang'
  const SIZE_KEY = 'pentecost.textSize'

  const room = roomFromUrl()
  // A link or QR code can choose the language (…/r/my-church?lang=ar); otherwise use the last choice.
  const urlLang = new URLSearchParams(location.search).get('lang')
  const conn = room ? new Connection(room, urlLang ?? localStorage.getItem(LANG_KEY)) : null
  onDestroy(() => conn?.stop())

  let textSize = $state(Number(localStorage.getItem(SIZE_KEY)) || 18)
  let picking = $state(false)
  let feed = $state<HTMLElement | null>(null)
  let atBottom = $state(true)

  const session = $derived(conn?.session ?? null)
  const language = $derived<Language | undefined>(session?.languages.find((l) => l.code === conn?.lang))
  const t = $derived(strings(language?.code))
  const showPicker = $derived(!!session && (!language || picking))

  /** Translated sentences, then the newest sentence still waiting for its translation. */
  const view = $derived.by(() => {
    const lines = conn?.lines ?? []
    const done = lines.filter((l) => l.translated)
    const lastDone = done.at(-1)?.seq ?? -Infinity
    const pending: Line | undefined = lines.filter((l) => l.source && !l.translated && l.seq > lastDone).at(-1)
    return { done, pending }
  })

  function roomFromUrl(): string | null {
    const match = location.pathname.match(/^\/r\/([^/]+)/)
    const room = match?.[1] ?? new URLSearchParams(location.search).get('room')
    return room ? decodeURIComponent(room).toLowerCase() : null
  }

  function choose(lang: Language) {
    localStorage.setItem(LANG_KEY, lang.code)
    conn?.setLang(lang.code)
    picking = false
    atBottom = true
  }

  function resize(delta: number) {
    textSize = Math.min(30, Math.max(14, textSize + delta))
    localStorage.setItem(SIZE_KEY, String(textSize))
  }

  function onScroll() {
    if (!feed) return
    atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 48
  }

  async function jumpToLatest() {
    atBottom = true
    await tick()
    feed?.scrollTo({ top: feed.scrollHeight, behavior: 'smooth' })
  }

  // Follow new text, unless the listener has scrolled up to reread.
  $effect(() => {
    void view.done.length
    void view.done.at(-1)?.translated?.text
    void view.pending?.source?.text
    if (atBottom && feed) tick().then(() => feed?.scrollTo({ top: feed.scrollHeight }))
  })

  // Lay the page out right-to-left for Arabic, Farsi and others.
  $effect(() => {
    document.documentElement.lang = language?.code ?? 'en'
    document.documentElement.dir = language?.dir ?? 'ltr'
  })

  // Keep the screen on while reading, where the browser allows it.
  $effect(() => {
    if (!language || !('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    const request = () => {
      if (document.visibilityState === 'visible') {
        navigator.wakeLock.request('screen').then((l) => (lock = l)).catch(() => {})
      }
    }
    request()
    document.addEventListener('visibilitychange', request)
    return () => {
      document.removeEventListener('visibilitychange', request)
      lock?.release().catch(() => {})
    }
  })
</script>

<div class="page">
  {#if !conn}
    <main class="center">
      <p class="message">{t.noRoom}</p>
    </main>
  {:else}
    <header>
      <div class="title">
        <span class="dot" class:live={conn.live} aria-hidden="true"></span>
        <h1>{session?.church ?? ''}</h1>
        <span class="muted">{session?.title ?? ''}</span>
      </div>
      {#if language && !showPicker}
        <button class="lang" onclick={() => (picking = true)} aria-label={t.changeLanguage}>
          {language.name}
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
        </button>
      {/if}
    </header>

    {#if conn.status === 'reconnecting'}
      <div class="banner" role="status">{t.reconnecting}</div>
    {:else if session && !conn.live}
      <div class="banner" role="status">{t.paused}</div>
    {/if}

    {#if conn.ended}
      <main class="center"><p class="message">{t.ended}</p></main>
    {:else if !session}
      <main class="center">
        <p class="message">{t.waiting}</p>
        <p class="muted">{t.waitingHint}</p>
      </main>
    {:else if showPicker}
      <main class="picker">
        <h2>{t.pickLanguage}</h2>
        <div class="choices">
          {#each session.languages as l (l.code)}
            <button lang={l.code} dir={l.dir} class:selected={l.code === conn.lang} onclick={() => choose(l)}>{l.name}</button>
          {/each}
        </div>
      </main>
    {:else}
      <main class="feed" bind:this={feed} onscroll={onScroll} style:--size="{textSize}px" lang={language?.code} dir={language?.dir}>
        {#if view.done.length === 0 && !view.pending}
          <p class="muted center-text">{t.waitingHint}</p>
        {/if}
        {#each view.done as line, i (line.seq)}
          {@const c = line.translated!}
          {#if c.verse}
            <figure class="verse" class:latest={i === view.done.length - 1}>
              <figcaption>{c.verse.ref} · {c.verse.bible}</figcaption>
              <blockquote>{c.text}</blockquote>
            </figure>
          {:else}
            <p class="line" class:latest={i === view.done.length - 1}>{c.text}</p>
          {/if}
        {/each}
        {#if view.pending?.source}
          <p class="pending" lang={session.source.code} dir={session.source.dir}>
            <span>{t.beingSaid} · {session.source.name}</span>
            {view.pending.source.text}
          </p>
        {/if}
      </main>

      {#if !atBottom}
        <button class="jump" onclick={jumpToLatest}>{t.latest} ↓</button>
      {/if}

      <footer>
        <button onclick={() => resize(-2)} aria-label={t.smaller}>A−</button>
        <button class="big" onclick={() => resize(2)} aria-label={t.larger}>A+</button>
      </footer>
    {/if}
  {/if}
</div>

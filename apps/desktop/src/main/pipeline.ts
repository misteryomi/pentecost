import type { Caption, LangCode } from '@pentecost/protocol'
import { LANGUAGES } from '@pentecost/protocol'
import { looksLikeLanguage } from './translation/script-check.ts'
import type { Translator } from './translation/types.ts'

export interface BibleText {
  text: string
  ref: string
  bible: string
}

export interface PipelineOptions {
  translator: () => Translator
  source: () => LangCode
  /** Languages listeners can pick. */
  targets: () => LangCode[]
  /** The offered languages worth translating into right now. Default: all of them. */
  wanted?: (offered: LangCode[]) => LangCode[]
  /** Sentences translated at the same time. Default 1. */
  concurrency?: () => number
  keep: () => string[]
  publish: (caption: Caption) => void
  /** Called with null after a sentence translates cleanly, so the UI can clear an old error. */
  onTranslationResult?: (error: Error | null) => void
}

const CONTEXT_SENTENCES = 4
/**
 * Only the newest sentences are translated. When translation can't keep up, older waiting
 * sentences are skipped, so phones stay close to what is being said. Someone who starts
 * following a new language gets these sentences too.
 */
export const RECENT_SENTENCES = 4

interface Sentence {
  seq: number
  text: string
  source: LangCode
  context: string[]
  /** Languages already translated, or being translated. Each is tried once. */
  handled: Set<LangCode>
}

/** With nobody following yet, translate one language so the operator can see it working. */
export function followedLanguages(offered: LangCode[], listeners: Record<LangCode, number>): LangCode[] {
  const followed = offered.filter((lang) => (listeners[lang] ?? 0) > 0)
  return followed.length ? followed : offered.slice(0, 1)
}

/**
 * Turns spoken sentences into captions: the source text while it is being said, then a
 * translation in each language being followed. All languages of a sentence go to the
 * translator together, however many people are listening.
 */
export class Pipeline {
  private seq = 1
  private readonly context: string[] = []
  private recent: Sentence[] = []
  private active = 0

  constructor(private readonly opts: PipelineOptions) {}

  /** The sentence so far, while it is still being spoken. */
  partial(text: string): void {
    this.opts.publish(this.caption(this.opts.source(), text, false))
  }

  /**
   * A finished sentence. When it is a Bible verse, pass each language's Bible text so
   * listeners get their own Bible instead of a machine translation.
   */
  async final(text: string, bibleTexts?: Record<LangCode, BibleText>): Promise<void> {
    const seq = this.seq++
    const context = [...this.context]
    this.context.push(text)
    if (this.context.length > CONTEXT_SENTENCES) this.context.shift()

    const source = this.opts.source()
    this.opts.publish(this.caption(source, text, true, seq))

    const handled = new Set<LangCode>()
    for (const target of this.opts.targets()) {
      const bible = target === source ? undefined : bibleTexts?.[target]
      if (!bible) continue
      this.opts.publish({ ...this.caption(target, bible.text, true, seq), verse: { ref: bible.ref, bible: bible.bible } })
      handled.add(target)
    }

    this.recent.push({ seq, text, source, context, handled })
    while (this.recent.length > RECENT_SENTENCES) {
      const old = this.recent.shift()!
      if (old.source === source && !old.handled.size) console.warn(`translation is behind: skipped sentence ${old.seq}`)
    }
    await this.translateWaiting()
  }

  /**
   * Translates what is waiting, new sentences before catching up, unless enough sentences are already being
   * translated. Also call it when listeners change, to catch up a newly followed language.
   */
  async translateWaiting(): Promise<void> {
    while (this.active < Math.max(1, this.opts.concurrency?.() ?? 1)) {
      const job = this.nextJob()
      if (!job) return
      this.active++
      try {
        await this.translate(job.sentence, job.targets)
      } finally {
        this.active--
      }
    }
  }

  private nextJob(): { sentence: Sentence; targets: LangCode[] } | null {
    const source = this.opts.source()
    const offered = this.opts.targets().filter((t) => t !== source)
    const wanted = this.opts.wanted?.(offered) ?? offered
    // New sentences first: catching up someone who just joined must not delay everyone else.
    const live = this.recent.filter((s) => !s.handled.size)
    const catchUp = this.recent.filter((s) => s.handled.size)
    for (const sentence of [...live, ...catchUp]) {
      if (sentence.source !== source) continue // said before the preaching language was changed
      const targets = wanted.filter((t) => !sentence.handled.has(t))
      if (!targets.length) continue
      for (const t of targets) sentence.handled.add(t)
      return { sentence, targets }
    }
    return null
  }

  private async translate({ seq, text, source, context }: Sentence, toTranslate: LangCode[]): Promise<void> {
    try {
      const translations = await this.opts.translator().translate({ text, source, targets: toTranslate, context, keep: this.opts.keep() })
      const missing: LangCode[] = []
      const garbled: LangCode[] = []
      for (const target of toTranslate) {
        const translated = translations[target]
        if (translated === undefined) missing.push(target)
        // Text in the wrong writing system is gibberish from a model that can't do this language.
        else if (!looksLikeLanguage(translated, target)) garbled.push(target)
        // An empty translation means filler ("um", "okay"): nothing to show.
        else if (translated) this.opts.publish(this.caption(target, translated, true, seq))
      }
      const name = (code: LangCode) => LANGUAGES[code]?.name ?? code
      const problems = [
        ...(garbled.length ? [`The model can't translate into ${garbled.map(name).join(', ')}: it wrote in the wrong script, so nothing was shown. Choose another model or remove the language.`] : []),
        ...(missing.length ? [`No translation came back for: ${missing.map(name).join(', ')}`] : []),
      ]
      this.opts.onTranslationResult?.(problems.length ? new Error(problems.join(' ')) : null)
    } catch (error) {
      this.opts.onTranslationResult?.(error as Error)
    }
  }

  private caption(lang: LangCode, text: string, final: boolean, seq = this.seq): Caption {
    return { seq, lang, text, final, ts: Date.now() }
  }
}

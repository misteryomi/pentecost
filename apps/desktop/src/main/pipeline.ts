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
  /** Languages to translate each sentence into. */
  targets: () => LangCode[]
  keep: () => string[]
  publish: (caption: Caption) => void
  /** Called with null after a sentence translates cleanly, so the UI can clear an old error. */
  onTranslationResult?: (error: Error | null) => void
}

const CONTEXT_SENTENCES = 4

/**
 * Turns spoken sentences into captions: the source text while it is being said, then a
 * translation in each offered language. Each sentence goes to the translator once, for all
 * languages together, however many people are listening.
 */
export class Pipeline {
  private seq = 1
  private readonly context: string[] = []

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

    const targets = this.opts.targets().filter((t) => t !== source)
    const toTranslate: LangCode[] = []
    for (const target of targets) {
      const bible = bibleTexts?.[target]
      if (bible) this.opts.publish({ ...this.caption(target, bible.text, true, seq), verse: { ref: bible.ref, bible: bible.bible } })
      else toTranslate.push(target)
    }
    if (toTranslate.length === 0) return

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

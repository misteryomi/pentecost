import type { Caption, LangCode } from '@pentecost/protocol'
import type { Translator } from './translator.ts'

export interface BibleText {
  text: string
  ref: string
  bible: string
}

export interface PipelineOptions {
  translator: Translator
  source: () => LangCode
  /** Languages to translate each sentence into. */
  targets: () => LangCode[]
  publish: (caption: Caption) => void
  onError?: (error: Error, lang: LangCode) => void
}

const CONTEXT_SENTENCES = 4

/**
 * Turns spoken sentences into captions: the source text while it is being said, then one
 * translation per offered language. Each sentence is translated once per language,
 * however many people are listening.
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

    await Promise.all(
      this.opts.targets().map(async (target) => {
        try {
          const bible = bibleTexts?.[target]
          if (bible) {
            this.opts.publish({ ...this.caption(target, bible.text, true, seq), verse: { ref: bible.ref, bible: bible.bible } })
            return
          }
          const translated = await this.opts.translator.translate({ text, source, target, context })
          this.opts.publish(this.caption(target, translated, true, seq))
        } catch (error) {
          this.opts.onError?.(error as Error, target)
        }
      }),
    )
  }

  private caption(lang: LangCode, text: string, final: boolean, seq = this.seq): Caption {
    return { seq, lang, text, final, ts: Date.now() }
  }
}

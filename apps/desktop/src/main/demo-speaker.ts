import type { LangCode } from '@pentecost/protocol'
import { DEMO_SERMON } from './demo-sermon.ts'
import type { BibleText, Pipeline } from './pipeline.ts'

/** Roughly 150 words a minute, a typical preaching pace. */
const WORD_MS = 400
const PAUSE_MS = 1800

/**
 * Stands in for the microphone and speech-to-text in v0.1: "speaks" the demo sermon
 * word by word, in a loop, into the pipeline.
 */
export class DemoSpeaker {
  private timer: NodeJS.Timeout | null = null
  private index = 0
  running = false

  constructor(private readonly pipeline: Pipeline) {}

  start(): void {
    if (this.running) return
    this.running = true
    this.speak()
  }

  stop(): void {
    this.running = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private speak(): void {
    const sentence = DEMO_SERMON[this.index % DEMO_SERMON.length]!
    this.index++
    const words = sentence.text.split(' ')
    let spoken = 0

    const next = () => {
      if (!this.running) return
      spoken++
      if (spoken < words.length) {
        this.pipeline.partial(words.slice(0, spoken).join(' '))
        this.timer = setTimeout(next, WORD_MS)
        return
      }
      void this.pipeline.final(sentence.text, bibleTexts(sentence))
      this.timer = setTimeout(() => this.running && this.speak(), PAUSE_MS)
    }
    next()
  }
}

function bibleTexts(sentence: (typeof DEMO_SERMON)[number]): Record<LangCode, BibleText> | undefined {
  const verse = sentence.verse
  if (!verse) return undefined
  const out: Record<LangCode, BibleText> = {}
  for (const [lang, text] of Object.entries(sentence.translations)) {
    out[lang] = { text, ref: verse.ref[lang] ?? '', bible: verse.bible[lang] ?? '' }
  }
  return out
}

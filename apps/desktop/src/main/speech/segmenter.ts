/**
 * Turns a streaming speech recognizer's growing transcript into sentences.
 *
 * The recognizer gives the text decoded since its last reset, plus how many decoder frames
 * have passed with no new token ("trailing blanks"). A streaming transducer only ever adds to
 * that text, so everything before `consumed` has already been handed out.
 *
 * A sentence is finished when:
 * - it ends in . ? ! and the speaker has started the next word, or
 * - the speaker pauses (enough blank frames), or
 * - it runs too long without punctuation (it is cut at a comma or word boundary, so
 *   listeners never wait long).
 */

export interface SegmenterOptions {
  /** Decoder frames per second of audio (Nemotron streaming: 12.5). */
  framesPerSecond: number
  /** Silence that ends a sentence. */
  pauseSeconds?: number
  /** Cut a sentence with no punctuation after this many words. */
  maxWords?: number
  /** Reset the recognizer after this much text, at the next pause, to keep it fast. */
  resetAfterChars?: number
}

export type SegmenterEvent =
  | { type: 'partial'; text: string }
  | { type: 'final'; text: string }

export interface SegmenterResult {
  events: SegmenterEvent[]
  /** true when the caller should reset the recognizer (text starts from empty again). */
  reset: boolean
}

const SENTENCE_END = /[.?!…。؟！？]["'”’)\]]*(?=\s)/g
const HAS_WORDS = /[\p{L}\p{N}]/u

export class SentenceSegmenter {
  private consumed = 0
  private lastPartial = ''
  private readonly pauseBlanks: number
  private readonly maxWords: number
  private readonly resetAfterChars: number

  constructor(opts: SegmenterOptions) {
    this.pauseBlanks = Math.round((opts.pauseSeconds ?? 0.8) * opts.framesPerSecond)
    this.maxWords = opts.maxWords ?? 32
    this.resetAfterChars = opts.resetAfterChars ?? 1500
  }

  /** Feed the recognizer's current text and trailing blank frames after each decode. */
  update(text: string, trailingBlanks: number): SegmenterResult {
    const events: SegmenterEvent[] = []
    if (text.length < this.consumed) this.consumed = 0 // recognizer was reset elsewhere

    // 1. Whole sentences the speaker has moved on from.
    let pending = text.slice(this.consumed)
    let lastEnd = -1
    for (const match of pending.matchAll(SENTENCE_END)) lastEnd = match.index + match[0].length
    if (lastEnd > 0) {
      this.emitFinals(pending.slice(0, lastEnd), events)
      this.consumed += lastEnd
      pending = text.slice(this.consumed)
    }

    // 2. A pause ends whatever is left.
    const paused = trailingBlanks >= this.pauseBlanks
    if (paused && pending.trim()) {
      this.emitFinals(pending, events)
      this.consumed = text.length
      pending = ''
    }

    // 3. Too long without punctuation: cut at a comma or the last settled word.
    const words = pending.trim().split(/\s+/).filter(Boolean)
    if (!paused && words.length > this.maxWords && trailingBlanks >= 1) {
      const cut = cutPoint(pending)
      if (cut > 0) {
        this.emitFinals(pending.slice(0, cut), events)
        this.consumed += cut
        pending = text.slice(this.consumed)
      }
    }

    // 4. What is being said right now.
    const partial = pending.trim()
    if (partial !== this.lastPartial) {
      this.lastPartial = partial
      events.push({ type: 'partial', text: partial })
    }

    // 5. Start fresh at a pause once the text is long, or when the decoder is stuck repeating itself.
    const looping = findRepeatedTail(text) >= 0
    const reset = (paused && !pending && text.length > this.resetAfterChars) || looping
    if (reset) {
      if (looping && partial) {
        const keep = text.slice(this.consumed, findRepeatedTail(text)).trim()
        if (keep) events.push({ type: 'final', text: keep })
      }
      this.consumed = 0
      this.lastPartial = ''
    }
    return { events, reset }
  }

  /** At the end of listening: everything left is a sentence. */
  flush(text: string): SegmenterEvent[] {
    const events: SegmenterEvent[] = []
    const pending = text.slice(Math.min(this.consumed, text.length))
    if (pending.trim()) this.emitFinals(pending, events)
    this.consumed = 0
    this.lastPartial = ''
    return events
  }

  private emitFinals(chunk: string, events: SegmenterEvent[]): void {
    // Several sentences can finish at once (e.g. after a short pause): send them one by one.
    const add = (sentence: string) => {
      // Punctuation that arrives after a pause already ended the sentence is not a sentence.
      if (HAS_WORDS.test(sentence)) events.push({ type: 'final', text: sentence })
    }
    let start = 0
    for (const match of chunk.matchAll(SENTENCE_END)) {
      const end = match.index + match[0].length
      add(chunk.slice(start, end).trim())
      start = end
    }
    add(chunk.slice(start).trim())
  }
}

/** Where to cut a long run of words: after the last comma-like mark, else before the last word. */
function cutPoint(pending: string): number {
  const comma = Math.max(pending.lastIndexOf(', '), pending.lastIndexOf('; '), pending.lastIndexOf(': '), pending.lastIndexOf('، '))
  if (comma > pending.length / 3) return comma + 1
  const lastSpace = pending.trimEnd().lastIndexOf(' ')
  return lastSpace > 0 ? lastSpace : -1
}

/**
 * A greedy streaming decoder can lock into repeating the same few words. Returns where the
 * repetition starts when the last phrase (1–8 words) repeats 3 or more times, else -1.
 */
export function findRepeatedTail(text: string): number {
  const words = text.trim().split(/\s+/)
  for (let size = 1; size <= 8; size++) {
    const repeats = size === 1 ? 4 : 3
    if (words.length < size * repeats) continue
    const tail = words.slice(-size).join(' ').toLowerCase()
    // Count the whole repeated run, so exactly one copy of the phrase is kept.
    let count = 1
    for (;;) {
      const from = words.length - size * (count + 1)
      if (from < 0 || words.slice(from, from + size).join(' ').toLowerCase() !== tail) break
      count++
    }
    if (count >= repeats) {
      const keepWords = words.length - size * (count - 1)
      return words.slice(0, keepWords).join(' ').length
    }
  }
  return -1
}

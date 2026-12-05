/**
 * Turns a streaming speech recognizer's growing transcript into sentences.
 *
 * The recognizer gives the text decoded since its last reset, plus how many decoder frames
 * have passed with no new token ("trailing blanks"). What has been handed out is tracked by
 * word count, not character position: with beam search (used for the church word list) the
 * recognizer revises words it already wrote, and a character position would then point into
 * the middle of them and re-send text.
 *
 * Streaming recognizers add little punctuation to live speech (on real sermon recordings
 * only ~15% of sentences ended in a full stop), so pauses do most of the work. A sentence is
 * finished when:
 * - it ends in . ? ! and the speaker has started the next word, or
 * - the speaker pauses, unless it is only a few words (those wait to join what follows), or
 * - it is getting long and the speaker takes a short breath between phrases, or
 * - it is far too long: then it is cut at a comma or word boundary, so listeners never wait long.
 */

export interface SegmenterOptions {
  /** Decoder frames per second of audio (Nemotron streaming: 12.5). */
  framesPerSecond: number
  /** Silence that ends a sentence. */
  pauseSeconds?: number
  /** A breath between phrases: enough to cut a sentence that is already long. */
  breathSeconds?: number
  /** From this many words, cut at the next breath. */
  softMaxWords?: number
  /** At this many words, cut at once. */
  hardMaxWords?: number
  /** Shorter fragments wait for more words, unless the pause is long. */
  minWords?: number
  /** A pause this long ends even a short fragment. */
  longPauseSeconds?: number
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
const LEADING_PUNCTUATION = /^[\s,.;:،؛!?…-]+/u

export class SentenceSegmenter {
  /** Characters of the current text already handed out; recomputed from `sentWords` each update. */
  private consumed = 0
  /** Words handed out since the recognizer's last reset. */
  private sentWords = 0
  private lastPartial = ''
  private readonly pauseBlanks: number
  private readonly breathBlanks: number
  private readonly longPauseBlanks: number
  private readonly softMaxWords: number
  private readonly hardMaxWords: number
  private readonly minWords: number
  private readonly resetAfterChars: number

  constructor(opts: SegmenterOptions) {
    const frames = (seconds: number) => Math.max(1, Math.round(seconds * opts.framesPerSecond))
    this.pauseBlanks = frames(opts.pauseSeconds ?? 0.6)
    this.breathBlanks = frames(opts.breathSeconds ?? 0.25)
    this.longPauseBlanks = frames(opts.longPauseSeconds ?? 1.5)
    this.softMaxWords = opts.softMaxWords ?? 14
    this.hardMaxWords = opts.hardMaxWords ?? 26
    this.minWords = opts.minWords ?? 4
    this.resetAfterChars = opts.resetAfterChars ?? 1500
  }

  /** Feed the recognizer's current text and trailing blank frames after each decode. */
  update(text: string, trailingBlanks: number): SegmenterResult {
    const events: SegmenterEvent[] = []
    this.consumed = offsetAfterWords(text, this.sentWords)

    // 1. Whole sentences the speaker has moved on from.
    let pending = text.slice(this.consumed)
    let lastEnd = -1
    for (const match of pending.matchAll(SENTENCE_END)) lastEnd = match.index + match[0].length
    if (lastEnd > 0) {
      this.emit(pending.slice(0, lastEnd), events)
      this.consumed += lastEnd
      pending = text.slice(this.consumed)
    }

    // 2. A pause ends whatever is left, unless it is a short fragment and the pause is short.
    const wordCount = (t: string) => t.trim().split(/\s+/).filter(Boolean).length
    const paused = trailingBlanks >= this.pauseBlanks
    const finished = /[.?!…。؟！？]["'”’)\]]*\s*$/.test(pending)
    const fragment = !finished && wordCount(pending) < this.minWords && trailingBlanks < this.longPauseBlanks
    if (paused && pending.trim() && !fragment) {
      this.emit(pending, events)
      this.consumed = text.length
      pending = ''
    }

    // 3. Getting long: cut at a breath between phrases (preferably after a comma).
    const words = wordCount(pending)
    if (!paused && words >= this.softMaxWords && trailingBlanks >= this.breathBlanks) {
      // Never take the last word: the recognizer writes words in pieces and may pause between
      // them ("sinn" … "ers"), so it can still grow.
      const comma = commaCut(pending)
      const cut = comma > 0 ? comma : lastWordCut(pending)
      if (cut > 0) {
        this.emit(pending.slice(0, cut), events)
        this.consumed += cut
        pending = text.slice(this.consumed)
      }
    }

    // 4. Far too long: cut now, at a comma or the last settled word.
    if (!paused && wordCount(pending) >= this.hardMaxWords && trailingBlanks >= 1) {
      const comma = commaCut(pending)
      const cut = comma > 0 ? comma : lastWordCut(pending)
      if (cut > 0) {
        this.emit(pending.slice(0, cut), events)
        this.consumed += cut
        pending = text.slice(this.consumed)
      }
    }

    // 5. What is being said right now.
    const partial = pending.trim()
    if (partial !== this.lastPartial) {
      this.lastPartial = partial
      events.push({ type: 'partial', text: partial })
    }

    // 6. Start fresh at a pause once the text is long, or when the decoder is stuck repeating itself.
    const looping = findRepeatedTail(text) >= 0
    const reset = (paused && !pending && text.length > this.resetAfterChars) || looping
    if (reset) {
      if (looping && partial) {
        const keep = text.slice(this.consumed, findRepeatedTail(text)).trim()
        if (keep) events.push({ type: 'final', text: keep })
      }
      this.consumed = 0
      this.sentWords = 0
      this.lastPartial = ''
    }
    return { events, reset }
  }

  /** At the end of listening: everything left is a sentence. */
  flush(text: string): SegmenterEvent[] {
    const events: SegmenterEvent[] = []
    const pending = text.slice(offsetAfterWords(text, this.sentWords))
    if (pending.trim()) this.emitFinals(pending, events)
    this.consumed = 0
    this.sentWords = 0
    this.lastPartial = ''
    return events
  }

  /** Hands out a chunk of the text and counts its words as sent. */
  private emit(chunk: string, events: SegmenterEvent[]): void {
    this.sentWords += countWords(chunk)
    this.emitFinals(chunk, events)
  }

  private emitFinals(chunk: string, events: SegmenterEvent[]): void {
    // Several sentences can finish at once (e.g. after a short pause): send them one by one.
    const add = (sentence: string) => {
      // Punctuation that arrives after a pause already ended the sentence is not a sentence,
      // and a sentence never starts with a stray comma.
      const clean = sentence.replace(LEADING_PUNCTUATION, '')
      if (HAS_WORDS.test(clean)) events.push({ type: 'final', text: clean })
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

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length
}

/** Character position just after the first `words` words (the whole text if it has fewer). */
function offsetAfterWords(text: string, words: number): number {
  if (words <= 0) return 0
  const re = /\S+/g
  let match: RegExpExecArray | null
  let n = 0
  while ((match = re.exec(text))) {
    if (++n === words) return match.index + match[0].length
  }
  return text.length
}

/** After the last comma-like mark, if it isn't too near the start; else -1. */
function commaCut(pending: string): number {
  const comma = Math.max(pending.lastIndexOf(', '), pending.lastIndexOf('; '), pending.lastIndexOf(': '), pending.lastIndexOf('، '))
  return comma > pending.length / 3 ? comma + 1 : -1
}

/** Before the last word, which may still be changing. */
function lastWordCut(pending: string): number {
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

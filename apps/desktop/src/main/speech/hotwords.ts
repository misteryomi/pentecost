import { readFileSync, writeFileSync } from 'node:fs'

/**
 * Words the speech recognizer is nudged towards ("hotwords"): the church's own names, the
 * books of the Bible and church words it would otherwise mishear (tested: "Grace" heard as
 * "Race", "Pastor Ade" as "Pastoraid").
 *
 * The recognizer takes them as its own word-pieces. Its tokenizer isn't published, but the
 * pieces it outputs match a greedy longest-match split over its vocabulary, so we use that.
 */

const BIBLE_BOOKS = [
  'Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy', 'Joshua', 'Judges', 'Ruth', 'Samuel', 'Kings', 'Chronicles',
  'Ezra', 'Nehemiah', 'Esther', 'Job', 'Psalms', 'Psalm', 'Proverbs', 'Ecclesiastes', 'Song of Solomon', 'Isaiah', 'Jeremiah',
  'Lamentations', 'Ezekiel', 'Daniel', 'Hosea', 'Joel', 'Amos', 'Obadiah', 'Jonah', 'Micah', 'Nahum', 'Habakkuk', 'Zephaniah',
  'Haggai', 'Zechariah', 'Malachi', 'Matthew', 'Mark', 'Luke', 'John', 'Acts', 'Romans', 'Corinthians', 'Galatians', 'Ephesians',
  'Philippians', 'Colossians', 'Thessalonians', 'Timothy', 'Titus', 'Philemon', 'Hebrews', 'James', 'Peter', 'Jude', 'Revelation',
]

const CHURCH_WORDS = [
  'Hallelujah', 'Hosanna', 'Selah', 'Emmanuel', 'Immanuel', 'Jehovah', 'Yahweh', 'Messiah', 'Pentecost', 'Gethsemane', 'Golgotha',
  'Calvary', 'Nazareth', 'Bethlehem', 'Galilee', 'Jerusalem', 'Pharisees', 'Sadducees', 'Gentiles', 'righteousness', 'sanctification',
  'justification', 'propitiation', 'redemption', 'salvation', 'grace', 'Holy Spirit', 'Holy Ghost', 'apostle', 'disciples', 'epistle',
  'covenant', 'tabernacle', 'baptism', 'communion', 'tithes', 'offering', 'testimony', 'anointing',
]

/** Boost for the built-in list: enough to fix near-misses without forcing words into place. */
const GENERAL_SCORE = 1.5
/** The church's own names need a stronger push: the model has rarely or never heard them. */
const NAME_SCORE = 3

export function loadVocabulary(tokensFile: string): Set<string> {
  return new Set(
    readFileSync(tokensFile, 'utf8')
      .split('\n')
      .map((line) => line.split(' ')[0]!)
      .filter(Boolean),
  )
}

/** A phrase as the model's word-pieces, or null when its vocabulary can't spell it. */
export function toPieces(phrase: string, vocab: Set<string>): string[] | null {
  const out: string[] = []
  for (const word of phrase.trim().split(/\s+/)) {
    let rest = '▁' + word
    while (rest) {
      let n = rest.length
      while (n > 0 && !vocab.has(rest.slice(0, n))) n--
      if (n === 0) return null
      out.push(rest.slice(0, n))
      rest = rest.slice(n)
    }
  }
  return out.length ? out : null
}

/**
 * Writes the recognizer's hotwords file: the church's own words (from "Keep these words as they
 * are") boosted strongly, then the built-in Bible and church words. Names with accents are added
 * with and without them ("Adé" and "Ade"), since speech has no accents to hear.
 */
export function writeHotwords(file: string, churchWords: string[], vocab: Set<string>): { written: number; skipped: string[] } {
  const lines: string[] = []
  const skipped: string[] = []
  const seen = new Set<string>()
  const add = (phrase: string, score: number) => {
    const clean = phrase.replace(/[^\p{L}\p{N}' -]+/gu, ' ').replace(/\s+/g, ' ').trim()
    if (!clean || seen.has(clean.toLowerCase())) return
    seen.add(clean.toLowerCase())
    const pieces = toPieces(clean, vocab)
    if (pieces) lines.push(`${pieces.join(' ')} :${score}`)
    else skipped.push(phrase)
  }
  for (const word of churchWords) {
    add(word, NAME_SCORE)
    add(word.normalize('NFKD').replace(/\p{M}/gu, ''), NAME_SCORE)
  }
  for (const word of [...BIBLE_BOOKS, ...CHURCH_WORDS]) add(word, GENERAL_SCORE)
  writeFileSync(file, lines.join('\n') + '\n')
  return { written: lines.length, skipped }
}

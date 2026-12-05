import type { LangCode } from '@pentecost/protocol'

/**
 * The writing system each language is written in. Small models sometimes produce text in the
 * wrong script altogether (tested: TranslateGemma 4B "translating" into Yoruba produced a mix
 * of Thai, Devanagari, Hebrew and Chinese characters). Such output must never reach listeners.
 */
const SCRIPTS: Record<LangCode, RegExp> = {
  ar: /\p{Script=Arabic}/u,
  fa: /\p{Script=Arabic}/u,
  uk: /\p{Script=Cyrillic}/u,
  zh: /\p{Script=Han}/u,
  pl: /\p{Script=Latin}/u,
  ro: /\p{Script=Latin}/u,
  pt: /\p{Script=Latin}/u,
  es: /\p{Script=Latin}/u,
  fr: /\p{Script=Latin}/u,
  yo: /\p{Script=Latin}/u,
  it: /\p{Script=Latin}/u,
  en: /\p{Script=Latin}/u,
}

/**
 * true when most letters are in the language's own script. Names, numbers and the odd
 * English word in Latin letters are allowed (up to a third) in non-Latin languages.
 */
export function looksLikeLanguage(text: string, lang: LangCode): boolean {
  const script = SCRIPTS[lang]
  if (!script) return true // unknown language: nothing to check against
  const letters = [...text].filter((ch) => /\p{L}/u.test(ch))
  if (letters.length === 0) return true
  const own = letters.filter((ch) => script.test(ch)).length
  const latin = letters.filter((ch) => /\p{Script=Latin}/u.test(ch)).length
  const allowed = script.source.includes('Latin') ? own : own + Math.min(latin, letters.length / 3)
  return allowed / letters.length >= 0.85
}

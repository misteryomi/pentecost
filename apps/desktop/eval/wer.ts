/**
 * Word error rate: (substitutions + deletions + insertions) / words in the reference.
 *
 * The recording usually covers only part of a text (the first minutes of a sermon), so the
 * transcript is aligned to the best-matching stretch of the reference: skipping reference
 * words before and after that stretch is free.
 */

export interface WerResult {
  wer: number
  refWords: number
  substitutions: number
  deletions: number
  insertions: number
  /** Most frequent mistakes, e.g. "gods → god's", "+the" (inserted), "-and" (missed). */
  topErrors: Array<{ error: string; count: number }>
}

const NUMBER_WORDS: Record<string, string> = {
  '0': 'zero', '1': 'one', '2': 'two', '3': 'three', '4': 'four', '5': 'five', '6': 'six', '7': 'seven', '8': 'eight', '9': 'nine',
  '10': 'ten', '11': 'eleven', '12': 'twelve', '13': 'thirteen', '14': 'fourteen', '15': 'fifteen', '16': 'sixteen',
  '17': 'seventeen', '18': 'eighteen', '19': 'nineteen', '20': 'twenty',
}

/** Lower case, no punctuation or accents, small numbers as words: spelling differences aren't errors. */
export function normalize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[’‘`]/g, "'")
    .replace(/(\d+):(\d+)/g, '$1 $2')
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .replace(/(^|\s)'+|'+(\s|$)/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !FILLERS.has(w))
    .map((w) => NUMBER_WORDS[w] ?? BRITISH[w.replace(/'s$/, '')]?.concat(w.endsWith("'s") ? "'s" : '') ?? w)
}

/** Hesitations: transcripts usually leave them out, and they don't change the meaning. */
const FILLERS = new Set(['um', 'uh', 'umm', 'uhm', 'er', 'erm', 'ah', 'eh', 'hmm', 'mm', 'mhm'])

/** British spellings as American ones, so either spelling counts as right. */
const BRITISH: Record<string, string> = Object.fromEntries(
  ['favour', 'honour', 'saviour', 'colour', 'labour', 'neighbour', 'behaviour', 'harbour', 'rumour', 'splendour', 'fervour', 'endeavour']
    .flatMap((w) => [w, `${w}s`, `${w}ed`, `${w}ing`].map((f) => [f, f.replace('our', 'or')])),
)

export function wordErrorRate(reference: string, hypothesis: string): WerResult {
  const ref = normalize(reference)
  const hyp = normalize(hypothesis)
  const n = ref.length
  const m = hyp.length

  // cost[i][j]: best cost of aligning hyp[0..j) to a stretch of ref ending at i, starting anywhere (free).
  const cost: Uint32Array[] = []
  const move: Uint8Array[] = [] // 0 start, 1 match/sub, 2 deletion (ref word missed), 3 insertion (extra hyp word)
  for (let i = 0; i <= n; i++) {
    cost.push(new Uint32Array(m + 1))
    move.push(new Uint8Array(m + 1))
  }
  for (let j = 1; j <= m; j++) {
    cost[0]![j] = j
    move[0]![j] = 3
  }
  for (let i = 1; i <= n; i++) {
    const row = cost[i]!
    const prev = cost[i - 1]!
    const mv = move[i]!
    row[0] = 0 // free start
    mv[0] = 0
    for (let j = 1; j <= m; j++) {
      const sub = prev[j - 1]! + (ref[i - 1] === hyp[j - 1] ? 0 : 1)
      const del = prev[j]! + 1
      const ins = row[j - 1]! + 1
      if (sub <= del && sub <= ins) {
        row[j] = sub
        mv[j] = 1
      } else if (del <= ins) {
        row[j] = del
        mv[j] = 2
      } else {
        row[j] = ins
        mv[j] = 3
      }
    }
  }
  // Free end: the best row in the last column.
  let end = 0
  for (let i = 1; i <= n; i++) if (cost[i]![m]! < cost[end]![m]!) end = i

  let i = end
  let j = m
  let substitutions = 0
  let deletions = 0
  let insertions = 0
  let start = end
  const errors = new Map<string, number>()
  const note = (e: string) => errors.set(e, (errors.get(e) ?? 0) + 1)
  while (j > 0 || (i > 0 && move[i]![j] !== 0)) {
    const mv = move[i]![j]
    if (mv === 1) {
      if (ref[i - 1] !== hyp[j - 1]) {
        substitutions++
        note(`${ref[i - 1]} → ${hyp[j - 1]}`)
      }
      i--
      j--
    } else if (mv === 2) {
      deletions++
      note(`-${ref[i - 1]}`)
      i--
    } else if (mv === 3) {
      insertions++
      note(`+${hyp[j - 1]}`)
      j--
    } else break
    start = i
  }
  const refWords = Math.max(1, end - start)
  return {
    wer: (substitutions + deletions + insertions) / refWords,
    refWords,
    substitutions,
    deletions,
    insertions,
    topErrors: [...errors].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([error, count]) => ({ error, count })),
  }
}

/**
 * Drops speech before the text starts (e.g. an audiobook's spoken introduction): finds where
 * the first words of the text best match the transcript, allowing for recognition errors.
 */
export function trimToStart(hypothesis: string, firstWords: string): string {
  const anchor = normalize(firstWords).slice(0, 8)
  const words = hypothesis.trim().split(/\s+/)
  const norm = words.map((w) => normalize(w).join(' '))
  let best = 0
  let bestScore = -1
  for (let i = 0; i < Math.min(words.length, 400); i++) {
    let score = 0
    for (let k = 0; k < anchor.length; k++) if (norm[i + k] === anchor[k]) score++
    if (score > bestScore) {
      bestScore = score
      best = i
    }
  }
  return bestScore >= Math.ceil(anchor.length / 2) ? words.slice(best).join(' ') : hypothesis
}

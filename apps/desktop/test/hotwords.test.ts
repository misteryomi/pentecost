import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { toPieces, writeHotwords } from '../src/main/speech/hotwords.ts'

// A tiny vocabulary in the model's style; the real one has 13,000 pieces in 40 languages.
const vocab = new Set(['▁', '▁Pa', 'sto', 'r', '▁A', 'de', '▁E', 'p', 'he', 'si', 'an', 's', '▁G', 'ra', 'ce', 'a', 'e', 'o', 'n', 'l', 'u', 'j', 'h', '▁H', '▁J', '▁M', '▁R', '▁S', '▁T', '▁C', '▁B', '▁N', '▁L', '▁P', '▁D', '▁O', '▁Z', '▁I', '▁g', '▁r', '▁t', '▁c', '▁b', '▁o', '▁a', '▁p', '▁s', '▁e', 'i', 't', 'c', 'm', 'v', 'g', 'b', 'd', 'k', 'y', 'w', 'z', 'x', 'q', 'f'])

describe('church word list', () => {
  it('splits words into pieces the way the model writes them', () => {
    // Matches what the real model output for "Pastor Ade" and "Ephesians".
    assert.deepEqual(toPieces('Pastor Ade', vocab), ['▁Pa', 'sto', 'r', '▁A', 'de'])
    assert.deepEqual(toPieces('Ephesians', vocab), ['▁E', 'p', 'he', 'si', 'an', 's'])
    assert.equal(toPieces('日本', vocab), null, 'not spellable with this vocabulary')
  })

  it('writes church names with a strong boost, with and without accents, then the built-in list', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'hot-')), 'hotwords.txt')
    const { written, skipped } = writeHotwords(file, ['Pastor Adé', 'Grace Chapel', '日本'], vocab)
    const lines = readFileSync(file, 'utf8').trim().split('\n')
    assert.equal(lines[0], '▁Pa sto r ▁A de :3', 'accent-free form of "Pastor Adé" (the accented one is not spellable here)')
    assert.ok(lines.some((l) => l.startsWith('▁G ra ce ▁C') && l.endsWith(':3')))
    assert.ok(lines.some((l) => l === '▁E p he si an s :1.5'), 'a Bible book from the built-in list')
    assert.ok(skipped.includes('日本') && skipped.includes('Pastor Adé'))
    assert.equal(lines.length, written)
  })
})

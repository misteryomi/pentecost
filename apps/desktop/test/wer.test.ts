import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { normalize, wordErrorRate } from '../eval/wer.ts'

describe('word error rate', () => {
  it('ignores case, punctuation and how numbers are written', () => {
    assert.deepEqual(normalize('By grace are ye saved, Eph. 2:8!'), ['by', 'grace', 'are', 'ye', 'saved', 'eph', 'two', 'eight'])
    assert.equal(wordErrorRate('God’s grace.', "god's GRACE").wer, 0)
    assert.equal(wordErrorRate('so we go', 'so um we uh go').wer, 0)
    assert.equal(wordErrorRate('His favour and our Saviour’s love', 'his favor and our savior’s love').wer, 0)
  })

  it('counts substitutions, deletions and insertions', () => {
    const r = wordErrorRate('the free grace of god', 'the three grace of the god')
    assert.equal(r.substitutions, 1)
    assert.equal(r.insertions, 1)
    assert.equal(r.deletions, 0)
    assert.equal(r.wer, 2 / 5)
    assert.deepEqual(r.topErrors.map((e) => e.error).sort(), ['+the', 'free → three'])
  })

  it('aligns to the part of the text the recording covers', () => {
    const book = 'chapter one is long. by grace are ye saved through faith. and many more words follow here'
    const r = wordErrorRate(book, 'by grace are you saved through faith')
    assert.equal(r.refWords, 7)
    assert.equal(r.substitutions, 1)
    assert.equal(r.wer, 1 / 7)
  })
})

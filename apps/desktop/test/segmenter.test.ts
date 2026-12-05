import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { SentenceSegmenter, findRepeatedTail, type SegmenterEvent } from '../src/main/speech/segmenter.ts'

const finals = (events: SegmenterEvent[]) => events.filter((e) => e.type === 'final').map((e) => e.text)
const partial = (events: SegmenterEvent[]) => events.filter((e) => e.type === 'partial').at(-1)?.text

/** Feeds growing text word by word, as the recognizer would. */
function speak(seg: SentenceSegmenter, text: string, blanksAfter = 0) {
  const words = text.split(' ')
  const all: SegmenterEvent[] = []
  for (let i = 1; i <= words.length; i++) all.push(...seg.update(words.slice(0, i).join(' '), 0).events)
  if (blanksAfter) all.push(...seg.update(text, blanksAfter).events)
  return all
}

describe('sentence segmenter', () => {
  it('shows the sentence as it grows, then finishes it once the next one starts', () => {
    const seg = new SentenceSegmenter({ framesPerSecond: 12.5 })
    let events = speak(seg, 'Grace finds us where we are.')
    assert.deepEqual(finals(events), [])
    assert.equal(partial(events), 'Grace finds us where we are.')

    events = seg.update('Grace finds us where we are. And', 0).events
    assert.deepEqual(finals(events), ['Grace finds us where we are.'])
    assert.equal(partial(events), 'And')
  })

  it('finishes a sentence when the speaker pauses, punctuation or not', () => {
    const seg = new SentenceSegmenter({ framesPerSecond: 12.5, pauseSeconds: 0.8 })
    speak(seg, 'and now let us pray')
    assert.deepEqual(finals(seg.update('and now let us pray', 5).events), [], 'short gap is not a pause')
    const events = seg.update('and now let us pray', 10).events
    assert.deepEqual(finals(events), ['and now let us pray'])
    assert.equal(partial(events), '')
  })

  it('splits several sentences that finish together', () => {
    const seg = new SentenceSegmenter({ framesPerSecond: 12.5 })
    const events = seg.update('Amen. Thank you. Please sit down', 20).events
    assert.deepEqual(finals(events), ['Amen.', 'Thank you.', 'Please sit down'])
  })

  it('cuts a long sentence without punctuation at a comma', () => {
    const seg = new SentenceSegmenter({ framesPerSecond: 12.5, softMaxWords: 100, hardMaxWords: 10 })
    const text = 'and when we come to him with everything we carry, he does not turn us away but he'
    const events = seg.update(text, 1).events
    assert.deepEqual(finals(events), ['and when we come to him with everything we carry,'])
    assert.equal(partial(events), 'he does not turn us away but he')
  })

  it('recovers from a decoder stuck repeating itself', () => {
    const seg = new SentenceSegmenter({ framesPerSecond: 12.5 })
    const result = seg.update('we praise you we praise you we praise you we praise you', 0)
    assert.equal(result.reset, true)
    assert.deepEqual(finals(result.events), ['we praise you'])
    assert.equal(findRepeatedTail('a normal sentence with no loop'), -1)
  })

  it('handles Arabic and other question marks, and flushes what is left at the end', () => {
    const seg = new SentenceSegmenter({ framesPerSecond: 12.5 })
    assert.deepEqual(finals(seg.update('هل تؤمن؟ نعم', 0).events), ['هل تؤمن؟'])
    assert.deepEqual(finals(seg.flush('هل تؤمن؟ نعم')), ['نعم'])
  })

  it('holds a short fragment until more words come, unless the pause is long', () => {
    const seg = new SentenceSegmenter({ framesPerSecond: 12.5 })
    assert.deepEqual(finals(seg.update('by grace', 10).events), [], 'two words and a normal pause: wait')
    assert.deepEqual(finals(seg.update('by grace then are ye saved', 10).events), ['by grace then are ye saved'])
    assert.deepEqual(finals(seg.update('by grace then are ye saved Amen', 20).events), ['Amen'], 'a long pause ends even one word')
  })

  it('cuts a long sentence at the next breath between phrases', () => {
    const seg = new SentenceSegmenter({ framesPerSecond: 12.5, softMaxWords: 8 })
    const text = 'it was free grace that formed man of the dust and breathed'
    assert.deepEqual(finals(seg.update(text, 1).events), [], 'still talking')
    const events = seg.update(text, 3).events
    assert.deepEqual(finals(events), ['it was free grace that formed man of the dust and'], 'a breath')
    assert.equal(partial(events), 'breathed', 'the last word may still be growing, so it waits')
    // "sinn" + pause + "ers" stays one word.
    const seg2 = new SentenceSegmenter({ framesPerSecond: 12.5, softMaxWords: 8 })
    seg2.update('while we were yet sinners and he was not ashamed of sinn', 3)
    assert.equal(partial(seg2.update('while we were yet sinners and he was not ashamed of sinners Christ', 0).events), 'sinners Christ')
  })

  it('never starts a sentence with stray punctuation', () => {
    const seg = new SentenceSegmenter({ framesPerSecond: 12.5 })
    assert.deepEqual(finals(seg.update(', were they ever so many or holy?', 12).events), ['were they ever so many or holy?'])
  })

  it('ignores punctuation that arrives after a pause already ended the sentence', () => {
    const seg = new SentenceSegmenter({ framesPerSecond: 12.5 })
    assert.deepEqual(finals(seg.update('he gave his Son', 12).events), ['he gave his Son'])
    assert.deepEqual(finals(seg.update('he gave his Son .', 12).events), [])
    assert.deepEqual(finals(seg.update('he gave his Son . Grace waits.', 12).events), ['Grace waits.'])
  })

  it('does not re-send text when the recognizer revises words it already wrote', () => {
    const seg = new SentenceSegmenter({ framesPerSecond: 12.5 })
    assert.deepEqual(finals(seg.update('around the John and I saw', 10).events), ['around the John and I saw'])
    // Beam search changes an earlier word ("John" → "gym") and carries on.
    const events = seg.update('around the gym and I saw a lady and she', 0).events
    assert.deepEqual(finals(events), [])
    assert.equal(partial(events), 'a lady and she')
  })

  it('asks for a reset at a pause once the text is long', () => {
    const seg = new SentenceSegmenter({ framesPerSecond: 12.5, resetAfterChars: 20 })
    const result = seg.update('This is a longer sentence than twenty characters', 12)
    assert.equal(result.reset, true)
    assert.deepEqual(finals(result.events), ['This is a longer sentence than twenty characters'])
    // After the reset the recognizer starts from empty text again.
    assert.deepEqual(finals(seg.update('Next.', 12).events), ['Next.'])
  })
})

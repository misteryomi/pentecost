import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Caption } from '@pentecost/protocol'
import { Pipeline, RECENT_SENTENCES, followedLanguages } from '../src/main/pipeline.ts'
import { outputSchema, parseTranslations, userMessage } from '../src/main/translation/prompt.ts'
import { looksLikeLanguage } from '../src/main/translation/script-check.ts'
import type { TranslationRequest, Translations, Translator } from '../src/main/translation/types.ts'

describe('prompt', () => {
  it('asks for one string per target language', () => {
    const schema = outputSchema(['ar', 'pl'])
    assert.deepEqual(schema.required, ['ar', 'pl'])
    assert.deepEqual(Object.keys(schema.properties as object), ['ar', 'pl'])
    assert.equal(schema.additionalProperties, false)
  })

  it('puts the sentence, context and kept words in tags', () => {
    const msg = userMessage({ text: 'Grace finds us.', source: 'en', targets: ['ar'], context: ['Good morning.'], keep: ['Pastor Adé'] })
    assert.match(msg, /<sentence>Grace finds us\.<\/sentence>/)
    assert.match(msg, /<context>\nGood morning\.\n<\/context>/)
    assert.match(msg, /<keep>Pastor Adé<\/keep>/)
    assert.match(msg, /<targets>ar \(العربية\)<\/targets>/)
  })

  it('reads JSON, also when wrapped in a code fence, and ignores unrequested languages', () => {
    assert.deepEqual(parseTranslations('{"ar":" نعمة ","pl":"Łaska","de":"x"}', ['ar', 'pl']), { ar: 'نعمة', pl: 'Łaska' })
    assert.deepEqual(parseTranslations('```json\n{"pl":"Łaska"}\n```', ['pl']), { pl: 'Łaska' })
    assert.throws(() => parseTranslations('sorry, no', ['pl']))
  })
})

class FakeTranslator implements Translator {
  readonly id = 'fake'
  readonly targets = 'any' as const
  calls: TranslationRequest[] = []
  constructor(private readonly answer: (req: TranslationRequest) => Translations | Promise<Translations>) {}
  async translate(req: TranslationRequest): Promise<Translations> {
    this.calls.push(req)
    return this.answer(req)
  }
}

function setup(translator: Translator, targets = ['ar', 'pl']) {
  const published: Caption[] = []
  const results: Array<Error | null> = []
  const pipeline = new Pipeline({
    translator: () => translator,
    source: () => 'en',
    targets: () => targets,
    keep: () => ['Pastor Adé'],
    publish: (c) => published.push(c),
    onTranslationResult: (e) => results.push(e),
  })
  return { pipeline, published, results }
}

describe('pipeline', () => {
  it('translates each sentence once for all languages and passes context', async () => {
    const t = new FakeTranslator((req) => Object.fromEntries(req.targets.map((l) => [l, l === 'ar' ? `ترجمة ${req.text.length}` : `${l}:${req.text}`])))
    const { pipeline, published, results } = setup(t)
    pipeline.partial('First')
    await pipeline.final('First sentence.')
    await pipeline.final('Second sentence.')

    assert.equal(t.calls.length, 2)
    assert.deepEqual(t.calls[0]!.targets, ['ar', 'pl'])
    assert.deepEqual(t.calls[1]!.context, ['First sentence.'])
    assert.deepEqual(t.calls[1]!.keep, ['Pastor Adé'])
    assert.deepEqual(
      published.map((c) => `${c.seq}:${c.lang}:${c.final}`),
      ['1:en:false', '1:en:true', '1:ar:true', '1:pl:true', '2:en:true', '2:ar:true', '2:pl:true'],
    )
    assert.deepEqual(results, [null, null])
  })

  it('uses Bible text where given and only translates the rest', async () => {
    const t = new FakeTranslator(() => ({ pl: 'tłumaczenie' }))
    const { pipeline, published } = setup(t)
    await pipeline.final('For God so loved the world…', { ar: { text: 'لأنه هكذا', ref: 'يوحنا 3:16', bible: 'Van Dyck' } })
    assert.deepEqual(t.calls[0]!.targets, ['pl'])
    const ar = published.find((c) => c.lang === 'ar')!
    assert.deepEqual(ar.verse, { ref: 'يوحنا 3:16', bible: 'Van Dyck' })
  })

  it('shows nothing for filler and reports languages that came back missing', async () => {
    const t = new FakeTranslator(() => ({ ar: '' }))
    const { pipeline, published, results } = setup(t)
    await pipeline.final('Um.')
    assert.deepEqual(published.map((c) => c.lang), ['en'])
    assert.match(results[0]!.message, /Polski/)
  })

  it('reports translator failures without throwing', async () => {
    const t = new FakeTranslator(() => {
      throw new Error('rate limited')
    })
    const { pipeline, results } = setup(t)
    await pipeline.final('Hello.')
    assert.equal(results[0]!.message, 'rate limited')
  })

  it('never asks to translate into the language being preached', async () => {
    const t = new FakeTranslator((req) => Object.fromEntries(req.targets.map((l) => [l, 'x'])))
    const { pipeline } = setup(t, ['en', 'pl'])
    await pipeline.final('Hello.')
    assert.deepEqual(t.calls[0]!.targets, ['pl'])
  })
})

describe('wrong-script check', () => {
  it('accepts real translations, including names in Latin letters inside Arabic', () => {
    assert.equal(looksLikeLanguage('نعمة الله تجدنا حيث نحن.', 'ar'), true)
    assert.equal(looksLikeLanguage('قال Pastor Adé إن نعمة الله تجدنا', 'ar'), true)
    assert.equal(looksLikeLanguage('Ọlọ́run fẹ́ràn wa.', 'yo'), true)
    assert.equal(looksLikeLanguage('Łaska Boża znajduje nas.', 'pl'), true)
  })

  it('rejects gibberish in the wrong script (real TranslateGemma 4B output for Yoruba)', () => {
    assert.equal(looksLikeLanguage('恩ของพระเจ้า भेट्टා לנו जहाँ हामी छ, र यसले कहँकत पनि हामीलाई नछोৱे।', 'yo'), false)
    assert.equal(looksLikeLanguage('God’s grace finds us where we are.', 'ar'), false)
  })

  it('holds back wrong-script translations and tells the operator', async () => {
    const t = new FakeTranslator(() => ({ ar: 'نعمة الله', yo: 'कृपया, मला योहन' }))
    const { pipeline, published, results } = setup(t, ['ar', 'yo'])
    await pipeline.final('Grace.')
    assert.deepEqual(published.map((c) => c.lang), ['en', 'ar'])
    assert.match(results[0]!.message, /can't translate into Yorùbá/)
  })
})

describe('translating on demand', () => {
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

  /** A pipeline whose translator answers only when told to. */
  function manual(listeners: Record<string, number>, concurrency = 1) {
    const waiting: Array<() => void> = []
    const t = new FakeTranslator((req) => new Promise((resolve) => waiting.push(() => resolve(Object.fromEntries(req.targets.map((l) => [l, `${l}:${req.text}`]))))))
    const published: Caption[] = []
    const pipeline = new Pipeline({
      translator: () => t,
      source: () => 'en',
      targets: () => ['pl', 'es', 'fr'],
      wanted: (offered) => followedLanguages(offered, listeners),
      concurrency: () => concurrency,
      keep: () => [],
      publish: (c) => published.push(c),
    })
    const finishAll = async () => {
      while (waiting.length) {
        waiting.shift()!()
        await tick()
      }
    }
    return { t, pipeline, published, listeners, finishAll }
  }

  it('picks the followed languages, or the first one when nobody is following', () => {
    assert.deepEqual(followedLanguages(['pl', 'es', 'fr'], { es: 2, fr: 0 }), ['es'])
    assert.deepEqual(followedLanguages(['pl', 'es'], { de: 1 }), ['pl'])
    assert.deepEqual(followedLanguages([], {}), [])
  })

  it('skips the oldest waiting sentences when translation falls behind', async () => {
    const { t, pipeline, published, finishAll } = manual({ es: 1 })
    const total = RECENT_SENTENCES + 4
    for (let i = 1; i <= total; i++) void pipeline.final(`S${i}`)
    await finishAll()
    // The first was already being translated; after that, only the newest.
    const newest = Array.from({ length: RECENT_SENTENCES }, (_, i) => `S${total - RECENT_SENTENCES + 1 + i}`)
    assert.deepEqual(t.calls.map((c) => c.text), ['S1', ...newest])
    assert.equal(published.filter((c) => c.lang === 'en').length, total, 'everything said is still shown')
  })

  it('catches up a newly followed language without repeating the others', async () => {
    const { t, pipeline, published, listeners, finishAll } = manual({ es: 1 })
    void pipeline.final('One.')
    void pipeline.final('Two.')
    await finishAll()
    listeners.fr = 1
    void pipeline.translateWaiting()
    void pipeline.translateWaiting()
    await finishAll()
    assert.deepEqual(t.calls.map((c) => `${c.text}${c.targets}`), ['One.es', 'Two.es', 'One.fr', 'Two.fr'])
    assert.deepEqual(published.filter((c) => c.lang === 'fr').map((c) => c.seq), [1, 2])
  })

  it('puts new sentences ahead of catching up', async () => {
    const { t, pipeline, listeners, finishAll } = manual({ es: 1 })
    void pipeline.final('One.')
    void pipeline.final('Two.')
    await finishAll()
    listeners.fr = 1
    void pipeline.translateWaiting()
    void pipeline.final('Three.')
    await finishAll()
    assert.deepEqual(t.calls.slice(2).map((c) => `${c.text}${c.targets}`), ['One.fr', 'Three.es,fr', 'Two.fr'])
  })

  it('translates no more sentences at once than allowed', async () => {
    const { t, pipeline, finishAll } = manual({ es: 1 }, 2)
    for (const s of ['A', 'B', 'C']) void pipeline.final(s)
    assert.equal(t.calls.length, 2)
    await finishAll()
    assert.equal(t.calls.length, 3)
  })
})

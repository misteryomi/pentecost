import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Caption } from '@pentecost/protocol'
import { Pipeline } from '../src/main/pipeline.ts'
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

import type { LangCode } from '@pentecost/protocol'

export interface TranslationRequest {
  /** The sentence that was just spoken. */
  text: string
  source: LangCode
  /** Every language to translate into, in one go. */
  targets: LangCode[]
  /** The previous few source sentences, for pronouns, tone and flow. Not translated. */
  context: string[]
  /** Names and church words to keep exactly as they are. */
  keep: string[]
}

/** Translation per target language. A missing language means it failed for that language. */
export type Translations = Record<LangCode, string>

export interface Translator {
  readonly id: string
  /** Languages this translator can produce, or 'any'. */
  readonly targets: LangCode[] | 'any'
  translate(req: TranslationRequest): Promise<Translations>
}

export class TranslationError extends Error {
  constructor(
    message: string,
    /** true when retrying will not help (bad key, refusal, unknown model). */
    readonly permanent = false,
  ) {
    super(message)
  }
}

/**
 * Looks translations up in a fixed table. Used for the demo sermon so the whole
 * pipeline can be shown without an AI key.
 */
export class FixtureTranslator implements Translator {
  readonly id = 'demo'
  readonly targets: LangCode[]

  constructor(private readonly table: Map<string, Record<LangCode, string>>) {
    const langs = new Set<LangCode>()
    for (const row of table.values()) for (const lang of Object.keys(row)) langs.add(lang)
    this.targets = [...langs]
  }

  async translate({ text, targets }: TranslationRequest): Promise<Translations> {
    const row = this.table.get(text)
    if (!row) throw new TranslationError('The demo translator only knows the demo sermon. Connect an AI provider for live speech.', true)
    const out: Translations = {}
    for (const lang of targets) if (row[lang] !== undefined) out[lang] = row[lang]
    return out
  }
}

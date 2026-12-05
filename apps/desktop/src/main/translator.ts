import type { LangCode } from '@pentecost/protocol'

export interface TranslationRequest {
  text: string
  source: LangCode
  target: LangCode
  /** The previous few source sentences, for pronouns and tone. */
  context: string[]
}

export interface Translator {
  /** Languages this translator can produce. */
  readonly targets: LangCode[]
  translate(req: TranslationRequest): Promise<string>
}

/**
 * Looks translations up in a fixed table. Used for the demo sermon in v0.1, so
 * the whole pipeline can be shown without an AI key. Replaced by real providers in v0.2.
 */
export class FixtureTranslator implements Translator {
  readonly targets: LangCode[]

  constructor(private readonly table: Map<string, Record<LangCode, string>>) {
    const langs = new Set<LangCode>()
    for (const row of table.values()) for (const lang of Object.keys(row)) langs.add(lang)
    this.targets = [...langs]
  }

  async translate({ text, target }: TranslationRequest): Promise<string> {
    const found = this.table.get(text)?.[target]
    if (found === undefined) throw new Error(`no fixture translation into ${target} for: ${text}`)
    return found
  }
}

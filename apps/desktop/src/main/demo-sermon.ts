import type { LangCode } from '@pentecost/protocol'

/**
 * A short sample sermon with prepared translations, so the pipeline can be demonstrated
 * without a microphone or an AI key. Translations were written for the demo and need
 * checking by native speakers. Bible verses come from public-domain translations.
 */
export interface DemoSentence {
  text: string
  translations: Record<LangCode, string>
  /** Set when the sentence is a Bible verse: each language gets its own Bible's text. */
  verse?: { ref: Record<LangCode, string>; bible: Record<LangCode, string> }
}

export const DEMO_SERMON: DemoSentence[] = [
  {
    text: 'Some of you walked in this morning carrying something heavy.',
    translations: {
      ar: 'بعضكم دخل هذا الصباح وهو يحمل شيئًا ثقيلًا.',
      pl: 'Niektórzy z was przyszli tu dziś rano, niosąc coś ciężkiego.',
      ro: 'Unii dintre voi ați intrat în această dimineață purtând ceva greu.',
      pt: 'Alguns de vocês entraram aqui esta manhã carregando algo pesado.',
      es: 'Algunos de ustedes entraron esta mañana cargando algo pesado.',
    },
  },
  {
    text: 'Turn with me to John chapter three, verse sixteen.',
    translations: {
      ar: 'افتحوا معي إنجيل يوحنا، الأصحاح الثالث، العدد السادس عشر.',
      pl: 'Otwórzcie ze mną Ewangelię Jana, rozdział trzeci, werset szesnasty.',
      ro: 'Deschideți împreună cu mine la Ioan, capitolul trei, versetul șaisprezece.',
      pt: 'Abram comigo em João, capítulo três, versículo dezesseis.',
      es: 'Abran conmigo en Juan capítulo tres, versículo dieciséis.',
    },
  },
  {
    text: 'For God so loved the world that He gave His one and only Son, that everyone who believes in Him shall not perish but have eternal life.',
    translations: {
      ar: 'لأَنَّهُ هكَذَا أَحَبَّ اللهُ الْعَالَمَ حَتَّى بَذَلَ ابْنَهُ الْوَحِيدَ، لِكَيْ لاَ يَهْلِكَ كُلُّ مَنْ يُؤْمِنُ بِهِ، بَلْ تَكُونُ لَهُ الْحَيَاةُ الأَبَدِيَّةُ.',
      pl: 'Albowiem tak Bóg umiłował świat, że Syna swego jednorodzonego dał, aby każdy, kto weń wierzy, nie zginął, ale miał żywot wieczny.',
      ro: 'Fiindcă atât de mult a iubit Dumnezeu lumea, că a dat pe singurul Lui Fiu, pentru ca oricine crede în El să nu piară, ci să aibă viaţa veşnică.',
      pt: 'Porque Deus amou o mundo de tal maneira que deu o seu Filho unigênito, para que todo aquele que nele crê não pereça, mas tenha a vida eterna.',
      es: 'Porque de tal manera amó Dios al mundo, que haya dado á su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.',
    },
    verse: {
      ref: { ar: 'يوحنا 3:16', pl: 'Jana 3:16', ro: 'Ioan 3:16', pt: 'João 3:16', es: 'Juan 3:16' },
      bible: {
        ar: 'Van Dyck',
        pl: 'Biblia Gdańska',
        ro: 'Cornilescu',
        pt: 'Almeida',
        es: 'Reina-Valera 1909',
      },
    },
  },
  {
    text: 'Grace doesn’t wait for us to clean ourselves up.',
    translations: {
      ar: 'النعمة لا تنتظر حتى نُصلح أنفسنا.',
      pl: 'Łaska nie czeka, aż sami się naprawimy.',
      ro: 'Harul nu așteaptă să ne îndreptăm singuri.',
      pt: 'A graça não espera que nos arrumemos.',
      es: 'La gracia no espera a que nos arreglemos.',
    },
  },
  {
    text: 'God’s grace finds us where we are.',
    translations: {
      ar: 'نعمة الله تجدنا حيث نحن.',
      pl: 'Łaska Boża znajduje nas tam, gdzie jesteśmy.',
      ro: 'Harul lui Dumnezeu ne găsește acolo unde suntem.',
      pt: 'A graça de Deus nos encontra onde estamos.',
      es: 'La gracia de Dios nos encuentra donde estamos.',
    },
  },
  {
    text: 'And it never leaves us where it found us.',
    translations: {
      ar: 'ولا تتركنا أبدًا حيث وجدتنا.',
      pl: 'I nigdy nie zostawia nas tam, gdzie nas znalazła.',
      ro: 'Și nu ne lasă niciodată acolo unde ne-a găsit.',
      pt: 'E nunca nos deixa onde nos encontrou.',
      es: 'Y nunca nos deja donde nos encontró.',
    },
  },
]

export const DEMO_LANGUAGES: LangCode[] = ['ar', 'pl', 'ro', 'pt', 'es']

export function demoTranslationTable(): Map<string, Record<LangCode, string>> {
  return new Map(DEMO_SERMON.map((s) => [s.text, s.translations]))
}

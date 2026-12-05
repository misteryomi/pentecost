/**
 * How accurately does speech recognition hear a sermon?
 *
 *   npm run eval:speech -w @pentecost/desktop -- --audio sermon.wav --reference sermon.txt \
 *     [--from "first words of the sermon"] [--language en] [--conditions clean,hall,noise,quiet,cheap-mic,hall+noise]
 *
 * Runs the recording through the same speech engine and sentence splitting as the app,
 * under simulated church conditions (made with ffmpeg), and reports word error rate (WER)
 * against the true text, with the most common mistakes. Needs ffmpeg, and the speech model
 * downloaded by the app (or --model <folder>).
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { loadVocabulary, writeHotwords } from '../src/main/speech/hotwords.ts'
import { SpeechModel } from '../src/main/speech/model.ts'
import { StreamingRecognizer, int16ToFloat32 } from '../src/main/speech/recognizer.ts'
import { trimToStart, wordErrorRate } from './wer.ts'

/** ffmpeg audio filters that imitate what a church does to sound. */
export const CONDITIONS: Record<string, { about: string; filter: string | null; noise?: number }> = {
  clean: { about: 'the recording as it is', filter: null },
  hall: { about: 'echo of a large hall', filter: 'aecho=0.8:0.7:40|90|160|260:0.45|0.35|0.25|0.15' },
  noise: { about: 'background noise (fans, children, traffic)', filter: null, noise: 0.04 },
  quiet: { about: 'sound desk feed turned well down (-24 dB)', filter: 'volume=-24dB' },
  'cheap-mic': { about: 'phone-quality microphone (300-3400 Hz)', filter: 'highpass=f=300,lowpass=f=3400' },
  'hall+noise': { about: 'echo and noise together', filter: 'aecho=0.8:0.7:40|90|160|260:0.45|0.35|0.25|0.15', noise: 0.04 },
}

const { values } = parseArgs({
  options: {
    audio: { type: 'string' },
    reference: { type: 'string' },
    from: { type: 'string' },
    language: { type: 'string', default: 'en' },
    conditions: { type: 'string', default: 'clean' },
    seconds: { type: 'string' },
    model: { type: 'string', default: join(homedir(), 'Library', 'Application Support', 'Pentecost', 'models', 'nemotron-3.5-streaming') },
    show: { type: 'boolean', default: false },
    /** Church word list: "default" (Bible books and church words) or extra comma-separated names. */
    hotwords: { type: 'string' },
    /** Beam search without a word list, to measure the decoding on its own. */
    beam: { type: 'boolean', default: false },
  },
})
if (!values.audio || !values.reference) {
  console.error('Usage: --audio <file> --reference <text file> [--from "phrase"] [--language en] [--conditions clean,hall,...] [--seconds 300] [--show]')
  process.exit(2)
}

const model = new SpeechModel(values.model!)
if (!model.isReady()) {
  console.error(`Speech model not found in ${values.model}. Download it from the app first (Sound in).`)
  process.exit(2)
}
const sherpa = createRequire(import.meta.url)('sherpa-onnx-node')

let reference = readFileSync(values.reference, 'utf8')
if (values.from) {
  const at = reference.toLowerCase().indexOf(values.from.toLowerCase())
  if (at < 0) throw new Error(`--from phrase not found in the reference`)
  reference = reference.slice(at)
}
// The recording covers the start of the text; a generous window keeps the alignment fast.
reference = reference.split(/\s+/).slice(0, 4000).join(' ')

const work = mkdtempSync(join(tmpdir(), 'pentecost-eval-'))
let hotwordsFile: string | undefined
if (values.hotwords !== undefined) {
  hotwordsFile = join(work, 'hotwords.txt')
  const names = values.hotwords === 'default' ? [] : values.hotwords.split(',').map((w) => w.trim()).filter(Boolean)
  const { written, skipped } = writeHotwords(hotwordsFile, names, loadVocabulary(model.paths().tokens))
  console.log(`word list: ${written} phrases${skipped.length ? `, skipped ${skipped.join(', ')}` : ''}`)
}
if (values.beam && !hotwordsFile) {
  hotwordsFile = join(work, 'empty-hotwords.txt')
  writeFileSync(hotwordsFile, '')
}
try {
  for (const name of values.conditions!.split(',')) {
    const condition = CONDITIONS[name]
    if (!condition) throw new Error(`Unknown condition ${name}. Known: ${Object.keys(CONDITIONS).join(', ')}`)
    const samples = decode(values.audio, condition, work, values.seconds)
    const sentences: string[] = []
    const t0 = performance.now()
    const recognizer = new StreamingRecognizer(sherpa, model.paths(), values.language || undefined, 4, (e) => {
      if (e.type === 'final') sentences.push(e.text)
    }, {}, hotwordsFile)
    for (let pos = 0; pos < samples.length; pos += 1600) recognizer.push(samples.subarray(pos, pos + 1600))
    recognizer.finish()
    const seconds = samples.length / 16000
    const speed = seconds / ((performance.now() - t0) / 1000)

    const hypothesis = values.from ? trimToStart(sentences.join(' '), values.from) : sentences.join(' ')
    const r = wordErrorRate(reference, hypothesis)
    console.log(
      `${name.padEnd(11)} WER ${(r.wer * 100).toFixed(1).padStart(5)}%  (${r.substitutions} wrong, ${r.deletions} missed, ${r.insertions} extra, of ${r.refWords} words)  ${speed.toFixed(0)}x real time  · ${condition.about}`,
    )
    console.log(`            most common: ${r.topErrors.slice(0, 8).map((e) => `${e.error} ×${e.count}`).join(', ')}`)
    if (values.show) for (const s of sentences) console.log(`              ${s}`)
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}

/** Any audio file → 16 kHz mono float samples, with the condition's filters applied. */
function decode(file: string, condition: (typeof CONDITIONS)[string], dir: string, seconds?: string): Float32Array {
  const out = join(dir, 'audio.pcm')
  const args = ['-loglevel', 'error', '-y', '-i', file]
  if (condition.noise) {
    const chain = condition.filter ? `[0:a]${condition.filter}[s];[s]` : '[0:a]'
    args.push('-f', 'lavfi', '-i', `anoisesrc=color=pink:amplitude=${condition.noise}:sample_rate=16000`)
    args.push('-filter_complex', `${chain}[1:a]amix=inputs=2:duration=first:normalize=0`)
  } else if (condition.filter) {
    args.push('-af', condition.filter)
  }
  if (seconds) args.push('-t', seconds)
  args.push('-ac', '1', '-ar', '16000', '-f', 's16le', out)
  execFileSync('ffmpeg', args)
  return int16ToFloat32(new Uint8Array(readFileSync(out)))
}

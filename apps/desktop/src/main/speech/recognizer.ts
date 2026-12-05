import { SentenceSegmenter, type SegmenterEvent, type SegmenterOptions } from './segmenter.ts'

export const SAMPLE_RATE = 16000
/** Nemotron streaming emits one decoder step per 80 ms. */
const FRAMES_PER_SECOND = 12.5
/** Silence fed at the end so the last words are decoded. */
const FLUSH_SAMPLES = Math.ceil(1.3 * SAMPLE_RATE)

export interface ModelPaths {
  encoder: string
  decoder: string
  joiner: string
  tokens: string
}

// sherpa-onnx-node ships no TypeScript types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Native = any

/**
 * Streaming speech-to-text with sherpa-onnx and the Nemotron model: audio in, sentences out.
 * Runs inside the speech process (worker.ts); kept separate so it can be tested in plain Node.
 */
export class StreamingRecognizer {
  private recognizer: Native
  private stream: Native
  private segmenter: SentenceSegmenter

  constructor(
    sherpa: Native,
    model: ModelPaths,
    private readonly language: string | undefined,
    threads: number,
    private readonly onEvent: (e: SegmenterEvent) => void,
    tuning: Omit<SegmenterOptions, 'framesPerSecond'> = {},
    /** A hotwords file (see hotwords.ts). Switches to beam search, which can follow the boosts. */
    hotwordsFile?: string,
  ) {
    this.segmenter = new SentenceSegmenter({ ...tuning, framesPerSecond: FRAMES_PER_SECOND })
    this.recognizer = new sherpa.OnlineRecognizer({
      featConfig: { sampleRate: SAMPLE_RATE, featureDim: 128 },
      modelConfig: {
        transducer: { encoder: model.encoder, decoder: model.decoder, joiner: model.joiner },
        tokens: model.tokens,
        numThreads: threads,
        provider: 'cpu',
      },
      decodingMethod: hotwordsFile ? 'modified_beam_search' : 'greedy_search',
      ...(hotwordsFile ? { maxActivePaths: 4, hotwordsFile, hotwordsScore: 1.5 } : {}),
      enableEndpoint: false,
    })
    this.stream = this.recognizer.createStream()
    this.applyLanguage()
  }

  /** Audio as 32-bit float samples at 16 kHz. */
  push(samples: Float32Array): void {
    if (!samples.length) return
    this.stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples })
    while (this.recognizer.isReady(this.stream)) this.recognizer.decode(this.stream)
    const result = this.recognizer.getResult(this.stream) as { text?: string; num_trailing_blanks?: number }
    const { events, reset } = this.segmenter.update((result.text ?? '').trim(), result.num_trailing_blanks ?? 0)
    for (const e of events) this.onEvent(e)
    if (reset) {
      this.recognizer.reset(this.stream)
      this.applyLanguage()
    }
  }

  /** Decodes what is left and sends it as the last sentence. */
  finish(): void {
    this.stream.acceptWaveform({ sampleRate: SAMPLE_RATE, samples: new Float32Array(FLUSH_SAMPLES) })
    while (this.recognizer.isReady(this.stream)) this.recognizer.decode(this.stream)
    const result = this.recognizer.getResult(this.stream) as { text?: string }
    for (const e of this.segmenter.flush((result.text ?? '').trim())) this.onEvent(e)
    this.onEvent({ type: 'partial', text: '' })
  }

  private applyLanguage(): void {
    // Fixing the language helps accuracy; unset, the model detects it.
    if (this.language && typeof this.stream.setOption === 'function') this.stream.setOption('language', this.language)
  }
}

export function int16ToFloat32(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = new Float32Array(Math.floor(bytes.byteLength / 2))
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 32768
  return out
}

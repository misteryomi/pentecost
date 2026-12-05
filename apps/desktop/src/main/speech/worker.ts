/**
 * The speech recognition process (Electron utilityProcess). Heavy decoding runs here so it
 * never freezes the app, and a crash in native code doesn't take the session down.
 *
 * In:  start (model paths, language), audio (16 kHz mono 16-bit PCM), stop
 * Out: ready, partial, final, error, stopped
 */
import { StreamingRecognizer, int16ToFloat32, type ModelPaths } from './recognizer.ts'

export type WorkerRequest =
  | { type: 'start'; model: ModelPaths; language?: string; threads: number; hotwordsFile?: string }
  | { type: 'audio'; pcm: Uint8Array }
  | { type: 'stop' }

export type WorkerResponse =
  | { type: 'ready' }
  | { type: 'partial'; text: string }
  | { type: 'final'; text: string }
  | { type: 'error'; message: string; fatal: boolean }
  | { type: 'stopped' }

interface ParentPort {
  on(event: 'message', listener: (message: { data: WorkerRequest }) => void): void
  postMessage(message: WorkerResponse): void
}

const port = (process as unknown as { parentPort: ParentPort }).parentPort
const send = (msg: WorkerResponse) => port.postMessage(msg)
let recognizer: StreamingRecognizer | null = null

port.on('message', ({ data }) => {
  try {
    if (data.type === 'start') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const sherpa = require('sherpa-onnx-node')
      recognizer = new StreamingRecognizer(sherpa, data.model, data.language, data.threads, send, {}, data.hotwordsFile)
      send({ type: 'ready' })
    } else if (data.type === 'audio') {
      recognizer?.push(int16ToFloat32(data.pcm))
    } else if (data.type === 'stop') {
      recognizer?.finish()
      recognizer = null
      send({ type: 'stopped' })
    }
  } catch (error) {
    send({ type: 'error', message: (error as Error)?.message ?? String(error), fatal: data.type === 'start' })
  }
})

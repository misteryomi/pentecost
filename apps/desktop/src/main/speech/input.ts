import { utilityProcess, type UtilityProcess } from 'electron'
import { EventEmitter } from 'node:events'
import { cpus } from 'node:os'
import { loadVocabulary, writeHotwords } from './hotwords.ts'
import type { SpeechModel } from './model.ts'
import type { WorkerRequest, WorkerResponse } from './worker.ts'

export interface SpeechEvents {
  partial: [text: string]
  final: [text: string]
  /** The speech process failed; listening has stopped. */
  failed: [message: string]
}

const START_TIMEOUT_MS = 60_000
const STOP_TIMEOUT_MS = 5_000

/** Runs speech recognition in a separate process and turns audio into sentences. */
export class SpeechInput extends EventEmitter<SpeechEvents> {
  private child: UtilityProcess | null = null
  private ready = false

  constructor(
    private readonly workerPath: string,
    private readonly model: SpeechModel,
    /** Where to write the church word list for the recognizer. */
    private readonly hotwordsPath: string,
  ) {
    super()
  }

  get listening(): boolean {
    return this.child !== null && this.ready
  }

  /**
   * @param churchWords names and words to listen out for (from "Keep these words as they are"),
   *   or null to turn the word list off.
   */
  async start(language: string, churchWords: string[] | null): Promise<void> {
    if (this.child) return
    let hotwordsFile: string | undefined
    if (churchWords) {
      writeHotwords(this.hotwordsPath, churchWords, loadVocabulary(this.model.paths().tokens))
      hotwordsFile = this.hotwordsPath
    }
    const child = utilityProcess.fork(this.workerPath, [], { serviceName: 'Pentecost speech recognition', stdio: 'inherit' })
    this.child = child
    this.ready = false

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Speech recognition took too long to start.')), START_TIMEOUT_MS)
      child.on('message', (msg: WorkerResponse) => {
        switch (msg.type) {
          case 'ready':
            clearTimeout(timer)
            this.ready = true
            resolve()
            break
          case 'partial':
            this.emit('partial', msg.text)
            break
          case 'final':
            this.emit('final', msg.text)
            break
          case 'error':
            if (msg.fatal || !this.ready) {
              clearTimeout(timer)
              reject(new Error(msg.message))
            } else {
              console.warn('speech:', msg.message)
            }
            break
        }
      })
      child.on('exit', (code) => {
        clearTimeout(timer)
        const wasRunning = this.child === child
        this.child = null
        this.ready = false
        if (wasRunning) {
          const message = `Speech recognition stopped unexpectedly (code ${code}).`
          reject(new Error(message))
          this.emit('failed', message)
        }
      })
      const threads = Math.max(1, Math.min(4, Math.floor(cpus().length / 2)))
      this.post({ type: 'start', model: this.model.paths(), language, threads, hotwordsFile })
    }).catch((error) => {
      this.kill()
      throw error
    })
  }

  /** 16 kHz mono 16-bit little-endian PCM. */
  push(pcm: Uint8Array): void {
    if (this.ready) this.post({ type: 'audio', pcm })
  }

  /** Finishes the last sentence, then ends the process. */
  async stop(): Promise<void> {
    const child = this.child
    if (!child) return
    this.ready = false
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, STOP_TIMEOUT_MS)
      child.on('message', (msg: WorkerResponse) => {
        if (msg.type === 'stopped') {
          clearTimeout(timer)
          resolve()
        }
      })
      this.post({ type: 'stop' })
    })
    this.kill()
  }

  private kill(): void {
    const child = this.child
    this.child = null
    this.ready = false
    child?.kill()
  }

  private post(msg: WorkerRequest): void {
    this.child?.postMessage(msg)
  }
}

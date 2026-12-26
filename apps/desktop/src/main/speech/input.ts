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
  /** The model has loaded in the child process. */
  private ready = false
  /** Audio is being turned into text (Start listening was pressed). */
  private active = false
  /** Stop was pressed: the last sentence is still on its way. */
  private finishing = false
  /** The loading child process, and the settings it was loaded with. */
  private loading: Promise<void> | null = null
  private loadedFor: string | null = null

  constructor(
    private readonly workerPath: string,
    private readonly model: SpeechModel,
    /** Where to write the church word list for the recognizer. */
    private readonly hotwordsPath: string,
  ) {
    super()
  }

  get listening(): boolean {
    return this.child !== null && this.ready && this.active
  }

  /**
   * Loads the model in the background so that start() is instant. Loading takes a few seconds
   * (longer on a slow laptop), and words spoken meanwhile would be lost. Safe to call often:
   * it does nothing if the model is already loaded with these settings.
   */
  preload(language: string, churchWords: string[] | null): Promise<void> {
    if (this.active) return Promise.resolve()
    return this.load(language, churchWords).catch((error) => console.warn('speech preload:', (error as Error).message))
  }

  /**
   * @param churchWords names and words to listen out for (from "Keep these words as they are"),
   *   or null to turn the word list off.
   */
  async start(language: string, churchWords: string[] | null): Promise<void> {
    if (this.active) return
    await this.load(language, churchWords)
    this.active = true
  }

  /** Starts the speech process, or reuses one already loaded with the same settings. */
  private load(language: string, churchWords: string[] | null): Promise<void> {
    const key = JSON.stringify([language, churchWords])
    if (this.child && this.loading && this.loadedFor === key) return this.loading
    this.kill()
    let hotwordsFile: string | undefined
    if (churchWords) {
      writeHotwords(this.hotwordsPath, churchWords, loadVocabulary(this.model.paths().tokens))
      hotwordsFile = this.hotwordsPath
    }
    const child = utilityProcess.fork(this.workerPath, [], { serviceName: 'Pentecost speech recognition', stdio: 'inherit' })
    this.child = child
    this.ready = false
    this.loadedFor = key

    this.loading = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Speech recognition took too long to start.')), START_TIMEOUT_MS)
      child.on('message', (msg: WorkerResponse) => {
        switch (msg.type) {
          case 'ready':
            clearTimeout(timer)
            this.ready = true
            resolve()
            break
          case 'partial':
            if (this.active || this.finishing) this.emit('partial', msg.text)
            break
          case 'final':
            if (this.active || this.finishing) this.emit('final', msg.text)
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
        if (this.child !== child) return reject(new Error('Speech recognition was stopped.')) // ended on purpose
        const wasActive = this.active
        this.reset()
        const message = `Speech recognition stopped unexpectedly (code ${code}).`
        reject(new Error(message))
        if (wasActive) this.emit('failed', message)
      })
      const threads = Math.max(1, Math.min(4, Math.floor(cpus().length / 2)))
      this.post({ type: 'start', model: this.model.paths(), language, threads, hotwordsFile })
    }).catch((error) => {
      if (this.child === child) this.kill()
      throw error
    })
    return this.loading
  }

  /** 16 kHz mono 16-bit little-endian PCM. */
  push(pcm: Uint8Array): void {
    if (this.ready && this.active) this.post({ type: 'audio', pcm })
  }

  /** Finishes the last sentence, then ends the process. */
  async stop(): Promise<void> {
    const child = this.child
    this.active = false
    if (!child || !this.ready) return this.kill()
    this.ready = false
    this.finishing = true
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
    this.reset()
    child?.kill()
  }

  private reset(): void {
    this.child = null
    this.ready = false
    this.active = false
    this.finishing = false
    this.loading = null
    this.loadedFor = null
  }

  private post(msg: WorkerRequest): void {
    this.child?.postMessage(msg)
  }
}

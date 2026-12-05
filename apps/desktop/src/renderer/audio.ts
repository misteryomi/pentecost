/**
 * Microphone capture. The browser resamples the input to 16 kHz mono, the rate the speech
 * model expects; a worklet collects 100 ms chunks, which go to the main process as 16-bit PCM.
 * Echo cancellation, noise suppression and auto gain are off: they are meant for video calls
 * and damage a clean feed from a sound desk.
 */
export class AudioCapture {
  private context: AudioContext | null = null
  private stream: MediaStream | null = null
  private node: AudioWorkletNode | null = null

  constructor(
    private readonly onPcm: (pcm: ArrayBuffer) => void,
    private readonly onLevel: (level: number) => void,
  ) {}

  get running(): boolean {
    return this.context !== null
  }

  async start(deviceId: string): Promise<void> {
    if (this.context) return
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    })
    this.context = new AudioContext({ sampleRate: 16000 })
    await this.context.audioWorklet.addModule('audio-worklet.js')
    const source = this.context.createMediaStreamSource(this.stream)
    this.node = new AudioWorkletNode(this.context, 'pcm-collector')
    this.node.port.onmessage = (event: MessageEvent<Float32Array>) => this.handle(event.data)
    source.connect(this.node)
  }

  async stop(): Promise<void> {
    this.node?.port.close()
    this.node?.disconnect()
    this.stream?.getTracks().forEach((t) => t.stop())
    await this.context?.close().catch(() => {})
    this.node = null
    this.stream = null
    this.context = null
    this.onLevel(0)
  }

  private handle(samples: Float32Array): void {
    const pcm = new Int16Array(samples.length)
    let sum = 0
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]!))
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff
      sum += s * s
    }
    this.onPcm(pcm.buffer)
    // Loudness for the meter, on a rough dB scale from -60 dB (0) to 0 dB (1).
    const db = 10 * Math.log10(sum / samples.length + 1e-10)
    this.onLevel(Math.max(0, Math.min(1, (db + 60) / 60)))
  }
}

/** Audio inputs, with names once the microphone has been allowed. */
export async function listInputs(): Promise<MediaDeviceInfo[]> {
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices.filter((d) => d.kind === 'audioinput')
}

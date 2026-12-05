// Runs on the audio thread: collects microphone samples (already at 16 kHz, see audio.ts)
// and hands them to the page in 100 ms chunks.
class PcmCollector extends AudioWorkletProcessor {
  constructor() {
    super()
    this.chunk = new Float32Array(1600)
    this.filled = 0
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (channel) {
      let i = 0
      while (i < channel.length) {
        const n = Math.min(channel.length - i, this.chunk.length - this.filled)
        this.chunk.set(channel.subarray(i, i + n), this.filled)
        this.filled += n
        i += n
        if (this.filled === this.chunk.length) {
          this.port.postMessage(this.chunk, [this.chunk.buffer])
          this.chunk = new Float32Array(1600)
          this.filled = 0
        }
      }
    }
    return true
  }
}

registerProcessor('pcm-collector', PcmCollector)

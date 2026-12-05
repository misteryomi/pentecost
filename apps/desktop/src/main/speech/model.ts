import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * NVIDIA's Nemotron 3.5 streaming speech recognizer (int8, multilingual, ~40 languages, with
 * punctuation), exported for sherpa-onnx. The choice of model, the pinned revision and the
 * checksums come from FreeShow (GPL-3.0, https://github.com/ChurchApps/FreeShow), which picked
 * it after testing on sermon recordings.
 */
const REVISION = 'cba1c96ca5ef0e8393b50584ae153a79145dc492'
const BASE_URL = `https://huggingface.co/csukuangfj2/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-1120ms-int8-2026-06-11/resolve/${REVISION}`

export const MODEL_FILES = {
  encoder: { file: 'encoder.int8.onnx', sha256: '2fff2166acaa535bd969fb223c1f0783d71029f143cb298bc54c2afe85abf772' },
  decoder: { file: 'decoder.int8.onnx', sha256: '19f9c98fc6d0a2c33a65a43b36fdb2e914c26c0aa9764be3aebc502a1e982fb0' },
  joiner: { file: 'joiner.int8.onnx', sha256: '4101c7c679a0bc30483794b27a059e34e79232aa2068d78d51231a22c8b0d7ce' },
  tokens: { file: 'tokens.txt', sha256: '729cc103155bafa785f9cd45746cd41cabe97eab7182fc04d594129587958f8a' },
} as const

/** Approximate download size, for progress before each file's size is known. */
export const MODEL_BYTES = 680_000_000

const STAMP = 'model.json'

/** sherpa-onnx ships native code for these; it does not run on Intel Macs. */
export function speechSupported(): boolean {
  const target = `${process.platform}-${process.arch}`
  return ['darwin-arm64', 'win32-x64', 'win32-arm64', 'win32-ia32', 'linux-x64', 'linux-arm64'].includes(target)
}

export interface Progress {
  done: number
  total: number
}

export class SpeechModel {
  constructor(readonly dir: string) {}

  /** Cheap check, used at every start: files present with the sizes recorded after verification. */
  isReady(): boolean {
    try {
      const stamp = JSON.parse(readFileSync(join(this.dir, STAMP), 'utf8')) as { revision: string; sizes: Record<string, number> }
      if (stamp.revision !== REVISION) return false
      return Object.values(MODEL_FILES).every(({ file }) => statSync(join(this.dir, file)).size === stamp.sizes[file])
    } catch {
      return false
    }
  }

  /** Downloads the files, checking each one's SHA-256 before it is used. */
  async download(onProgress: (p: Progress) => void, signal: AbortSignal): Promise<void> {
    mkdirSync(this.dir, { recursive: true })
    const sizes: Record<string, number> = {}
    let done = 0

    for (const { file, sha256 } of Object.values(MODEL_FILES)) {
      const target = join(this.dir, file)
      const partial = `${target}.part`
      const res = await fetch(`${BASE_URL}/${file}`, { signal })
      if (!res.ok || !res.body) throw new Error(`Download of ${file} failed (HTTP ${res.status}).`)

      const hash = createHash('sha256')
      const out = createWriteStream(partial)
      try {
        let lastReport = 0
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          hash.update(chunk)
          if (!out.write(chunk)) await new Promise<void>((r) => out.once('drain', () => r()))
          done += chunk.byteLength
          if (Date.now() - lastReport > 250) {
            lastReport = Date.now()
            onProgress({ done, total: Math.max(MODEL_BYTES, done) })
          }
        }
        await new Promise<void>((resolve, reject) => out.end((err?: Error | null) => (err ? reject(err) : resolve())))
      } catch (error) {
        out.destroy()
        safeUnlink(partial)
        throw error
      }

      if (hash.digest('hex') !== sha256) {
        safeUnlink(partial)
        throw new Error(`${file} did not match its checksum. Please try again.`)
      }
      renameSync(partial, target)
      sizes[file] = statSync(target).size
    }

    writeFileSync(join(this.dir, STAMP), JSON.stringify({ revision: REVISION, sizes }, null, 2))
    onProgress({ done, total: done })
  }

  paths() {
    return {
      encoder: join(this.dir, MODEL_FILES.encoder.file),
      decoder: join(this.dir, MODEL_FILES.decoder.file),
      joiner: join(this.dir, MODEL_FILES.joiner.file),
      tokens: join(this.dir, MODEL_FILES.tokens.file),
    }
  }
}

function safeUnlink(path: string): void {
  try {
    if (existsSync(path)) unlinkSync(path)
  } catch {
    // ignore
  }
}

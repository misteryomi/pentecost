import { build } from 'esbuild'
import { copyFileSync, mkdirSync } from 'node:fs'

const common = { bundle: true, sourcemap: true, logLevel: 'info', target: 'es2022' }

mkdirSync('dist/renderer', { recursive: true })
await Promise.all([
  build({
    ...common,
    entryPoints: ['src/main/index.ts'],
    outfile: 'dist/main.cjs',
    platform: 'node',
    format: 'cjs',
    // Optional native speed-ups for ws; it works without them.
    external: ['electron', 'bufferutil', 'utf-8-validate'],
  }),
  build({
    ...common,
    entryPoints: ['src/main/preload.ts'],
    outfile: 'dist/preload.cjs',
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
  }),
  build({
    ...common,
    entryPoints: ['src/main/speech/worker.ts'],
    outfile: 'dist/speech-worker.cjs',
    platform: 'node',
    format: 'cjs',
    // Native code; loaded from node_modules at run time.
    external: ['electron', 'sherpa-onnx-node'],
  }),
  build({
    ...common,
    entryPoints: ['src/renderer/renderer.ts'],
    outfile: 'dist/renderer/renderer.js',
    platform: 'browser',
    format: 'iife',
  }),
])
copyFileSync('src/renderer/index.html', 'dist/renderer/index.html')
copyFileSync('src/renderer/styles.css', 'dist/renderer/styles.css')
copyFileSync('src/renderer/audio-worklet.js', 'dist/renderer/audio-worklet.js')

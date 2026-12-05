import { fileURLToPath } from 'node:url'
import { startRelay } from './server.ts'

const listenerDist = process.env.LISTENER_DIST ?? fileURLToPath(new URL('../../listener/dist', import.meta.url))

const relay = await startRelay({
  port: Number(process.env.PORT ?? 8787),
  host: process.env.HOST ?? '0.0.0.0',
  listenerDist,
})
console.log(`Pentecost relay listening on port ${relay.port}`)

const stop = async () => {
  await relay.close()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)

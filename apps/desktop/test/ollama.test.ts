import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'
import { isGemma } from '../src/main/translation/google.ts'
import { OllamaTranslator, listOllamaModels, pullOllamaModel } from '../src/main/translation/ollama.ts'
import { plainMessage, translateGemmaPrompt } from '../src/main/translation/prompt.ts'

interface Seen {
  path: string
  auth?: string
  body: any
}

/** A stand-in for Ollama's HTTP API, answering as its documentation describes. */
function fakeOllama() {
  const seen: Seen[] = []
  const server: Server = createServer(async (req: IncomingMessage, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = raw ? JSON.parse(raw) : undefined
    seen.push({ path: req.url!, auth: req.headers.authorization, body })
    const json = (status: number, value: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value))

    if (req.url === '/api/balance') return req.headers.authorization === 'Bearer good-key' ? json(200, { balance: 5 }) : json(401, { error: 'unauthorized' })
    if (req.url === '/api/tags') {
      return json(200, {
        models: [
          { name: 'gemma4:e4b' },
          { name: 'gemma4:cloud', remote_model: 'gemma4:31b', remote_host: 'https://ollama.com:443' },
          { name: 'translategemma:4b' },
        ],
      })
    }
    if (req.url === '/api/chat') {
      if (body.model === 'missing') return json(404, { error: 'model not found' })
      const prompt: string = body.messages.at(-1).content
      if (body.model.startsWith('translategemma')) {
        const target = prompt.match(/to (\w+) \(/)![1]
        return json(200, { message: { role: 'assistant', content: ` [${target}] ${prompt.split('\n\n\n')[1]} ` } })
      }
      const answer = body.format ? '{"ar":"مرحبا","pl":"Cześć"}' : 'Sure! ```json\n{"ar":"مرحبا","pl":"Cześć"}\n```'
      return json(200, { message: { role: 'assistant', content: answer } })
    }
    if (req.url === '/api/pull') {
      res.writeHead(200, { 'content-type': 'application/x-ndjson' })
      res.write('{"status":"pulling manifest"}\n')
      res.write('{"status":"pulling a1","digest":"sha256:a1","total":1000,"completed":250}\n')
      res.write('{"status":"pulling b2","digest":"sha256:b2","total":3000,"completed":3000}\n{"status":"pulling a1","digest":"sha256:a1","total":1000,"completed":1000}\n')
      res.end('{"status":"success"}\n')
      return
    }
    json(404, { error: 'not found' })
  })
  return { server, seen }
}

const req = { text: 'Grace finds us.', source: 'en', targets: ['ar', 'pl'], context: ['Good morning.'], keep: [] as string[] }

describe('ollama', () => {
  const { server, seen } = fakeOllama()
  let url = ''
  before(async () => {
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  after(() => server.close())

  it('lists only models downloaded on this computer, translation models first', async () => {
    assert.deepEqual(await listOllamaModels({ baseUrl: url }), ['translategemma:4b', 'gemma4:e4b'])
  })

  it('on the cloud, checks the key and lists cloud models too', async () => {
    assert.equal((await listOllamaModels({ baseUrl: url, apiKey: 'good-key' })).length, 3)
    await assert.rejects(listOllamaModels({ baseUrl: url, apiKey: 'bad-key' }), (e: any) => e.permanent && /not accepted/.test(e.message))
  })

  it('locally: system prompt, JSON schema, and keeps the model loaded', async () => {
    seen.length = 0
    const out = await new OllamaTranslator('ollama', { baseUrl: url }, 'gemma4:e4b').translate(req)
    assert.deepEqual(out, { ar: 'مرحبا', pl: 'Cześć' })
    const body = seen[0]!.body
    assert.equal(body.keep_alive, -1)
    assert.deepEqual(body.format.required, ['ar', 'pl'])
    assert.equal(body.messages[0].role, 'system')
    assert.equal(seen[0]!.auth, undefined)
  })

  it('on the cloud: key in the header, no schema (unsupported), answer read from loose JSON', async () => {
    seen.length = 0
    const out = await new OllamaTranslator('ollamacloud', { baseUrl: url, apiKey: 'good-key' }, 'gemma4:31b').translate(req)
    assert.deepEqual(out, { ar: 'مرحبا', pl: 'Cześć' })
    assert.equal(seen[0]!.auth, 'Bearer good-key')
    assert.equal(seen[0]!.body.format, undefined)
    assert.equal(seen[0]!.body.messages.length, 1)
    assert.match(seen[0]!.body.messages[0].content, /Answer with only a JSON object/)
  })

  it('TranslateGemma: one request per language in its own format', async () => {
    seen.length = 0
    const out = await new OllamaTranslator('ollama', { baseUrl: url }, 'translategemma:4b').translate(req)
    assert.deepEqual(out, { ar: '[Arabic] Grace finds us.', pl: '[Polish] Grace finds us.' })
    assert.equal(seen.length, 2)
    for (const s of seen) {
      assert.equal(s.body.messages.length, 1)
      assert.equal(s.body.messages[0].role, 'user')
      assert.equal(s.body.format, undefined)
    }
  })

  it('a missing model is a permanent error that says what to do', async () => {
    await assert.rejects(new OllamaTranslator('ollama', { baseUrl: url }, 'missing').translate(req), (e: any) => e.permanent && /Download it first/.test(e.message))
  })

  it('reports download progress across all layers', async () => {
    const progress: string[] = []
    await pullOllamaModel({ baseUrl: url }, 'translategemma:4b', (d, t) => progress.push(`${d}/${t}`), new AbortController().signal)
    assert.deepEqual(progress, ['250/1000', '3250/4000', '4000/4000'])
  })

  it('waits for Ollama while it is still starting', async () => {
    const slow = createServer((_req, res) => {
      setTimeout(() => res.end(JSON.stringify({ models: [{ name: 'translategemma:4b' }] })), 4_000)
    })
    await new Promise<void>((resolve) => slow.listen(0, '127.0.0.1', resolve))
    try {
      const { port } = slow.address() as { port: number }
      assert.deepEqual(await listOllamaModels({ baseUrl: `http://127.0.0.1:${port}` }), ['translategemma:4b'])
    } finally {
      slow.close()
    }
  })

  it('says plainly when Ollama is not running', async () => {
    await assert.rejects(listOllamaModels({ baseUrl: 'http://127.0.0.1:9' }), /Is it installed and running/)
  })
})

describe('prompts for models without system prompts', () => {
  it('TranslateGemma prompt follows its template', () => {
    const p = translateGemmaPrompt('Hello.', 'en', 'zh')
    assert.match(p, /^You are a professional English \(en\) to Chinese \(zh-Hans\) translator\./)
    assert.match(p, /Produce only the Chinese translation, without any additional explanations or commentary\. Please translate the following English text into Chinese:\n\n\nHello\.$/)
  })

  it('plain message carries the instructions and the JSON shape', () => {
    const p = plainMessage(req)
    assert.match(p, /You translate a church sermon live/)
    assert.match(p, /\{"ar":"…","pl":"…"\}/)
    assert.match(p, /<sentence>Grace finds us\.<\/sentence>/)
  })

  it('recognises Gemma models on the Gemini API', () => {
    assert.equal(isGemma('gemma-4-31b-it'), true)
    assert.equal(isGemma('models/gemma-3-27b-it'), true)
    assert.equal(isGemma('gemini-3.1-flash'), false)
  })
})

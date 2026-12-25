import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * The warm-up at start (instrumentation.ts): once a server starts, the desk's first look (every perp, SOL,
 * SOL's 1-hour candles) loads behind it, through the same answers the routes serve, so the first visitor
 * doesn't wait on Pacifica. A failed load gets one more try; how it went is one line. Pacifica is answered
 * here, or made to fail; nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-warm-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

let pacDown = false
let failNext = 0
let pacAsked = 0
const now = Date.now()
const reply = (data: unknown) => new Response(JSON.stringify({ success: true, data, error: null, code: null }), { headers: { 'content-type': 'application/json' } })
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith('https://api.pacifica.fi/')) throw new Error(`blocked ${url}`)
  pacAsked++
  if (pacDown) throw new TypeError('fetch failed')
  if (failNext > 0) {
    failNext--
    throw new TypeError('fetch failed')
  }
  if (url.includes('/info/prices')) return reply([{ symbol: 'SOL', mark: '66.83', mid: '66.83', oracle: '66.83', funding: '0.0000125', open_interest: '1', volume_24h: '1', yesterday_price: '66', timestamp: now }])
  if (/\/info(\?|$)/.test(url)) return reply([{ symbol: 'SOL', instrument_type: 'perpetual', max_leverage: 20, min_order_size: '10', tick_size: '0.01', lot_size: '0.01', funding_rate: '0' }])
  if (/\/kline(\/mark)?\?/.test(url)) return reply(Array.from({ length: 5 }, (_, i) => ({ t: now - (5 - i) * 3_600_000, o: '66', h: '67', l: '65', c: '66.5', v: '1' })))
  throw new Error(`blocked ${url}`)
}) as typeof fetch

/** What the server prints. */
const printed: string[] = []
for (const k of ['log', 'warn'] as const) {
  console[k] = (...a: unknown[]) => {
    printed.push(a.map(String).join(' '))
  }
}

const { NextRequest } = await import('next/server')
const { register } = await import('../instrumentation')
const { warmServed } = await import('../lib/markets/served')
const { forgetLastGood } = await import('../lib/markets/lastgood')
const markets = await import('../app/api/markets/route')
const market = await import('../app/api/market/route')
const candles = await import('../app/api/candles/route')

const get = async (route: { GET: (req: InstanceType<typeof NextRequest>) => Promise<Response> }, url: string) => {
  const r = await route.GET(new NextRequest(`http://localhost${url}`))
  return { status: r.status, body: (await r.json()) as Record<string, unknown> }
}
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise(r => setTimeout(r, 10))
}

test('Pacifica down at start: one line says what didn’t warm, and the server carries on', async () => {
  pacDown = true
  const line = await warmServed()
  assert.match(line, /^Market caches warmed in \d+\.\d s except markets \(.+\), pac-SOL \(.+\), pac-SOL 1h candles \(.+\); those load on their first request\.$/)
  // Only on the Node.js server: elsewhere register() does nothing.
  process.env.NEXT_RUNTIME = 'edge'
  const asked = pacAsked
  await register()
  assert.equal(pacAsked, asked)
})

test('at start, the desk’s first look is loaded behind the server, a failed load tried once more; then it’s served without asking Pacifica', async () => {
  forgetLastGood()
  pacDown = false
  failNext = 1
  printed.length = 0
  process.env.NEXT_RUNTIME = 'nodejs'
  await register()
  await until(() => printed.length > 0)
  assert.deepEqual(printed.length, 1)
  assert.match(printed[0], /^Market caches warm in \d+\.\d s: markets, pac-SOL, pac-SOL 1h candles, pac-SOL 1h 500 candles, pac-SOL 4h 500 candles\.$/)
  assert.equal(failNext, 0)

  // The routes answer from what the warm-up loaded, fresh, with no call to Pacifica.
  const asked = pacAsked
  const all = await get(markets, '/api/markets')
  const sol = await get(market, '/api/market?id=pac-SOL')
  const c = await get(candles, '/api/candles?id=pac-SOL&tf=1h')
  assert.deepEqual(
    [all.status, all.body.stale, sol.status, (sol.body.market as { price: number }).price, c.status, (c.body.candles as unknown[]).length, c.body.stale],
    [200, false, 200, 66.83, 200, 5, false],
  )
  assert.equal(pacAsked, asked)
  // One store for the process, whichever copy of the module loaded it.
  assert.ok((globalThis as { __nacvikLastGood?: { store: Map<string, unknown> } }).__nacvikLastGood?.store.has('markets'))
})

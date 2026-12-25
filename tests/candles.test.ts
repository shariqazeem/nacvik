import { test } from 'node:test'
import assert from 'node:assert/strict'

/**
 * The address that gives everyone candles. Each read of it takes twelve of the hundred credits a minute the exchange gives
 * this server, orders included: so about the same stretch is read once for everybody, an old trade waits for a chart
 * somebody just opened, a market nobody has costs nothing, and one address can't have it all. Pacifica is answered here;
 * nothing leaves this process.
 */

process.env.PAC_STREAM = 'off'
const H = 3_600_000
const reads: { symbol: string; from: number; to: number }[] = []
let left: { credits: number; next: number } | null = null
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = new URL(String(input instanceof Request ? input.url : input))
  if (url.host !== 'api.pacifica.fi') throw new Error(`blocked ${url}`)
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (left) headers.ratelimit = `"credits";r=${left.credits * 10};t=${left.next}`
  const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers })
  if (url.pathname.endsWith('/info')) return ok(['SOL', 'BTC'].map(symbol => ({ symbol, instrument_type: 'perpetual', max_leverage: 20, min_order_size: '10', tick_size: '0.01', lot_size: '0.01', funding_rate: '0' })))
  if (!url.pathname.includes('/kline')) throw new Error(`blocked ${url}`)
  const [from, to] = [Number(url.searchParams.get('start_time')), Number(url.searchParams.get('end_time') ?? Date.now())]
  reads.push({ symbol: url.searchParams.get('symbol')!, from, to })
  const rows = []
  for (let t = Math.ceil(from / H) * H; t <= to; t += H) rows.push({ t, o: '100', h: '101', l: '99', c: '100', v: '1' })
  return ok(rows)
}) as typeof fetch

const { NextRequest } = await import('next/server')
const { GET } = await import('../app/api/candles/route')
const { noteRate, resetBudget } = await import('../lib/markets/pacbudget')
const get = async (q: string, ip = '10.0.0.1') => {
  const r = await GET(new NextRequest(`http://localhost/api/candles?${q}`, { headers: { 'x-forwarded-for': ip } }))
  return { status: r.status, body: (await r.json()) as { candles?: { ts: number }[]; error?: string } }
}
/** A whole hour, `n` days ago. */
const day = (n: number) => Math.floor(Date.now() / H) * H - n * 24 * H
const between = (from: number, to: number, symbol = 'SOL') => `id=pac-${symbol}&tf=1h&from=${from}&to=${to}`

test('about the same stretch is one read, and everyone gets the candles they asked for', async () => {
  const from = day(20)
  const a = await get(between(from + 60_000, from + 10 * H + 5 * 60_000))
  const b = await get(between(from + 40 * 60_000, from + 10 * H + 59 * 60_000), '10.0.0.2')
  assert.equal(reads.length, 1)
  assert.deepEqual([reads[0].from, reads[0].to], [from, from + 11 * H])
  for (const r of [a, b]) assert.deepEqual(r.body.candles!.map(c => c.ts), Array.from({ length: 10 }, (_, i) => from + (i + 1) * H))
  // On the hour itself, that hour's candle is one of them.
  assert.deepEqual((await get(between(from, from + 10 * H + 1))).body.candles!.length, 11)
  assert.equal(reads.length, 1)
})

test('a market the exchange doesn’t have: no candles, and nobody is asked for any', async () => {
  const n = reads.length
  for (const q of ['id=pac-NOPE&tf=1h', between(day(3), day(2), 'NOPE'), 'id=nope&tf=1h']) assert.deepEqual((await get(q)).body.candles, [])
  assert.equal(reads.length, n)
})

test('with the window running low an old trade waits, and a chart somebody opens doesn’t', async () => {
  const n = reads.length
  left = { credits: 40, next: 2 }
  noteRate(new Headers({ ratelimit: '"credits";r=400;t=2' }), 200)
  try {
    const t = Date.now()
    const old = get(between(day(9), day(8))).then(r => ({ r, ms: Date.now() - t }))
    const chart = await get('id=pac-BTC&tf=1h')
    assert.equal(chart.status, 200)
    assert.deepEqual(reads.slice(n).map(r => r.symbol), ['BTC'])
    const { r, ms } = await old
    assert.equal(r.status, 200)
    assert.ok(ms > 1_500, `after the next window opened: ${ms}`)
    assert.deepEqual(reads.slice(n).map(x => x.symbol), ['BTC', 'SOL'])
  } finally {
    left = null
    resetBudget()
  }
})

test('one address has so many read an hour, and more only while there’s plenty of room; what’s here already is free, and others go on', async () => {
  const ip = '10.0.0.9'
  const n = reads.length
  const at = (i: number) => between(day(100) + i * H, day(100) + (i + 5) * H)
  for (let i = 0; i < 150; i++) assert.equal((await get(at(i), ip)).status, 200)
  assert.equal(reads.length, n + 150)
  // Half the window is gone: what's left is for orders and for everyone else.
  noteRate(new Headers({ ratelimit: '"credits";r=500;t=50' }), 200)
  const no = await get(at(150), ip)
  assert.deepEqual([no.status, no.body.error], [429, 'That’s a lot of charts for one hour. Look again in a few minutes.'])
  assert.equal((await get(at(3), ip)).status, 200)
  assert.equal((await get('id=pac-BTC&tf=1h', ip)).status, 200, 'a chart that’s open here')
  assert.equal((await get('id=pac-SOL&tf=4h', ip)).status, 429)
  assert.equal(reads.length, n + 150)
  assert.equal((await get(at(150), '10.0.0.10')).status, 200)
  // Plenty of room: a whole room can be behind one address.
  noteRate(new Headers({ ratelimit: '"credits";r=900;t=50' }), 200)
  assert.equal((await get('id=pac-SOL&tf=4h', ip)).status, 200)
  resetBudget()
})

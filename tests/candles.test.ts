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
const reads: { symbol: string; tf: string; from: number; to: number }[] = []
/** What the exchange has: the most traded isn't the first it lists. */
const TRADED: Record<string, number> = { ETH: 2, SOL: 3, BTC: 9, HYPE: 1, LINK: 0.5, XRP: 0.4 }
const STEP: Record<string, number> = { '15m': H / 4, '1h': H, '4h': 4 * H }
let left: { credits: number; next: number } | null = null
globalThis.fetch = (async (input: string | URL | Request) => {
  const url = new URL(String(input instanceof Request ? input.url : input))
  if (url.host !== 'api.pacifica.fi') throw new Error(`blocked ${url}`)
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (left) headers.ratelimit = `"credits";r=${left.credits * 10};t=${left.next}`
  const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { headers })
  if (url.pathname.endsWith('/info')) return ok(Object.keys(TRADED).map(symbol => ({ symbol, instrument_type: 'perpetual', max_leverage: 20, min_order_size: '10', tick_size: '0.01', lot_size: '0.01', funding_rate: '0' })))
  if (url.pathname.endsWith('/info/prices')) return ok(Object.entries(TRADED).map(([symbol, v]) => ({ symbol, mark: '100', mid: '100', oracle: '100', funding: '0', open_interest: '1', volume_24h: String(v), yesterday_price: '99', timestamp: Date.now() })))
  if (!url.pathname.includes('/kline')) throw new Error(`blocked ${url}`)
  const [from, to] = [Number(url.searchParams.get('start_time')), Number(url.searchParams.get('end_time') ?? Date.now())]
  const tf = url.searchParams.get('interval')!
  reads.push({ symbol: url.searchParams.get('symbol')!, tf, from, to })
  const rows = []
  // Every candle its own, so one put in the wrong hour shows.
  for (let t = Math.ceil(from / STEP[tf]) * STEP[tf]; t <= to; t += STEP[tf]) {
    const p = 100 + ((t / STEP[tf]) % 37)
    rows.push({ t, o: String(p), h: String(p + 2), l: String(p - 1), c: String(p + 1), v: '1' })
  }
  return ok(rows)
}) as typeof fetch

const { NextRequest } = await import('next/server')
const { GET } = await import('../app/api/candles/route')
const { noteRate, resetBudget } = await import('../lib/markets/pacbudget')
const { forgetCharts } = await import('../lib/markets/charts')
const { nextCharts } = await import('../lib/markets/served')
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

test('a market opens with both its charts for one read, and an hour is its four quarters', async () => {
  const n = reads.length
  const [h, q] = (await Promise.all([get('id=pac-LINK&tf=1h&all=1', '10.0.1.1'), get('id=pac-LINK&tf=15m&all=1', '10.0.1.1')])).map(r => r.body.candles as { ts: number; o: number; h: number; l: number; c: number; v: number }[])
  assert.deepEqual(reads.slice(n).map(r => `${r.symbol} ${r.tf}`), ['LINK 15m'])
  assert.deepEqual([h.length, q.length], [500, 500])
  for (const c of h.slice(-120, -1)) {
    const its = q.filter(x => Math.floor(x.ts / H) * H === c.ts)
    assert.deepEqual(c, { ts: c.ts, o: its[0].o, h: Math.max(...its.map(x => x.h)), l: Math.min(...its.map(x => x.l)), c: its[3].c, v: 4 })
  }
  assert.ok(h.every((c, i) => !i || c.ts - h[i - 1].ts === H), 'no hole, and no half hour at the start')
  // The longer charts are read as they are.
  await get('id=pac-LINK&tf=4h&all=1', '10.0.1.1')
  assert.deepEqual(reads.slice(n + 1).map(r => r.tf), ['4h'])
})

test('a read that failed isn’t kept for the other chart', async () => {
  const n = reads.length
  const was = globalThis.fetch
  let no = 1
  globalThis.fetch = ((u: string | URL | Request, o?: RequestInit) => (String(u).includes('/kline') && no-- > 0 ? Promise.reject(new Error('down')) : was(u, o))) as typeof fetch
  try {
    const { pacCandles } = await import('../lib/markets/pacifica')
    await assert.rejects(pacCandles('XRP', '1h'))
    assert.equal((await pacCandles('XRP', '15m')).length, 200)
    assert.equal(reads.length, n + 1)
  } finally {
    globalThis.fetch = was
  }
})

test('a read that waits long for its turn is still one read for both charts', async () => {
  const n = reads.length
  const [was, clock] = [globalThis.fetch, Date.now]
  let go!: () => void
  const gate = new Promise<void>(r => (go = r))
  globalThis.fetch = (async (u: string | URL | Request, o?: RequestInit) => (String(u).includes('/kline') && (await gate), was(u, o))) as typeof fetch
  try {
    const { pacCandles } = await import('../lib/markets/pacifica')
    const hours = pacCandles('XLM', '1h')
    await new Promise(r => setTimeout(r, 10))
    // Eight seconds later it still hasn't come, and somebody opens the other chart.
    Date.now = () => clock() + 8_000
    const both = Promise.all([hours, pacCandles('XLM', '15m')])
    await new Promise(r => setTimeout(r, 10))
    go()
    assert.deepEqual((await both).map(c => c.length), [200, 200])
    assert.deepEqual(reads.slice(n).map(r => `${r.symbol} ${r.tf}`), ['XLM 15m'])
  } finally {
    Date.now = clock
    globalThis.fetch = was
  }
})

test('every market’s charts are made ready, the most traded first, and only while there’s room to spare', async () => {
  forgetCharts()
  resetBudget()
  const n = reads.length
  const gaps = []
  for (let i = 0; i < 2; i++) gaps.push(await nextCharts())
  assert.deepEqual(reads.slice(n).map(r => `${r.symbol} ${r.tf}`), ['BTC 15m', 'SOL 15m'])
  // Forty credits stay for people: the next one waits its turn, and isn't skipped.
  noteRate(new Headers({ ratelimit: '"credits";r=510;t=50' }), 200)
  gaps.push(await nextCharts())
  assert.equal(reads.length, n + 2)
  noteRate(new Headers({ ratelimit: '"credits";r=520;t=50' }), 200)
  for (let i = 0; i < 2; i++) gaps.push(await nextCharts())
  assert.deepEqual(reads.slice(n + 2).map(r => r.symbol), ['ETH', 'HYPE'])
  assert.deepEqual([...new Set(gaps)], [12_000], 'the first round goes as fast as it may')
  // Whoever opens one now waits for nothing, and nothing is asked.
  for (const s of ['BTC', 'SOL', 'ETH', 'HYPE']) for (const tf of ['1h', '15m']) assert.equal((await get(`id=pac-${s}&tf=${tf}&all=1`, '10.0.1.2')).body.candles!.length, 500)
  assert.equal(reads.length, n + 4)
  // From the second round on each has a turn well within the hour a chart is kept.
  await nextCharts()
  await nextCharts()
  assert.equal(await nextCharts(), (50 * 60_000) / 6)
  resetBudget()
})

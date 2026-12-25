import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * The last good answer for the market screens: when Pacifica is slow or down, /api/markets, /api/market,
 * /api/candles and /api/prices serve what they last had (marked stale) while one refresh runs behind; never a
 * 502, and a 404 only for a market that doesn't exist. With nothing yet, a failed load gets one more quick try
 * within the request. Pacifica is answered here, or made to fail; nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-lastgood-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

let pacDown = false
/** The next this many Pacifica calls fail, as on a loaded machine. */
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

const { NextRequest } = await import('next/server')
const { lastGood, lastGoodOrRetry, forgetLastGood } = await import('../lib/markets/lastgood')
const markets = await import('../app/api/markets/route')
const market = await import('../app/api/market/route')
const candles = await import('../app/api/candles/route')
const prices = await import('../app/api/prices/route')

const realNow = Date.now
/** Time passes for every cache in this process. */
const later = (ms: number) => {
  Date.now = () => realNow() + ms
}
after(() => {
  Date.now = realNow
})
const get = async (route: { GET: (req: InstanceType<typeof NextRequest>) => Promise<Response> }, url: string) => {
  const r = await route.GET(new NextRequest(`http://localhost${url}`))
  return { status: r.status, body: (await r.json()) as Record<string, unknown> }
}
const settle = () => new Promise(r => setTimeout(r, 20))

test('the helper: fresh as is; stale at once while one refresh runs; a failed or worse refresh keeps the last good', async () => {
  forgetLastGood()
  let loads = 0
  let next: () => Promise<number> = async () => 1
  const load = () => {
    loads++
    return next()
  }
  // Nothing yet: callers wait for the first answer, and share one load.
  const [a, b] = await Promise.all([lastGood('k', 1_000, load), lastGood('k', 1_000, load)])
  assert.deepEqual([a.value, a.stale, b.value, loads], [1, false, 1, 1])
  assert.equal((await lastGood('k', 1_000, load)).stale, false)
  assert.equal(loads, 1)

  // Old: served at once, refreshed behind.
  later(1_500)
  next = async () => 2
  const old = await lastGood('k', 1_000, load)
  assert.deepEqual([old.value, old.stale], [1, true])
  await settle()
  assert.deepEqual([(await lastGood('k', 1_000, load)).value, loads], [2, 2])

  // A failed refresh keeps the last good; so does a worse one.
  later(3_000)
  next = async () => {
    throw new Error('Pacifica answered 500')
  }
  assert.deepEqual([(await lastGood('k', 1_000, load)).value, (await lastGood('k', 1_000, load)).stale], [2, true])
  await settle()
  next = async () => -1
  assert.equal((await lastGood('k', 1_000, load, v => v > 0)).value, 2)
  await settle()
  assert.equal((await lastGood('k', 1_000, load, v => v > 0)).value, 2)

  // Nothing yet and the load fails: only then does it fail.
  next = async () => {
    throw new Error('Pacifica answered 500')
  }
  await assert.rejects(lastGood('other', 1_000, load), /500/)
  Date.now = realNow
})

test('one more try: with nothing yet, a failed load is tried once more, shared by requests failing together', async () => {
  forgetLastGood()
  let loads = 0
  let fail = 1
  const load = async () => {
    loads++
    if (fail-- > 0) throw new Error('Pacifica answered 500')
    return 7
  }
  const [a, b] = await Promise.all([lastGoodOrRetry('r', 1_000, load), lastGoodOrRetry('r', 1_000, load)])
  assert.deepEqual([a.value, b.value, a.stale, loads], [7, 7, false, 2])
  // Failing twice running: then it fails, after one more try only.
  loads = 0
  fail = 2
  await assert.rejects(lastGoodOrRetry('r2', 1_000, load), /500/)
  assert.equal(loads, 2)
  // With an answer kept, a failing refresh is no reason to wait or try again: the last good is served at once.
  later(1_500)
  loads = 0
  fail = 5
  const kept = await lastGoodOrRetry('r', 1_000, load)
  assert.deepEqual([kept.value, kept.stale], [7, true])
  await settle()
  assert.equal(loads, 1)
  Date.now = realNow
})

test('too old to show: the request waits a moment for the refresh, and serves the old answer only when that fails or is late', async () => {
  forgetLastGood()
  const old = { afterMs: 10_000, waitMs: 200 }
  let next: () => Promise<number> = async () => 1
  const load = () => next()
  const look = () => lastGood('t', 1_000, load, () => true, old)
  await look()
  // A little old: served at once while it refreshes, as before.
  later(5_000)
  next = async () => 2
  const a = await look()
  assert.deepEqual([a.value, a.stale], [1, true])
  await settle()
  // Too old: an hour-old price must not read as live, so the request waits for the fresh one.
  later(25_000)
  next = async () => 3
  const fresh = await look()
  assert.deepEqual([fresh.value, fresh.stale], [3, false])
  // Too old and the refresh fails: the old answer, marked stale, and no error.
  later(45_000)
  next = async () => {
    throw new Error('Pacifica answered 500')
  }
  const kept = await look()
  assert.deepEqual([kept.value, kept.stale], [3, true])
  // Too old and the refresh is slow: the old answer after the wait; the late one is kept for the next look.
  later(65_000)
  next = () => new Promise(r => setTimeout(() => r(4), 400))
  const t0 = realNow()
  const slow = await look()
  assert.deepEqual([slow.value, slow.stale], [3, true])
  assert.ok(realNow() - t0 >= 150)
  await new Promise(r => setTimeout(r, 350))
  assert.equal((await look()).value, 4)
  Date.now = realNow
})

test('a refresh that hangs is given up after a while, so one stuck request can’t freeze a key', async () => {
  forgetLastGood()
  let loads = 0
  let next: () => Promise<number> = async () => 1
  const load = () => {
    loads++
    return next()
  }
  await lastGood('h', 1_000, load)
  later(2_000)
  // This refresh never answers.
  next = () => new Promise<number>(() => {})
  assert.equal((await lastGood('h', 1_000, load)).value, 1)
  later(5_000)
  next = async () => 2
  // Still running, not yet stuck: no second load.
  assert.equal((await lastGood('h', 1_000, load)).value, 1)
  assert.equal(loads, 2)
  // Long past the hung one: a new refresh, and the next look is fresh.
  later(30_000)
  await lastGood('h', 1_000, load)
  await settle()
  const now = await lastGood('h', 1_000, load)
  assert.deepEqual([now.value, now.stale, loads], [2, false, 3])
  Date.now = realNow
})

test('the routes: cold and Pacifica down is a 503, never a 502, and a 404 only for a market that doesn’t exist', async () => {
  forgetLastGood()
  pacDown = true
  assert.deepEqual(await get(candles, '/api/candles?id=pac-SOL&tf=1h'), { status: 503, body: { error: 'No candles right now. Try again in a moment.' } })
  assert.deepEqual(await get(market, '/api/market?id=pac-SOL'), { status: 503, body: { error: 'Market data is slow to answer right now. Try again in a moment.' } })
  assert.deepEqual(await get(markets, '/api/markets'), { status: 503, body: { error: 'Markets are slow to load right now. Try again in a moment.' } })
  // Prices are never a 503 or a 404: what's known, here nothing.
  assert.deepEqual([(await get(prices, '/api/prices?ids=pac-SOL')).status, (await get(prices, '/api/prices?ids=pac-SOL')).body.prices], [200, {}])
  // Not a market id at all: nothing asked, as before.
  const asked = pacAsked
  assert.deepEqual((await get(candles, '/api/candles?id=&tf=1h')).body.candles, [])
  assert.equal((await get(market, '/api/market?id=nope')).status, 404)
  assert.equal(pacAsked, asked)
})

test('cold and Pacifica failing once: one more try within the request answers, so a 200, not a 503', async () => {
  forgetLastGood()
  pacDown = false
  const asked = pacAsked
  failNext = 1
  const c = await get(candles, '/api/candles?id=pac-SOL&tf=4h')
  assert.deepEqual([c.status, (c.body.candles as unknown[]).length, c.body.stale, failNext, pacAsked - asked], [200, 5, false, 0, 2])
  failNext = 1
  const m = await get(market, '/api/market?id=pac-SOL')
  assert.deepEqual([m.status, (m.body.market as { price: number }).price, failNext], [200, 66.83, 0])
})

test('the routes: once they have an answer, Pacifica down serves it, marked stale', async () => {
  forgetLastGood()
  pacDown = false
  const c = await get(candles, '/api/candles?id=pac-SOL&tf=1h')
  assert.deepEqual([c.status, (c.body.candles as unknown[]).length, c.body.stale], [200, 5, false])
  const m = await get(market, '/api/market?id=pac-SOL')
  assert.deepEqual([m.status, (m.body.market as { price: number }).price, m.body.stale], [200, 66.83, false])
  const all = await get(markets, '/api/markets')
  assert.deepEqual([all.status, (all.body.perps as { symbol: string }[]).map(x => x.symbol), all.body.stale], [200, ['SOL'], false])
  assert.equal((await get(market, '/api/market?id=pac-NOPE')).status, 404)
  const p = await get(prices, '/api/prices?ids=pac-SOL,pac-NOPE,not-a-market,,')
  assert.deepEqual([p.status, Object.keys(p.body.prices as object), (p.body.prices as Record<string, { price: number }>)['pac-SOL'].price, p.body.stale], [200, ['pac-SOL'], 66.83, false])
  assert.deepEqual((await get(prices, '/api/prices')).body.prices, {})
  assert.deepEqual((await get(prices, '/api/prices?ids=pac-NOPE')).body.prices, {})

  // Pacifica goes down, and every cache in the process is old.
  pacDown = true
  later(11 * 60_000)
  const c2 = await get(candles, '/api/candles?id=pac-SOL&tf=1h')
  assert.deepEqual([c2.status, c2.body.candles, c2.body.stale], [200, c.body.candles, true])
  assert.ok(typeof c2.body.asOf === 'number' && (c2.body.asOf as number) <= Math.floor(realNow() / 1000))
  const m2 = await get(market, '/api/market?id=pac-SOL')
  assert.deepEqual([m2.status, (m2.body.market as { price: number }).price, m2.body.stale], [200, 66.83, true])
  const all2 = await get(markets, '/api/markets')
  assert.deepEqual([all2.status, all2.body.stale], [200, true])
  const p2 = await get(prices, '/api/prices?ids=pac-SOL,pac-NOPE,not-a-market,,')
  assert.deepEqual([p2.status, (p2.body.prices as Record<string, { price: number }>)['pac-SOL'].price, p2.body.stale], [200, 66.83, true])
  await settle()

  // Pacifica back: the next look is fresh again.
  pacDown = false
  later(12 * 60_000)
  await get(candles, '/api/candles?id=pac-SOL&tf=1h')
  await settle()
  assert.equal((await get(candles, '/api/candles?id=pac-SOL&tf=1h')).body.stale, false)
  Date.now = realNow
})

test('a failed price fetch leans on the last prices only while they’re seconds old, never an old price as live', async () => {
  const { pacPrices, PRICES_FALLBACK_MS } = await import('../lib/markets/pacifica')
  pacDown = false
  // Past every price kept by the tests above.
  later(20 * 60_000)
  assert.equal((await pacPrices(2_000)).get('SOL')?.mark, 66.83)
  pacDown = true
  later(20 * 60_000 + 5_000)
  assert.equal((await pacPrices(2_000)).get('SOL')?.mark, 66.83)
  later(20 * 60_000 + PRICES_FALLBACK_MS + 1_000)
  await assert.rejects(pacPrices(2_000), /fetch failed/)
  pacDown = false
  Date.now = realNow
})

test('a page arrives with what is already kept, and never waits for the exchange', async () => {
  const { firstLook, candlesServed, marketsServed, marketServed, DEEP, FIRST_CANDLES } = await import('../lib/markets/served')
  const { homeLook } = await import('../lib/example/home')
  const { unpack } = await import('../lib/markets/pack')
  const { forgetCharts } = await import('../lib/markets/charts')
  forgetLastGood()
  forgetCharts()
  Date.now = realNow
  // Nothing kept: the page goes out at once with nothing in it, and what it needs starts loading behind it.
  pacDown = false
  const asked = pacAsked
  assert.deepEqual(firstLook(), { id: 'pac-SOL', listing: null, market: null, candles: null, home: null })
  await Promise.all([marketsServed(), marketServed('pac-SOL'), candlesServed('pac-SOL', '1h', DEEP), candlesServed('pac-SOL', homeLook().tf, DEEP)])
  assert.ok(pacAsked > asked)
  const full = firstLook()
  assert.deepEqual([full.listing?.value.perps[0].id, full.market?.value.price, full.candles?.rows.length, full.home?.rows.length], ['pac-SOL', 66.83, 5, 5])
  // Packed for the way, and the same candles again in the browser, but for what was traded in them.
  const { value: kept } = await candlesServed('pac-SOL', '1h', DEEP)
  assert.deepEqual(unpack(full.candles!), kept.map(c => ({ ...c, v: 0 })))
  // Only the newest of a long list travel with the page.
  assert.ok(FIRST_CANDLES < DEEP)
  // With the exchange down, minutes later: the hour candles are still good to draw, an old price list isn't.
  await settle()
  pacDown = true
  later(2 * 60_000)
  const old = firstLook()
  assert.deepEqual([old.listing, old.market, old.candles?.rows.length], [null, null, 5])
  await settle()
  pacDown = false
  Date.now = realNow
})

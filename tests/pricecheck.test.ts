import { test } from 'node:test'
import assert from 'node:assert/strict'

/**
 * The price check's parts: CoinGecko's price for a market (a "k" market is a thousand coins), kept at most a
 * minute, nothing when CoinGecko can't say within 3 seconds; how far apart the two prices are; what's said
 * when an order is refused. And the addresses that show CoinGecko's numbers to anyone: however often they're asked, its
 * key's calls are kept for the check. The order path itself is tested in tests/real-flow.test.ts. CoinGecko is
 * answered here; nothing leaves this process.
 */

process.env.COINGECKO_API_KEY = 'test-only-not-a-key'
let asked: string[] = []
/** The other two addresses of CoinGecko's asked for, and whether they answer. */
let looks: string[] = []
let works = true
let answer: Record<string, { usd: number }> | 'hang' | 'error' = {}
const DAY = 86_400_000
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  const at = new URL(url)
  if (at.origin !== 'https://pro-api.coingecko.com') throw new Error(`blocked ${url}`)
  if (at.pathname !== '/api/v3/simple/price') {
    looks.push(at.pathname.replace('/api/v3/coins/', ''))
    if (!works) return new Response('{}', { status: 500 })
    if (at.pathname.endsWith('/market_chart')) {
      const from = Math.floor(Date.now() / DAY) * DAY - 365 * DAY
      return new Response(JSON.stringify({ prices: [...Array.from({ length: 366 }, (_, i) => [from + i * DAY, 100 + (i % 2)]), [Date.now(), 7]] }))
    }
    const row = (id: string, rank: number) => ({ id, market_cap_rank: rank, market_cap: 1e9, total_volume: 1e8, price_change_percentage_24h_in_currency: 1.5, price_change_percentage_7d_in_currency: -4, ath_change_percentage: -60 })
    return new Response(JSON.stringify([row('bonk', 90), row('solana', 6)]))
  }
  asked.push(at.searchParams.get('ids') ?? '')
  if (answer === 'error') return new Response('{}', { status: 500 })
  if (answer === 'hang') {
    return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
  }
  return new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } })
}) as typeof fetch

const { spotPrice, forgetSpotPrices, unitsOf } = await import('../lib/coingecko')
const { checkPrice, passes, gapText, refusal, checkStep } = await import('../lib/live/pricecheck')
const { NextRequest } = await import('next/server')
const context = await import('../app/api/market/context/route')
const moves = await import('../app/api/moves/route')
const get = async <T>(route: { GET: (r: InstanceType<typeof NextRequest>) => Promise<Response> }, symbol: string) => (await (await route.GET(new NextRequest(`http://localhost/x?symbol=${encodeURIComponent(symbol)}`))).json()) as T

test('CoinGecko’s price per market unit, kept at most a minute; a "k" market is a thousand coins', async () => {
  forgetSpotPrices()
  asked = []
  answer = { solana: { usd: 66.79 }, bonk: { usd: 0.00002031 } }
  assert.deepEqual(await Promise.all([spotPrice('SOL'), spotPrice('SOL'), spotPrice('BTC')]), [66.79, 66.79, null])
  assert.equal(await spotPrice('SOL'), 66.79)
  assert.equal(unitsOf('kBONK'), 1000)
  assert.equal(unitsOf('KAITO'), 1)
  assert.ok(Math.abs((await spotPrice('kBONK'))! - 0.02031) < 1e-12)
  // One request for all of them, each coin named in it once.
  assert.equal(asked.length, 1)
  assert.equal(asked[0].split(',').filter(x => x === 'bonk').length, 1)
  assert.ok(asked[0].split(',').length > 50)
  // A minute on, it asks again.
  const realNow = Date.now
  Date.now = () => realNow() + 61_000
  try {
    answer = { solana: { usd: 66.9 } }
    assert.equal(await spotPrice('SOL'), 66.9)
    assert.equal(asked.length, 2)
  } finally {
    Date.now = realNow
  }
})

test('no CoinGecko price: no id for the market, an error, no key, or no answer within 3 seconds', async () => {
  forgetSpotPrices()
  answer = 'error'
  assert.equal(await spotPrice('SOL'), null)
  assert.equal((await checkPrice('SOL', 66.83)).result, 'down')
  assert.equal(await spotPrice('NVDA'), null)
  assert.equal((await checkPrice('NVDA', 180)).result, 'none')
  const key = process.env.COINGECKO_API_KEY
  delete process.env.COINGECKO_API_KEY
  assert.equal(await spotPrice('SOL'), null)
  process.env.COINGECKO_API_KEY = key
  answer = 'hang'
  // AbortSignal.timeout's timer doesn't hold the process open (the server always is); this one does.
  const keepAlive = setTimeout(() => {}, 10_000)
  const t = Date.now()
  assert.equal(await spotPrice('SOL'), null)
  clearTimeout(keepAlive)
  assert.ok(Date.now() - t >= 2_900 && Date.now() - t < 4_500)
})

test('anyone may look, as often as they like: a few of CoinGecko’s calls, whatever they ask for', async () => {
  forgetSpotPrices()
  ;[asked, looks, works, answer] = [[], [], true, { solana: { usd: 66.79 }, bonk: { usd: 0.00002 } }]
  type Ctx = { context: { rank: number; price: number | null } | null }
  for (let i = 0; i < 30; i++) {
    const [sol, k, none] = await Promise.all(['SOL', 'kBONK', 'NVDA'].map(s => get<Ctx>(context, s)))
    assert.deepEqual([sol.context!.rank, sol.context!.price, none.context], [6, 66.79, null])
    assert.deepEqual([k.context!.rank, +k.context!.price!.toFixed(5)], [90, 0.02], 'a "k" market has its coin too, a thousand of it')
  }
  assert.deepEqual([asked.length, looks], [1, ['markets']])
  // A name that isn't a market's asks nothing, also one every object has.
  for (const s of ['constructor', '__proto__', 'toString', 'zebra', '']) {
    assert.equal((await get<Ctx>(context, s)).context, null)
    assert.deepEqual(await get(moves, s), { symbol: s, none: true })
  }
  const year = await Promise.all(Array.from({ length: 10 }, () => get<{ days: number; normal: number }>(moves, 'SOL')))
  assert.ok(year.every(y => y.days === 365 && y.normal > 0.0098 && y.normal < 0.0101), 'today isn’t over, so it isn’t in it')
  assert.deepEqual([asked.length, looks], [1, ['markets', 'solana/market_chart']])

  // It stops answering. Each is asked for once, then left alone for a while, and what it said last stands in.
  const realNow = Date.now
  const later = (ms: number) => void (Date.now = () => realNow() + ms)
  try {
    later(13 * 3_600_000)
    ;[asked, looks, works, answer] = [[], [], false, 'error']
    for (let i = 0; i < 20; i++) {
      assert.equal((await get<Ctx>(context, 'SOL')).context, null)
      assert.equal((await get<{ days: number }>(moves, 'SOL')).days, 365)
      assert.deepEqual(await get(moves, 'BTC'), { symbol: 'BTC', error: true })
    }
    assert.deepEqual(looks, ['markets', 'solana/market_chart', 'bitcoin/market_chart'])
    // The price beside it is only asked for with a place to show. An order's check insists each time.
    assert.equal(asked.length, 0)
    assert.equal(await spotPrice('SOL', true), null)
    assert.equal(await spotPrice('SOL', true), null)
    assert.equal(asked.length, 1)
    assert.equal((await checkPrice('SOL', 66.83)).result, 'down')
    answer = { solana: { usd: 66.79 } }
    assert.equal(await spotPrice('SOL', true), null)
    assert.equal((await checkPrice('SOL', 66.83)).result, 'ok')
    assert.equal(asked.length, 3)
    // A minute on, the pages look again too.
    works = true
    later(13 * 3_600_000 + 61_000)
    assert.equal((await get<Ctx>(context, 'SOL')).context!.price, 66.79)
  } finally {
    Date.now = realNow
    works = true
    forgetSpotPrices()
  }
})

test('the check: more than 1% apart refuses every order; without a CoinGecko price only yours go', async () => {
  forgetSpotPrices()
  answer = { solana: { usd: 66.79 } }
  const ok = await checkPrice('SOL', 66.83)
  assert.equal(ok.result, 'ok')
  assert.ok(passes(ok, 'you') && passes(ok, 'agent'))
  assert.deepEqual(checkStep(ok, 'agent', 'long'), { text: 'SOL $66.83 on Nacvik, $66.79 on CoinGecko.', skipped: false })

  const apart = { symbol: 'SOL', pacifica: 66.83, coingecko: 65.9, gap: Math.abs(66.83 - 65.9) / 65.9, result: 'apart' as const }
  assert.ok(!passes(apart, 'you') && !passes(apart, 'agent'))
  assert.equal(refusal(apart), 'Nacvik’s price and CoinGecko’s disagree by 1.4% right now, so this isn’t placed. Try again in a minute.')
  assert.equal(checkStep(apart, 'agent', 'long').text, 'I didn’t place my SOL long: SOL $66.83 on Nacvik, $65.90 on CoinGecko, 1.4% apart.')

  const down = { symbol: 'SOL', pacifica: 66.83, coingecko: null, gap: null, result: 'down' as const }
  assert.ok(passes(down, 'you') && !passes(down, 'agent'))
  assert.deepEqual(checkStep(down, 'you', 'long'), { text: 'SOL $66.83 on Nacvik. CoinGecko didn’t answer, so your order went without the check.', skipped: false })
  const none = { ...down, symbol: 'NVDA', pacifica: 180, result: 'none' as const }
  assert.ok(passes(none, 'you') && !passes(none, 'agent'))
  assert.equal(refusal(none), 'CoinGecko has no price for NVDA, and your agent places real orders only when Nacvik’s price matches CoinGecko’s.')

  // Just over the line reads as over it, never "1.0%".
  assert.equal(gapText(0.0104), '1.04%')
  assert.equal(gapText(0.0146), '1.5%')
  assert.equal(gapText(0.0006), '0.06%')
})

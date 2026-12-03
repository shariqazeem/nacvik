import { test } from 'node:test'
import assert from 'node:assert/strict'

/**
 * The price check's parts: CoinGecko's price for a market (a "k" market is a thousand coins), kept at most a
 * minute, nothing when CoinGecko can't say within 3 seconds; how far apart the two prices are; what's said
 * when an order is refused. The order path itself is tested in tests/real-flow.test.ts. CoinGecko is
 * answered here; nothing leaves this process.
 */

process.env.COINGECKO_API_KEY = 'test-only-not-a-key'
let asked: string[] = []
let answer: Record<string, { usd: number }> | 'hang' | 'error' = {}
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith('https://pro-api.coingecko.com/api/v3/simple/price')) throw new Error(`blocked ${url}`)
  asked.push(new URL(url).searchParams.get('ids') ?? '')
  if (answer === 'error') return new Response('{}', { status: 500 })
  if (answer === 'hang') {
    return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
  }
  return new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } })
}) as typeof fetch

const { spotPrice, forgetSpotPrices, unitsOf } = await import('../lib/coingecko')
const { checkPrice, passes, gapText, refusal, checkStep } = await import('../lib/live/pricecheck')

test('CoinGecko’s price per market unit, kept at most a minute; a "k" market is a thousand coins', async () => {
  forgetSpotPrices()
  asked = []
  answer = { solana: { usd: 66.79 }, bonk: { usd: 0.00002031 } }
  assert.equal(await spotPrice('SOL'), 66.79)
  assert.equal(await spotPrice('SOL'), 66.79)
  assert.deepEqual(asked, ['solana'])
  assert.equal(unitsOf('kBONK'), 1000)
  assert.equal(unitsOf('KAITO'), 1)
  assert.ok(Math.abs((await spotPrice('kBONK'))! - 0.02031) < 1e-12)
  // A minute on, it asks again.
  const realNow = Date.now
  Date.now = () => realNow() + 61_000
  try {
    answer = { solana: { usd: 66.9 } }
    assert.equal(await spotPrice('SOL'), 66.9)
    assert.deepEqual(asked, ['solana', 'bonk', 'solana'])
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

test('the check: more than 1% apart refuses every order; without a CoinGecko price only yours go', async () => {
  forgetSpotPrices()
  answer = { solana: { usd: 66.79 } }
  const ok = await checkPrice('SOL', 66.83)
  assert.equal(ok.result, 'ok')
  assert.ok(passes(ok, 'you') && passes(ok, 'agent'))
  assert.deepEqual(checkStep(ok, 'agent', 'long'), { text: 'SOL $66.83 on Pacifica, $66.79 on CoinGecko.', skipped: false })

  const apart = { symbol: 'SOL', pacifica: 66.83, coingecko: 65.9, gap: Math.abs(66.83 - 65.9) / 65.9, result: 'apart' as const }
  assert.ok(!passes(apart, 'you') && !passes(apart, 'agent'))
  assert.equal(refusal(apart), 'Pacifica’s price and CoinGecko’s disagree by 1.4% right now, so this isn’t placed. Try again in a minute.')
  assert.equal(checkStep(apart, 'agent', 'long').text, 'I didn’t place my SOL long: SOL $66.83 on Pacifica, $65.90 on CoinGecko, 1.4% apart.')

  const down = { symbol: 'SOL', pacifica: 66.83, coingecko: null, gap: null, result: 'down' as const }
  assert.ok(passes(down, 'you') && !passes(down, 'agent'))
  assert.deepEqual(checkStep(down, 'you', 'long'), { text: 'SOL $66.83 on Pacifica. CoinGecko didn’t answer, so your order went without the check.', skipped: false })
  const none = { ...down, symbol: 'NVDA', pacifica: 180, result: 'none' as const }
  assert.ok(passes(none, 'you') && !passes(none, 'agent'))
  assert.equal(refusal(none), 'CoinGecko has no price for NVDA, and your agent places real orders only when Pacifica’s price matches CoinGecko’s.')

  // Just over the line reads as over it, never "1.0%".
  assert.equal(gapText(0.0104), '1.04%')
  assert.equal(gapText(0.0146), '1.5%')
  assert.equal(gapText(0.0006), '0.06%')
})

import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import bs58 from 'bs58'
import { NextRequest } from 'next/server'
import nacl from 'tweetnacl'
import type { Strategy } from '../lib/agent/learn'
import type { Candle } from '../lib/markets/types'

/**
 * The setups your agent comes with (lib/agent/setups.ts, readymade.ts): each trades by its words and by nothing its words
 * don't say, what each did on the last 30 days is kept fresh a little at a time, and picking one gives your agent exactly
 * the strategy whose trades you saw, with nothing asked of Claude. One from an indicator on a chart (chartsetup.ts) goes
 * the same way, tried when somebody looks at it. Nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-setups-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
delete process.env.COINGECKO_API_KEY
after(() => fs.rmSync(dir, { recursive: true, force: true }))
globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`nothing is asked: ${String(input instanceof Request ? input.url : input)}`)
}) as typeof fetch

const { db } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { SETUPS, setupBy, setupOf, thinOf, tradesOf } = await import('../lib/agent/setups')
const { pairsFor, readySetup, setupDeps, setupNow, setupPairs, setupsNow, setupsRound } = await import('../lib/agent/readymade')
const past = await import('../lib/agent/past')
const teach = await import('../lib/agent/teach')
const { givenOf } = await import('../lib/agent/taught')
const { agentOf, relearn } = await import('../lib/agent/trader')
const { practiceFrom } = await import('../lib/agent/pairs')
const { stepsOf } = await import('../lib/agent/steps')
const { hoursOf } = await import('../lib/markets/history')
type SetupView = ReturnType<typeof setupsNow>[number]

const P = (symbol: string, maxLeverage = 50) => ({ id: `pac-${symbol}`, symbol, maxLeverage })
const FIVE = ['BTC', 'ETH', 'SOL', 'HYPE', 'ZEC'].map(s => P(s))

const M15 = 900_000
/** Days of a price that trends and pulls back, to now. */
function candles(seed: number, days = 40): Candle[] {
  let x = seed
  const rnd = () => ((x = (x * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648)
  const end = Math.floor(Date.now() / M15) * M15
  const out: Candle[] = []
  let p = 100
  for (let ts = end - days * 86_400_000; ts <= end; ts += M15) {
    const o = p
    const c = o * (1 + Math.sin(ts / (40 * M15)) * 0.002 + (rnd() - 0.5) * 0.012)
    out.push({ ts, o, h: Math.max(o, c) * (1 + rnd() * 0.004), l: Math.min(o, c) * (1 - rnd() * 0.004), c, v: 1 })
    p = c
  }
  return out
}
const PRICES = Object.fromEntries(FIVE.map((m, i) => [m.symbol, candles(7 + i)]))
const OLDER = Object.fromEntries(FIVE.map((m, i) => [m.symbol, hoursOf(candles(7 + i, 80))]))
let asked: string[] = []
past.pastDeps.candlesOf = async symbol => (asked.push(symbol), { m15: PRICES[symbol], h1: hoursOf(PRICES[symbol]) })
past.pastDeps.older = async symbol => ({ '1h': OLDER[symbol] })
let busy = [...FIVE, P('LIT'), P('XMR')]
setupDeps.busy = async () => busy
/** Every pair there is; WIF's prices are here too, NEW is a day old. */
setupDeps.all = async () => [...FIVE, P('LIT'), P('WIF', 20), P('NEW')]
PRICES.WIF = candles(31)
PRICES.NEW = candles(32, 1)
OLDER.WIF = hoursOf(candles(31, 80))

const real = Date.now
const later = (sec: number) => (Date.now = () => real() + sec * 1000)
const texts = (key: Parameters<typeof readySetup>[0]) => readySetup(key, FIVE).read.rules.filter(r => r.from !== 'basics').map(r => r.text)

test('each trades by its words, and its words say no number it leaves out', () => {
  assert.deepEqual(texts('breakout'), ['Buy when it closes above its 24-hour high, and short when it closes below its 24-hour low.', 'Any pair, the busiest first.', 'Stop 1.5% away, on every trade.', 'Take profit 4% away.'])
  assert.deepEqual(texts('dip'), ['Buy on a dip in an uptrend, and short on a bounce in a downtrend.', 'Stop 1.5% away, on every trade.', 'Take profit 3% away.', 'After a loss, wait 60 minutes.'])
  assert.deepEqual(texts('turn'), ['Buy when RSI turns up from under 30.', 'Stop 2% away, on every trade.', 'Take profit 4% away.', '2 trades a day at most.'])
  assert.deepEqual(texts('averages'), ['Buy when the 9 EMA crosses above the 21 EMA and price is above the 200 EMA, on the 1-hour chart.', 'Stop 1.5% away, on every trade.', 'Take profit 3% away.'])
  assert.deepEqual(texts('level'), ['Buy at a level it has held.', 'Only with the 1-hour trend.', 'Stop 1% away, on every trade.', 'Take profit 3% away.', '2× leverage.'])
  for (const s of SETUPS) {
    const { words, read } = readySetup(s.key, FIVE)
    assert.equal(words, s.words)
    assert.deepEqual(read.leftOut, [], 'it can do all of it')
    assert.deepEqual(read.strategy.markets.map(m => m.symbol), FIVE.map(m => m.symbol), 'the five it was tried on')
    // Every number in its words is a number it trades by.
    const said = read.rules.filter(r => r.from !== 'basics').map(r => r.text).join(' ')
    for (const n of s.words.match(/\d+(\.\d+)?(?=%|×)/g) ?? []) assert.ok(said.includes(n), `${s.name}: ${n}`)
    assert.ok(s.says.length <= 60 && s.name.length <= 14, 'short enough for a row')
  }
  assert.deepEqual([setupBy('dip')?.name, setupBy('nope'), setupBy(undefined), setupOf(SETUPS[2].words)?.key, setupOf(`${SETUPS[2].words} `), setupOf(null)], ['Dip in a trend', null, null, 'turn', null, null])
})

test('one is tried at a time, each once an hour, all on the same pairs, which are picked once a day', async () => {
  assert.deepEqual((await setupPairs()).map(m => m.symbol), FIVE.map(m => m.symbol))
  // Another market is busier an hour later: today's five stay.
  busy = [P('LIT'), ...FIVE]
  const order: (string | null)[] = []
  for (let i = 0; i < 6; i++) order.push(await setupsRound())
  assert.deepEqual(order, [...SETUPS.map(s => s.key), null])
  asked = []
  later(3_000)
  assert.deepEqual([await setupsRound(), asked], [null, []], 'nothing is read before the hour is over')
  later(3_700)
  assert.deepEqual([await setupsRound(), await setupsRound()], ['breakout', 'dip'])
  assert.deepEqual([...new Set(asked)], FIVE.map(m => m.symbol))
  // A day later the list is picked again, and one that came short isn't taken for it.
  later(86_500)
  busy = [P('LIT')]
  assert.deepEqual((await setupPairs()).map(m => m.symbol), FIVE.map(m => m.symbol))
  busy = [...FIVE.slice(0, 4), P('SOL2'), P('LIT')]
  assert.deepEqual((await setupPairs()).map(m => m.symbol), ['BTC', 'ETH', 'SOL', 'HYPE', 'SOL2'])
  db().prepare('UPDATE agent_setups_pairs SET pairs = ?, at = ?').run(JSON.stringify(FIVE), Math.floor(Date.now() / 1000))
})

test('one that can’t be tried keeps what it did, and is tried again after ten minutes', async () => {
  const [candlesOf, error] = [past.pastDeps.candlesOf, console.error]
  later(100_000)
  while (await setupsRound());
  const was = setupsNow()
  assert.ok(was.every(s => s.run && Date.now() / 1000 - s.at! < 60), 'all of them are fresh')
  console.error = () => {}
  past.pastDeps.candlesOf = async () => {
    throw new Error('Pacifica is busy; read later')
  }
  later(104_000)
  assert.equal(await setupsRound(), 'breakout')
  assert.deepEqual(setupsNow().map(s => [s.key, s.run?.pnl, s.at]), was.map(s => [s.key, s.run?.pnl, s.at]), 'the same results stand')
  // The others are tried meanwhile, and this one again ten minutes later.
  assert.equal(await setupsRound(), 'dip')
  ;[past.pastDeps.candlesOf, console.error] = [candlesOf, error]
  later(104_300)
  assert.deepEqual([await setupsRound(), await setupsRound(), await setupsRound(), await setupsRound()], ['turn', 'averages', 'level', null])
  later(104_700)
  assert.deepEqual([await setupsRound(), await setupsRound(), await setupsRound()], ['breakout', 'dip', null])
})

test('what the page gets: all five in their order whatever they made, each trade as the test on past prices had it', async () => {
  const { GET } = await import('../app/api/agent/setups/route')
  const r = await GET(new NextRequest('http://localhost/api/agent/setups'))
  assert.equal(r.headers.get('cache-control'), 'public, max-age=60')
  const { setups } = (await r.json()) as { setups: SetupView[] }
  assert.deepEqual(setups.map(s => s.key), SETUPS.map(s => s.key))
  for (const { key, run } of setups) {
    assert.ok(run && run.trades > 0, key)
    assert.deepEqual(run.markets, FIVE.map(m => m.symbol))
    const list = tradesOf(run)
    // The trade still open at the end isn't one of them.
    assert.ok(list.length === run.trades || list.length === run.trades - 1, `${key}: ${list.length} of ${run.trades}`)
    assert.equal(Math.round(list.reduce((a, t) => a + t.pnl!, 0) * 100) / 100, run.pnl, 'what they made adds up to its result')
    assert.equal(list.filter(t => t.pnl! > 0).length, run.wins)
    assert.ok(list.every((t, i) => i === 0 || t.at <= list[i - 1].at), 'newest first')
  }
  // The same run, before and after it travelled.
  const { strategy: s } = readySetup('breakout', FIVE).read
  const markets = await past.pastMarketsOf(s)
  const full = past.pastDeps.run({ s, markets, to: Date.now(), ...past.pastSize(s) })
  const back = tradesOf(JSON.parse(JSON.stringify(thinOf(full))))
  const shut = full.list.filter(t => t.exitAt != null)
  assert.equal(back.length, shut.length)
  back.forEach((t, i) => {
    const w = shut[i]
    assert.deepEqual([t.symbol, t.side, t.at, t.exitAt, t.how, t.pnl], [w.symbol, w.side, w.at, w.exitAt, w.how, w.pnl])
    for (const k of ['entry', 'stop', 'target', 'exit'] as const) assert.ok(Math.abs(t[k]! / w[k]! - 1) < 1e-6, k)
  })
})

const signedIn = async () => {
  const { COOKIE, newChallenge, verifyChallenge } = await import('../lib/session')
  const kp = nacl.sign.keyPair()
  const w = bs58.encode(kp.publicKey)
  const { nonce, message } = newChallenge(w, 'nacvik.test')
  return { w, cookie: `${COOKIE}=${verifyChallenge(w, nonce, bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey)))}` }
}

test('picking one gives your agent the very strategy whose trades you saw, and asks Claude nothing', async () => {
  Date.now = real
  db().prepare('UPDATE agent_setups_pairs SET at = ?').run(Math.floor(Date.now() / 1000))
  const { w, cookie } = await signedIn()
  const { POST } = await import('../app/api/agent/teach/route')
  const post = async (body: unknown, who = cookie) => {
    const r = await POST(new NextRequest('http://localhost/api/agent/teach', { method: 'POST', headers: { cookie: who, 'content-type': 'application/json' }, body: JSON.stringify(body) }))
    return { status: r.status, ...((await r.json()) as { taught?: { words: string; headline: string; rules: { text: string }[] }; error?: string; run?: unknown }) }
  }
  teach.teachDeps.readWords = async () => assert.fail('nothing has to be read')
  assert.equal((await post({ setup: 'breakout' }, '')).status, 401)
  const no = await post({ setup: 'to the moon' })
  assert.deepEqual([no.status, no.error], [400, 'There’s no setup by that name.'])
  const given = await post({ setup: 'averages' })
  assert.deepEqual([given.status, given.taught?.words, given.taught?.headline], [200, setupBy('averages')!.words, setupBy('averages')!.says])
  const shown = readySetup('averages', FIVE).read
  assert.deepEqual(given.taught?.rules.map(r => r.text), shown.rules.map(r => r.text))
  const s = agentOf(w)!.learned!.strategy!
  const numbers = ({ sides, entry, own, stopPct, targetPct, leverage, marginPct, cooldownMin, maxPerDay, maxMove1h, withTrendOnly, markets }: Strategy) => ({ sides, entry, own, stopPct, targetPct, leverage, marginPct, cooldownMin, maxPerDay, maxMove1h, withTrendOnly, markets })
  assert.deepEqual(numbers(s), numbers(shown.strategy))
  assert.equal(stepsOf(w)[0].text, 'You picked Two averages for me. I practise it now: practice money, live prices. I tell you when I’m ready on it.')
  assert.equal((db().prepare("SELECT text FROM events WHERE wallet = ? AND kind = 'agent_taught'").get(w) as { text: string }).text, 'You picked Two averages for your agent. It practises it now: practice money, live prices.')

  // A minute on: the same one again goes on, and another one starts its practice again.
  const from = practiceFrom(w)
  later(60)
  assert.equal((await post({ setup: 'averages' })).status, 200)
  assert.equal(practiceFrom(w), from)
  await post({ setup: 'level' })
  assert.ok(practiceFrom(w) > from)
  assert.deepEqual([givenOf(w)?.words, agentOf(w)!.learned!.strategy!.leverage], [setupBy('level')!.words, 2])
  assert.deepEqual([agentOf(w)!.learned!.taught?.setup, agentOf(w)!.learned!.taught?.keep], ['level', 'given'])
  Date.now = real
  assert.throws(() => teach.keepStrategy('nobody', 'trades'), /You haven’t given it a strategy yet/)
  await assert.rejects(teach.giveSetup('guest_abc', 'dip'), /Connect your Solana wallet/)
})

/** Now again, and today's five picked just now. */
const today = () => {
  Date.now = real
  db().prepare('UPDATE agent_setups_pairs SET pairs = ?, at = ?').run(JSON.stringify(FIVE), Math.floor(Date.now() / 1000))
}

test('one from a chart is tried on that chart’s pair first, then on the busiest, or on that pair alone', async () => {
  today()
  const of = async (key: Parameters<typeof pairsFor>[0]) => (await pairsFor(key)).map(m => m.symbol)
  assert.deepEqual(await of('breakout'), ['BTC', 'ETH', 'SOL', 'HYPE', 'ZEC'])
  assert.deepEqual(await of('ema21-1h-SOL'), ['SOL', 'BTC', 'ETH', 'HYPE', 'ZEC'])
  // One that isn't among them takes the place of the last, with its own leverage; one there isn't has none at all.
  assert.deepEqual(await of('ema21-1h-WIF'), ['WIF', 'BTC', 'ETH', 'SOL', 'HYPE'])
  assert.equal((await pairsFor('ema21-1h-WIF'))[0].maxLeverage, 20)
  assert.deepEqual(await of('ema21-1h-NOPE'), [])
  assert.deepEqual([await of('ema21-1h-SOL-only'), await of('ema21-1h-WIF-only'), await of('ema21-1h-NOPE-only')], [['SOL'], ['WIF'], []])
})

test('on its own pair alone it’s a result of its own, and your agent trades no other pair by it', async () => {
  today()
  const may = () => true
  try {
    const [any, only] = ['macd-15m-SOL', 'macd-15m-SOL-only'] as const
    const [a, o] = [await setupNow(any, may), await setupNow(only, may)]
    assert.ok(a && a !== 'later' && a.run && o && o !== 'later' && o.run)
    assert.deepEqual([o.key, o.run.markets], [only, ['SOL']])
    assert.ok(o.run.trades > 0 && o.run.trades < a.run.trades)
    const { w, cookie } = await signedIn()
    const { POST } = await import('../app/api/agent/teach/route')
    teach.teachDeps.readWords = async () => assert.fail('nothing has to be read')
    const r = await POST(new NextRequest('http://localhost/api/agent/teach', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ setup: only }) }))
    assert.equal(r.status, 200)
    const s = agentOf(w)!.learned!.strategy!
    assert.deepEqual([s.only, s.markets.map(m => m.symbol), agentOf(w)!.learned!.taught?.setup], [true, ['SOL'], only])
  } finally {
    Date.now = real
  }
})

test('one from a chart is tried when somebody looks, once for everyone who does, and again after an hour', async () => {
  today()
  const run = past.pastDeps.run
  let tries = 0
  const made = () => tries
  past.pastDeps.run = i => (tries++, run(i))
  let leave = 0
  const may = () => (leave++, true)
  try {
    const key = 'ema9x21-1h-SOL' as const
    const [a, b] = await Promise.all([setupNow(key, may), setupNow(key, may)])
    assert.deepEqual(a, b)
    assert.ok(a && a !== 'later' && a.key === key && a.run!.trades > 0 && Date.now() / 1000 - a.at! < 60)
    assert.deepEqual(a.run!.markets, ['SOL', 'BTC', 'ETH', 'HYPE', 'ZEC'])
    assert.deepEqual([made(), leave], [1, 1], 'two at once are one try')
    // The same trades as the strategy it gives you would have made.
    const s = readySetup(key, await pairsFor(key)).read.strategy
    const full = run({ s, markets: await past.pastMarketsOf(s), to: Date.now(), ...past.pastSize(s) })
    assert.deepEqual([full.trades, full.wins, full.pnl], [a.run!.trades, a.run!.wins, a.run!.pnl])
    assert.ok(new Set(full.list.map(t => t.side)).size === 2, 'both sides')
    // Another chart's is another one, and two of them wait for each other.
    let at = 0
    past.pastDeps.run = i => (assert.equal(at++, 0), (tries++, run(i)))
    const candlesOf = past.pastDeps.candlesOf
    past.pastDeps.candlesOf = async symbol => ((at = 0), await new Promise(r => setTimeout(r, 1)), candlesOf(symbol))
    await Promise.all([setupNow('ema9x21-15m-SOL', may), setupNow('rsi14-1h-SOL', may)])
    past.pastDeps.candlesOf = candlesOf
    past.pastDeps.run = i => (tries++, run(i))
    assert.equal(made(), 3)

    // Within the hour it stands, without leave; after it, it's tried again.
    later(3_000)
    assert.deepEqual([await setupNow(key, () => assert.fail('nothing to ask')), made()], [a, 3])
    later(3_700)
    assert.deepEqual([await setupNow(key, () => false), made()], [a, 3], 'without leave the last one stands')
    assert.equal(await setupNow('macd-1h-SOL', () => false), 'later')
    const again = await setupNow(key, may)
    assert.ok(again && again !== 'later' && again.at! > a.at!)
    assert.equal(made(), 4)
    assert.equal(await setupNow('ema21-1h-NOPE', may), null)

    // The five it comes with stay for good; one from a chart nobody looks at goes after two days.
    const kept = () => (db().prepare('SELECT key FROM agent_setups ORDER BY key').all() as { key: string }[]).map(r => r.key)
    assert.ok(kept().includes('ema9x21-15m-SOL'))
    later(3_700 + 2 * 86_400 + 60)
    await setupNow('sma50-1h-SOL', may)
    assert.deepEqual(kept(), [...SETUPS.map(s => s.key), 'sma50-1h-SOL'].sort())
  } finally {
    past.pastDeps.run = run
    Date.now = real
  }
})

test('one from a chart that found nothing names what held it back, as it’s called there', async () => {
  today()
  try {
    // Volume is the same in every candle here, so it's never over its average.
    const [key, left] = ['ema9x21~rsi14~volume-1h-SOL-only', 'ema9x21~rsi14-1h-SOL-only'] as const
    const got = await setupNow(key, () => true)
    assert.ok(got && got !== 'later' && got.run)
    const s = readySetup(left, await pairsFor(left)).read.strategy
    const n = past.pastDeps.run({ s, markets: await past.pastMarketsOf(s), to: Date.now(), ...past.pastSize(s) })
    assert.ok(n.trades > 1)
    assert.deepEqual([got.run.trades, got.run.held], [0, `Without volume it would have found ${n.trades + n.open}.`])
  } finally {
    Date.now = real
  }
})

test('one from a chart that can’t be tried says so, and one that needs older prices waits for them without asking twice', async () => {
  today()
  const [candlesOf, error] = [past.pastDeps.candlesOf, console.error]
  let leave = 0
  const may = () => (leave++, true)
  console.error = () => {}
  past.pastDeps.candlesOf = async () => {
    throw new Error('Pacifica is busy; read later')
  }
  try {
    assert.deepEqual(await setupNow('vwap-1h-SOL', may), { key: 'vwap-1h-SOL', run: null, at: null })
    past.pastDeps.candlesOf = candlesOf
    // Not again at once, by anybody: ten minutes later.
    assert.deepEqual([await setupNow('vwap-1h-SOL', may), leave], [{ key: 'vwap-1h-SOL', run: null, at: null }, 1])
    later(700)
    const got = await setupNow('vwap-1h-SOL', may)
    assert.ok(got && got !== 'later' && got.run)
  } finally {
    ;[past.pastDeps.candlesOf, console.error, Date.now] = [candlesOf, error, real]
  }
  // A 200 EMA on daily candles reads years back: its pages aren't here, and nothing answers in this process.
  leave = 0
  const far = 'ema200-1d-SOL' as const
  assert.deepEqual(await setupNow(far, may), { key: far, run: null, at: null, reading: true })
  assert.deepEqual([await setupNow(far, () => assert.fail('it has leave already')), leave], [{ key: far, run: null, at: null, reading: true }, 1])
})

test('asked for by name: what the page gets, and what it’s told', async () => {
  today()
  const { GET } = await import('../app/api/agent/setups/route')
  const get = async (one: string, ip = '10.0.0.1') => {
    const r = await GET(new NextRequest(`http://localhost/api/agent/setups?one=${encodeURIComponent(one)}`, { headers: { 'x-real-ip': ip, 'x-forwarded-for': ip } }))
    return { status: r.status, cache: r.headers.get('cache-control'), ...((await r.json()) as { setup?: SetupView; error?: string }) }
  }
  const one = await get('bollinger20x2.5-1h-WIF')
  assert.deepEqual([one.status, one.cache, one.setup?.key, one.setup?.run?.markets], [200, 'public, max-age=60', 'bollinger20x2.5-1h-WIF', ['WIF', 'BTC', 'ETH', 'SOL', 'HYPE']])
  const far = await get('ema200-1d-SOL')
  assert.deepEqual([far.status, far.cache, far.setup], [200, 'no-store', { key: 'ema200-1d-SOL', run: null, at: null, reading: true }])
  for (const no of ['', 'dip', 'ema21-1h-NOPE', 'ema21x9-1h-SOL', 'x'.repeat(3_000)]) assert.deepEqual([(await get(no)).status, (await get(no)).error], [404, 'There’s no setup by that name.'], no.slice(0, 20))
  // Sixty tries an hour from one address; what's there already is no try.
  const run = past.pastDeps.run
  past.pastDeps.run = i => ({ ...run({ ...i, markets: i.markets.slice(0, 1) }) })
  try {
    const got: number[] = []
    for (let n = 2; n < 66; n++) got.push((await get(`range${n}-15m-SOL`, '10.0.0.2')).status)
    assert.deepEqual([got.indexOf(429), got.filter(s => s === 200).length], [60, 60])
    assert.equal((await get('range70-15m-SOL', '10.0.0.2')).error, 'That’s a lot of setups for one hour. Try again in a while.')
    assert.deepEqual([(await get('range2-15m-SOL', '10.0.0.2')).status, (await get('range70-15m-SOL', '10.0.0.3')).status], [200, 200])
  } finally {
    past.pastDeps.run = run
  }
})

test('one from a chart, given: its strategy, its name everywhere, and the same one again changes nothing', async () => {
  today()
  const { w, cookie } = await signedIn()
  const { POST } = await import('../app/api/agent/teach/route')
  const post = async (setup: string) => {
    const r = await POST(new NextRequest('http://localhost/api/agent/teach', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ setup }) }))
    return { status: r.status, ...((await r.json()) as { taught?: { words: string; rules: { text: string }[] }; error?: string }) }
  }
  teach.teachDeps.readWords = async () => assert.fail('nothing has to be read')
  const key = 'ema9x21-1h-WIF' as const
  const given = await post(key)
  assert.deepEqual([given.status, given.taught?.words], [200, setupBy(key)!.words])
  const s = agentOf(w)!.learned!.strategy!
  const shown = readySetup(key, await pairsFor(key)).read.strategy
  assert.deepEqual([s.own, s.stopPct, s.targetPct, s.markets, s.only ?? false], [shown.own, 0.015, 0.03, shown.markets, false])
  assert.equal(agentOf(w)!.learned!.taught?.setup, key)
  assert.equal(stepsOf(w)[0].text, 'You picked 9/21 EMA cross for me. I practise it now: practice money, live prices. I tell you when I’m ready on it.')
  const from = practiceFrom(w)
  later(60)
  await post(key)
  assert.equal(practiceFrom(w), from, 'the same one again goes on')
  await post('ema9x21-1h-SOL')
  assert.ok(practiceFrom(w) > from, 'from another chart it’s another one')
  const no = await post('ema9x21-1h-NOPE')
  assert.equal(no.status >= 400, true)
  assert.equal(agentOf(w)!.learned!.taught?.setup, 'ema9x21-1h-SOL')
  Date.now = real
})

test('one with other indicators beside it, given: they’re in its strategy on both sides, and with one fewer it’s another strategy', async () => {
  today()
  const { w, cookie } = await signedIn()
  const { POST } = await import('../app/api/agent/teach/route')
  const post = async (setup: string) => (await POST(new NextRequest('http://localhost/api/agent/teach', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ setup }) }))).status
  teach.teachDeps.readWords = async () => assert.fail('nothing has to be read')
  const key = 'rsi14~ema21x50-1h-SOL-only' as const
  assert.equal(await post(key), 200)
  const l = agentOf(w)!.learned!
  assert.deepEqual([l.strategy!.only, l.strategy!.markets.map(m => m.symbol), l.taught?.setup], [true, ['SOL'], key])
  assert.deepEqual(l.strategy!.own, readySetup(key, await pairsFor(key)).read.strategy.own)
  for (const [side, crosses, stands, at] of [['long', 'crosses-above', 'above', 40], ['short', 'crosses-below', 'below', 60]] as const)
    assert.deepEqual(l.strategy!.own![side]!.map(all => all.map(c => [c.a.of, c.is, typeof c.b === 'number' ? c.b : c.b?.n])), [[['rsi', crosses, at], ['ema', stands, 50]]], side)
  assert.equal(stepsOf(w)[0].text, 'You picked RSI 40/60 + EMA 21/50 for me. I practise it now: practice money, live prices. I tell you when I’m ready on it.')
  const from = practiceFrom(w)
  later(60)
  assert.equal(await post('rsi14-1h-SOL-only'), 200)
  assert.ok(practiceFrom(w) > from, 'its practice counts from here')
  assert.deepEqual([agentOf(w)!.learned!.taught?.setup, agentOf(w)!.learned!.strategy!.own!.long![0].length], ['rsi14-1h-SOL-only', 1])
  Date.now = real
})

test('what your own trades’ strategy did can be seen beside another one, and going back names what you picked', async () => {
  const w = 'SetupsMine111111111111111111111111111111111'
  ensureUser(w)
  const run = teach.teachDeps.test
  let tried: Strategy | null = null
  teach.teachDeps.test = async (_, s) => ((tried = s), null)
  try {
    assert.deepEqual([await teach.testOther(w, 'trades'), await teach.testOther(w, 'theirs')], [null, null])
    assert.equal(tried, null, 'it has none of its own yet')
    const put = db().prepare("INSERT INTO pac_fills (id, wallet, order_id, symbol, side, amount, price, entry, fee, pnl, cause, at) VALUES (?, ?, ?, 'SOL', ?, 2, ?, 70, 0.06, ?, 'normal', ?)")
    const at = Date.now() - 6 * 86_400_000
    for (let i = 0; i < 6; i++) {
      put.run(9000 + i * 2, w, 9000 + i * 2, 'open_long', 70, -0.06, at + i * 40_000_000)
      put.run(9001 + i * 2, w, 9001 + i * 2, 'close_long', i % 3 ? 72 : 69, i % 3 ? 3.94 : -2.06, at + i * 40_000_000 + 1_200_000)
    }
    relearn(w)
    const own = agentOf(w)!.learned!.strategy!
    await teach.giveSetup(w, 'breakout')
    assert.equal(agentOf(w)!.learned!.strategy!.entry, 'breakout')
    assert.deepEqual(await teach.testOther(w, 'trades'), { run: null, says: own.headline ?? null })
    assert.deepEqual([tried!.entry, tried!.sides, tried!.stopPct], [own.entry, own.sides, own.stopPct])
    assert.equal(teach.keepStrategy(w, 'trades'), 'It trades by the strategy from your trades.')
    assert.equal(teach.keepStrategy(w, 'given'), 'It practises Breakout again.')
    assert.equal(teach.keepStrategy(w, 'given'), 'It trades Breakout already.')
    assert.ok(stepsOf(w).some(s => s.text.startsWith('Back to Breakout. I practise it again.')))
  } finally {
    teach.teachDeps.test = run
  }
})

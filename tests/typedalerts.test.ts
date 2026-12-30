import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Alerts on a strategy somebody typed: said every time its rules would go in, on every pair of it, by the look its last 30
 * days were tried with. Set, opened again and taken back through the API, with a wallet and without one. The words are kept
 * for as long as somebody waits for them. The exchange's candles, Claude and the push service are answered here.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-typedalerts-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.SESSION_SECRET = 'test-only-secret-for-typed-alerts'
const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const pub = pair.publicKey.export({ format: 'jwk' })
process.env.VAPID_PUBLIC_KEY = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x!, 'base64url'), Buffer.from(pub.y!, 'base64url')]).toString('base64url')
process.env.VAPID_PRIVATE_KEY = pair.privateKey.export({ format: 'jwk' }).d!
process.env.VAPID_SUBJECT = 'https://nacvik.xyz'
process.env.ANTHROPIC_API_KEY = 'not-a-key'
after(() => fs.rmSync(dir, { recursive: true, force: true }))
globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`blocked ${String(input instanceof Request ? input.url : input)}`)
}) as typeof fetch

const load = async () => ({
  ...(await import('../lib/setupalerts')),
  ...(await import('../lib/typedalerts')),
  ...(await import('../lib/alertplace')),
  chart: await import('../lib/agent/chartsetup'),
  alerts: await import('../lib/alerts'),
  push: await import('../lib/push/notify'),
  history: await import('../lib/markets/history'),
  read: await import('../lib/agent/read'),
  past: await import('../lib/agent/backtest'),
  tries: await import('../lib/agent/past'),
  taught: await import('../lib/agent/taught'),
  teach: await import('../lib/agent/teach'),
  route: await import('../app/api/alerts/route'),
  tryRoute: await import('../app/api/try/route'),
  teachRoute: await import('../app/api/agent/teach/route'),
  pushRoute: await import('../app/api/push/route'),
  session: await import('../lib/session'),
  users: await import('../lib/practice/book'),
  db: (await import('../lib/db')).db(),
  NextRequest: (await import('next/server')).NextRequest,
})
type Kit = Awaited<ReturnType<typeof load>>
let kit: Kit | null = null
const all = async () => (kit ??= await load())

const [M15, H1, DAY] = [900_000, 3_600_000, 86_400_000]
/** Midnight, a few days before now: everything below runs from here on. */
const T0 = Math.floor(Date.now() / DAY) * DAY - 4 * DAY
let seq = 0
const wallet = () => `Typed${++seq}`
const browser = (name = `b${++seq}`) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: Buffer.concat([Buffer.from([4]), crypto.randomBytes(64)]).toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } })
type Out = { title: string; body: string; url: string; at: number; until: number; tag: string | null }
const told = (k: Kit, owner: string) => k.db.prepare("SELECT title, body, url, at, until, tag FROM push_outbox WHERE wallet = ? AND kind = 'alert' ORDER BY at, id").all(owner) as Out[]

// ---- the exchange ----

/** Price at a moment (ms): a wave of forty hours with two quicker ones on it, so every way in comes up now and then. A pair's own begins a little later than the one before. */
const wave = (ts: number, o = 0) => {
  const x = (2 * Math.PI * (ts - T0 - o)) / H1
  return 60 + 3 * Math.sin(x / 40) + 0.8 * Math.sin(x / 7.3) + 0.25 * Math.sin(x / 1.9)
}
/** How much later each pair's own wave begins (ms). */
let later: Record<string, number> = {}
/** Pairs that go up while the others go down. */
let turned = new Set<string>()
const price = (ts: number, symbol: string) => (turned.has(symbol) ? 120 - wave(ts, later[symbol] ?? 0) : wave(ts, later[symbol] ?? 0))
const candle = (symbol: string, ts: number, ms = M15) => {
  const steps = Array.from({ length: 5 }, (_, i) => price(ts + (ms * i) / 4, symbol))
  return { ts, o: steps[0], h: Math.max(...steps), l: Math.min(...steps), c: steps[4], v: 100 }
}
const from = (symbol: string, start: number, end: number, ms: number) => Array.from({ length: Math.ceil((end - start) / ms) }, (_, i) => candle(symbol, Math.ceil(start / ms) * ms + i * ms, ms)).filter(c => c.ts < end)
let asked: string[] = []
/** Pairs whose candles don't come. */
let down = new Set<string>()
/** Pairs whose newest candle isn't shown yet. */
let slow = new Set<string>()
/** No candles kept: for prices that were made up anew. */
const noCandles = (k: Kit) => {
  k.history.forgetHistory()
  for (const t of ['pac_m15', 'pac_m15_upto', 'pac_older', 'pac_older_upto']) if (k.db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(t)) k.db.exec(`DELETE FROM ${t}`)
}
beforeEach(async () => {
  const k = await all()
  k.forgetSetupWatch()
  noCandles(k)
  k.setupTable()
  k.db.exec('DELETE FROM setup_alerts; DELETE FROM typed_setups')
  later = {}
  turned = new Set()
  asked = []
  down = new Set()
  slow = new Set()
  k.history.historyDeps.candles = async (symbol, start, end) => {
    asked.push(symbol)
    if (down.has(symbol)) throw new Error('no answer')
    return from(symbol, start, slow.has(symbol) ? end - M15 : end, M15)
  }
  k.history.historyDeps.older = async (symbol, tf, start, end) => from(symbol, start, end, { '1h': H1, '4h': 4 * H1, '1d': DAY }[tf])
  k.alerts.alertDeps.prices = async () => {
    throw new Error('no price is needed for these')
  }
})

// ---- strategies ----

type Draft = Awaited<ReturnType<Kit['teach']['teachDeps']['readWords']>>
type Cond = Draft['conditions'][number]
const P = (symbol: string, maxLeverage = 20) => ({ id: `pac-${symbol}`, symbol, maxLeverage })
const ALL = [P('SOL'), P('BTC', 50), P('ETH', 50), P('HYPE'), P('ZEC', 10), P('kPEPE', 5)]
const D = (o: Partial<Draft> = {}): Draft => ({ ok: true, ask: '', headline: 'Follow the trend.', entry: 'trend', entryIs: 'what I said', conditions: [], hours: [], days: [], sides: ['long', 'short'], pairs: ['SOL'], trend: 'not said', numbers: [], leftOut: [], ...o })
const val = (of: Cond['a']['of'], candles: Cond['a']['candles'], length = 0): Cond['a'] => ({ of, candles, length, factor: 0, ago: 0 })
const cond = (side: 'long' | 'short', a: Cond['a'], is: Cond['is'], b: Cond['a']): Cond => ({ for: 'going in', side, either: 1, said: 'what I said', a, is, b, times: 1, within: 0, run: 0 })
/** The 9 EMA crossing the 21, both ways. */
const crosses = (candles: Cond['a']['candles']) => [cond('long', val('ema', candles, 9), 'crosses-above', val('ema', candles, 21)), cond('short', val('ema', candles, 9), 'crosses-below', val('ema', candles, 21))]
const CROSS = D({ entry: 'own', headline: 'Trade the 9/21 EMA cross.', conditions: crosses('1h'), numbers: [{ field: 'stopPct', value: 1.5 }] })
const typedBy = (k: Kit, words: string, d: Draft) => {
  const read = k.taught.strategyOf(d, ALL, ALL.slice(0, 5), words)
  return { words, read, strategy: read.strategy }
}
const ready = (k: Kit, owner = wallet()) => (k.push.subscribe(owner, browser()), owner)
/** The engine's look, twenty seconds after each candle from one moment to another. */
async function run(k: Kit, start: number, end: number) {
  let n = 0
  for (let t = start; t <= end; t += M15) n += await k.watchSetups(t + 20_000)
  return n
}

/** What the 30-day test does at one candle alone, with nothing open and nothing lost before it. */
const alone = (k: Kit, s: ReturnType<typeof typedBy>['strategy'], symbol: string) => {
  const m15 = from(symbol, T0 - 20 * DAY, T0 + 4 * DAY, M15)
  const m = { ...ALL.find(p => p.symbol === symbol)!, m15, h1: k.history.hoursOf(m15) }
  return (T: number) => k.past.pastRun({ s, markets: [m], from: T, to: T + M15, marginUsd: 25 / s.leverage, leverage: s.leverage }).list[0] ?? null
}

test('it rings at every candle its 30 days would go in at, with that stop and take profit, and at no other', async () => {
  const k = await all()
  const line = (what: 'stop' | 'take profit', side: 'long' | 'short', of: 'lowest' | 'highest') => ({ what, side, said: 'what I said', at: val(of, '1h', 10), times: 1, beyond: 0, beyondIs: 'not said' as const })
  const kinds: Record<string, Draft> = {
    trend: D(),
    breakout: D({ entry: 'breakout', headline: 'Buy new highs.' }),
    reversal: D({ entry: 'reversal', headline: 'Buy when RSI is under 40.', numbers: [{ field: 'rsi', value: 40 }] }),
    level: D({ entry: 'level', headline: 'Buy at support.' }),
    'a cross': CROSS,
    'a stop under the last low, 2.5% away at most': D({ ...CROSS, conditions: crosses('15m'), lines: [line('stop', 'long', 'lowest'), line('stop', 'short', 'highest')], numbers: [{ field: 'stopPct', value: 2.5 }] }),
    'a take profit at the last high, twice the stop at least': D({ ...CROSS, conditions: crosses('15m'), lines: [line('take profit', 'long', 'highest'), line('take profit', 'short', 'lowest')], numbers: [{ field: 'stopPct', value: 1 }, { field: 'leastR', value: 2 }] }),
    'above an average, both ways': D({ entry: 'own', headline: 'Be with the 21 EMA.', conditions: [cond('long', val('close', '15m'), 'crosses-above', val('ema', '15m', 21)), cond('short', val('close', '15m'), 'crosses-below', val('ema', '15m', 21))] }),
  }
  const n: Record<string, number> = {}
  /** Candles at which its conditions came true, and it would have passed. */
  const passed: Record<string, number> = {}
  for (const [name, d] of Object.entries(kinds)) {
    const x = typedBy(k, name, d)
    const me = ready(k)
    const { key } = k.askTyped(me, x, T0 / 1000)
    await run(k, T0 + M15, T0 + 60 * H1)
    const at = alone(k, x.strategy, 'SOL')
    const should: ReturnType<typeof at>[] = []
    let before = at(T0)
    for (let T = T0 + M15; T <= T0 + 60 * H1; T += M15) {
      const t = at(T)
      if (t && t.side !== before?.side) should.push(t)
      before = t
    }
    const got = told(k, me)
    assert.deepEqual(got.map(g => g.at), should.map(s => s!.at), name)
    for (const [i, g] of got.entries()) {
      const t = should[i]!
      const two = (p: number) => p.toFixed(2)
      assert.equal(g.title, 'Your setup came up on SOL', name)
      assert.equal(g.body, `By your rules: ${t.side} at $${two(price(g.at * 1000, 'SOL'))}, stop $${two(t.stop)}, take profit $${two(t.target)}. ${t.why}`, name)
      assert.ok(g.body.length <= 400 && g.title.length <= 120, name)
      assert.equal(g.url, `/trade?m=pac-SOL&typed=${key}`)
    }
    n[name] = got.length
    if (x.strategy.own?.stop || x.strategy.own?.target) {
      const own = { long: x.strategy.own.long, short: x.strategy.own.short }
      const came = await k.read.cameUp('SOL', own, T0, T0 + 60 * H1 + 20_000)
      passed[name] = came!.came.length - got.length
    }
    k.dropSetup(me, key)
  }
  assert.ok(Object.values(n).every(c => c > 0), `each of them came up: ${JSON.stringify(n)}`)
  assert.ok(Object.values(passed).length === 2 && Object.values(passed).every(c => c > 0), `and where the chart leaves no room for its lines it stays quiet: ${JSON.stringify(passed)}`)
})

// ---- several pairs, and a look that has to wait ----

/** The first candle after a moment at which it comes up on one pair. */
const firstOn = async (k: Kit, x: ReturnType<typeof typedBy>, symbol: string, after = T0) => {
  const got = await k.read.strategyUp(symbol, x.strategy, after, after + 80 * H1 + 20_000)
  return got!.came[0].at
}
const EVERY = (pairs: string[]) => D({ ...CROSS, pairs, headline: 'Trade the 9/21 EMA cross on the 1-hour chart.' })

test('several pairs at one candle are one notice; one that comes up later has a notice of its own', async () => {
  const k = await all()
  const x = typedBy(k, 'trade the 9/21 cross', EVERY(['SOL', 'BTC', 'ETH', 'HYPE']))
  // Three of them move together, and one is some hours behind.
  later = { HYPE: 7 * H1 }
  const C = await firstOn(k, x, 'SOL')
  const me = ready(k)
  const { key, pairs } = k.askTyped(me, x, C / 1000 - 600)
  assert.deepEqual(pairs, ['SOL', 'BTC', 'ETH', 'HYPE'])
  assert.equal(await k.watchSetups(C + 20_000), 1)
  const [one, ...none] = told(k, me)
  const side = (await k.read.strategyUp('SOL', x.strategy, C - M15, C + 20_000))!.came[0].side
  assert.deepEqual([none.length, one.title, one.at * 1000, one.url], [0, 'Your setup came up on SOL, BTC and ETH', C, `/trade?m=pac-SOL&typed=${key}`])
  const at = `$${price(C, 'SOL').toFixed(2)}`
  assert.equal(one.body, `By your rules: SOL ${side} at ${at}, BTC ${side} at ${at} and ETH ${side} at ${at}.`)
  const its = () => k.setupsOf(me).map(a => ('came' in a ? [a.key, a.came.map(c => [c.on, c.at * 1000, c.side]), a.told! * 1000, a.side] : null))
  assert.deepEqual(its(), [[key, ['SOL', 'BTC', 'ETH'].map(on => [on, C, side]), C, side]])
  const next = await firstOn(k, x, 'HYPE', C)
  await run(k, C + M15, next)
  const [last] = told(k, me).slice(-1)
  assert.deepEqual([last.title, last.at * 1000], ['Your setup came up on HYPE', next])
  assert.notEqual(last.tag, one.tag, 'on a phone it stands beside the one on the others, which are still open')
  const [, came, at2] = its()[0]!
  assert.equal(at2, next, 'the list says when it was last')
  const hype = (await k.read.strategyUp('HYPE', x.strategy, next - M15, next + 20_000))!.came[0].side
  assert.deepEqual((came as [string, number, string][]).filter(c => c[0] === 'HYPE'), [['HYPE', next, hype]])
  // On each pair's own chart its own time and side stand, whatever another one did since.
  const { aboutCame } = await import('../components/screens/trade/line')
  const a = k.typedAlert(me, key)!
  const sol = told(k, me).filter(n => / on (SOL|SOL, .*)$/.test(n.title)).at(-1)!
  assert.equal(aboutCame(a, 'HYPE', next / 1000 + 200)!.why, `Going ${hype} by your rules, 3 min ago`)
  assert.equal(aboutCame(a, 'SOL', sol.at + 200)!.why, `Going ${a.came.find(c => c.on === 'SOL')!.side} by your rules, 3 min ago`)
  assert.equal(aboutCame(a, 'ZEC', next / 1000), null)
})

test('one of them long and the other short: each is told by its own side', async () => {
  const k = await all()
  turned = new Set(['BTC'])
  const x = typedBy(k, 'trade the 9/21 cross', EVERY(['SOL', 'BTC']))
  const C = await firstOn(k, x, 'SOL')
  const me = ready(k)
  k.askTyped(me, x, C / 1000 - 600)
  assert.equal(await k.watchSetups(C + 20_000), 1)
  const side = (await k.read.strategyUp('SOL', x.strategy, C - M15, C + 20_000))!.came[0].side
  const against = side === 'long' ? 'short' : 'long'
  assert.equal(told(k, me)[0].body, `By your rules: SOL ${side} at $${price(C, 'SOL').toFixed(2)} and BTC ${against} at $${price(C, 'BTC').toFixed(2)}.`)
  assert.deepEqual(k.typedAlert(me, k.printOf(x))!.came.map(c => [c.on, c.side]), [['SOL', side], ['BTC', against]], 'and kept that way, for the chart of each')
})

test('with a way out of your own it names no take profit: thirty percent away is only a backstop', async () => {
  const k = await all()
  const out = (side: 'long' | 'short', is: 'above' | 'below', at: number): Cond => ({ ...cond(side, val('rsi', '1h', 14), is, val('number', '1h', at)), for: 'leaving' })
  const x = typedBy(k, 'trade the 9/21 cross, close it when RSI is stretched', D({ ...EVERY(['SOL']), conditions: [...crosses('1h'), out('long', 'above', 70), out('short', 'below', 30)] }))
  assert.ok(x.strategy.own!.leave && x.strategy.targetPct === 0.3, JSON.stringify([x.strategy.own!.leave, x.strategy.targetPct]))
  const C = await firstOn(k, x, 'SOL')
  const me = ready(k)
  k.askTyped(me, x, C / 1000 - 600)
  assert.equal(await k.watchSetups(C + 20_000), 1)
  assert.match(told(k, me)[0].body, /^By your rules: (long|short) at \$\d+\.\d\d, stop \$\d+\.\d\d\. (?!.*take profit)/)
})

test('it waits two minutes for every pair’s candles, then says what it has, and the late one by itself', async () => {
  const k = await all()
  const x = typedBy(k, 'trade the 9/21 cross', EVERY(['SOL', 'BTC', 'ETH']))
  const C = await firstOn(k, x, 'SOL')
  const me = ready(k)
  k.askTyped(me, x, C / 1000 - 600)
  k.history.forgetHistory()
  slow = new Set(['BTC'])
  for (const s of [10, 13, 40, 70, 115]) assert.equal(await k.watchSetups(C + s * 1000), 0, `${s} seconds in`)
  assert.equal(await k.watchSetups(C + 121_000), 1)
  assert.deepEqual(told(k, me).map(n => n.title), ['Your setup came up on SOL and ETH'])
  assert.equal(await k.watchSetups(C + 130_000), 0)
  slow = new Set()
  let n = 0
  for (let s = 140; s <= 300; s += 3) n += await k.watchSetups(C + s * 1000)
  assert.equal(n, 1)
  const [both, late] = told(k, me)
  assert.deepEqual([late.title, late.at], ['Your setup came up on BTC', both.at])
  assert.match(late.body, /^By your rules: (long|short) at \$\d+\.\d\d, stop \$\d+\.\d\d, take profit \$\d+\.\d\d\. /)
  assert.notEqual(late.tag, both.tag, 'on a phone it stands beside the first one and doesn’t take its place')
  const [a] = k.setupsOf(me)
  assert.deepEqual('came' in a && a.came.map(c => [c.on, c.at]), ['SOL', 'ETH', 'BTC'].map(on => [on, C / 1000]))
  // And that was all of it, after a restart too.
  k.forgetSetupWatch()
  for (let s = 303; s <= 600; s += 30) assert.equal(await k.watchSetups(C + s * 1000), 0)
})

test('one that reads further back than the candles kept waits for the older ones, and misses nothing meanwhile', async () => {
  const k = await all()
  const far = [cond('long', val('close', '1h'), 'crosses-above', val('ema', '4h', 200)), cond('short', val('close', '1h'), 'crosses-below', val('ema', '4h', 200))]
  const x = typedBy(k, 'trade the 200 EMA on the 4h', D({ entry: 'own', headline: 'Trade the 200 EMA.', conditions: far, numbers: [{ field: 'stopPct', value: 1.5 }] }))
  // They come in their own time, so the first look only asks for them.
  assert.deepEqual((await k.read.strategyUp('SOL', x.strategy, T0, T0 + 20_000))!.came, [])
  await k.history.olderCandles('SOL', ['4h'], T0)
  const C = await firstOn(k, x, 'SOL')
  const me = ready(k)
  k.askTyped(me, x, C / 1000 - 600)
  noCandles(k)
  let here = () => {}
  const wait = new Promise<void>(done => (here = done))
  k.history.historyDeps.older = async (symbol, tf, start, end) => (await wait, from(symbol, start, end, { '1h': H1, '4h': 4 * H1, '1d': DAY }[tf]))
  for (const s of [10, 40, 90, 130, 200]) assert.equal(await k.watchSetups(C + s * 1000), 0, `${s} seconds in`)
  here()
  await new Promise(done => setTimeout(done, 20))
  let n = 0
  for (let s = 203; s <= 300; s += 3) n += await k.watchSetups(C + s * 1000)
  assert.equal(n, 1)
  assert.deepEqual(told(k, me).map(t => t.at * 1000), [C], 'and it says when that was')
})

test('a pair whose candles never come holds up nothing but itself, and isn’t asked for again and again', async () => {
  const k = await all()
  const x = typedBy(k, 'trade the 9/21 cross', EVERY(['SOL', 'BTC']))
  const C = await firstOn(k, x, 'SOL')
  const [me, other] = [ready(k), ready(k)]
  k.askTyped(me, x, C / 1000 - 600)
  // Somebody else's, on an indicator of the pair that's here.
  k.askSetup(other, k.chart.chartBy('ema9x21-1h-SOL')!, C / 1000 - 600)
  k.history.forgetHistory()
  down = new Set(['BTC'])
  asked = []
  const when: [number, number][] = []
  for (let s = 5; s <= 300; s += 3) {
    const n = await k.watchSetups(C + s * 1000)
    if (n) when.push([s, n])
  }
  assert.deepEqual(when.map(w => w[1]), [1, 1])
  assert.ok(when[0][0] <= 10, `the one on an indicator is told at once: ${when[0][0]} s`)
  assert.ok(when[1][0] >= 120 && when[1][0] <= 126, `and the typed one after two minutes: ${when[1][0]} s`)
  assert.deepEqual([told(k, me).map(n => n.title), told(k, other).length], [['Your setup came up on SOL'], 1])
  assert.ok(asked.filter(a => a === 'BTC').length <= 12, `asked for ${asked.filter(a => a === 'BTC').length} times in five minutes`)
  assert.ok(asked.filter(a => a === 'SOL').length <= 2, `and SOL ${asked.filter(a => a === 'SOL').length} times`)
})

test('stopped and started again, it says what came up meanwhile, and nothing twice', async () => {
  const k = await all()
  const x = typedBy(k, 'trade the 9/21 cross', EVERY(['SOL', 'BTC']))
  const C = await firstOn(k, x, 'SOL')
  const [told1, away, late] = [ready(k), ready(k), ready(k)]
  k.askTyped(told1, x, C / 1000 - 7_200)
  assert.equal(await k.watchSetups(C + 20_000), 1)
  k.askTyped(away, x, C / 1000 - 600)
  k.askTyped(late, x, C / 1000 + 300)
  k.forgetSetupWatch()
  assert.equal(await k.watchSetups(C + 40 * 60_000), 1)
  assert.deepEqual([told1, away, late].map(o => told(k, o).length), [1, 1, 0], 'who only asked after that candle hears of the next one')
  assert.equal(told(k, away)[0].at * 1000, C)
  // A day without the engine: that one is no news any more.
  const old = ready(k)
  k.askTyped(old, x, C / 1000 - 600)
  k.forgetSetupWatch()
  await k.watchSetups(C + DAY)
  assert.ok(!told(k, old).some(n => n.at * 1000 === C))
})

test('a crowd is told in one go of the watch, each once', async () => {
  const k = await all()
  const x = typedBy(k, 'trade the 9/21 cross', EVERY(['SOL', 'BTC']))
  const C = await firstOn(k, x, 'SOL')
  const them = Array.from({ length: 430 }, () => ready(k))
  k.db.transaction(() => them.forEach(o => k.askTyped(o, x, C / 1000 - 600)))()
  assert.deepEqual(k.db.prepare('SELECT COUNT(*) AS n FROM typed_setups').get(), { n: 1 }, 'one strategy, however many wait for it')
  assert.equal(await k.watchSetups(C + 20_000), 430)
  assert.ok(them.every(o => told(k, o).length === 1))
})

// ---- setting, opening and taking back ----

type Row = { key: string; told: number | null; side: string | null; says?: string; pairs?: string[]; came?: { on: string; at: number; side: string }[] }
type Got = { status: number; error?: string; alerts?: unknown[]; setups?: Row[]; typed?: string; tried?: { id: string; words: string; headline: string; rules: { key: string; text: string }[]; leftOut: unknown[]; alert: string }; draft?: { id: number; words: string; rules: { key: string; text: string }[]; alert: string } }
const send = async (k: Kit, at: string, route: { POST: (r: never) => Promise<Response> }, body: unknown, who?: string): Promise<Got> => {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': `10.1.0.${++seq % 250}`, ...(who ? { cookie: `${k.session.COOKIE}=${k.session.sessionTokenFor(who)}` } : {}) }
  const r = await route.POST(new k.NextRequest(`http://localhost${at}`, { method: 'POST', body: JSON.stringify(body), headers }) as never)
  return { status: r.status, ...((await r.json()) as object) }
}
const post = (k: Kit, body: unknown, who?: string) => send(k, '/api/alerts', k.route as never, body, who)
const hello = (k: Kit, owner: string) => k.db.prepare("SELECT title, body, url FROM push_outbox WHERE wallet = ? AND kind = 'hello' ORDER BY id DESC").get(owner) as { title: string; body: string; url: string }
const kept = (k: Kit) => (k.db.prepare('SELECT words FROM typed_setups ORDER BY at, words').all() as { words: string }[]).map(r => r.words)
/** What Claude would answer to somebody's words. */
const reads = (k: Kit, d: Draft) => {
  k.teach.teachDeps.pairs = async () => ALL
  k.teach.teachDeps.busy = async () => ALL.slice(0, 5)
  k.teach.teachDeps.readWords = async () => d
}
const WORDS = 'trade the 9/21 ema cross on the 1h, sol and btc only, stop 1.5%'

test('without a wallet: typed, set, told, opened again by that browser alone, taken back, and the words go with it', async () => {
  const k = await all()
  reads(k, EVERY(['SOL', 'BTC']))
  const { tried } = await send(k, '/api/try', k.tryRoute as never, { words: WORDS })
  assert.match(tried!.alert, /^typed\.1h\.[\w-]{16}$/)
  assert.deepEqual(kept(k), [], 'trying it keeps nothing')
  const b = browser()
  const r = await post(k, { action: 'set', typed: tried!.id, subscription: b })
  assert.deepEqual([r.status, r.typed, r.alerts], [200, tried!.alert, []])
  assert.deepEqual(r.setups?.map(s => [s.key, s.says, s.pairs, s.came, s.told]), [[tried!.alert, 'Trade the 9/21 EMA cross on the 1-hour chart.', ['SOL', 'BTC'], [], null]])
  const me = k.push.walletOfEndpoint(b.endpoint)!
  assert.ok(k.alerts.isHere(me))
  assert.deepEqual({ ...hello(k, me) }, { title: 'Your alert is set', body: 'You’ll hear every time your setup comes up on SOL or BTC.', url: `/agent/words?again=${r.typed}` })
  assert.deepEqual(kept(k), [WORDS])
  assert.equal((await post(k, { action: 'set', typed: tried!.id, subscription: b })).setups?.length, 1, 'twice is still one')
  // It comes up.
  const C = await firstOn(k, k.typedOf(r.typed!)!, 'SOL')
  k.db.prepare('UPDATE setup_alerts SET at = ? WHERE owner = ?').run(C / 1000 - 600, me)
  await k.watchSetups(C + 20_000)
  assert.deepEqual(told(k, me).map(n => n.title), ['Your setup came up on SOL and BTC'])
  const [row] = (await post(k, { action: 'list', endpoint: b.endpoint })).setups!
  assert.deepEqual([row.told! * 1000, row.came?.map(c => c.on)], [C, ['SOL', 'BTC']])
  // A tap leads back to it, as if it had just been typed, and its thirty days can be tried again.
  const open = await post(k, { action: 'open', setup: r.typed, endpoint: b.endpoint })
  assert.deepEqual([open.status, open.tried?.words, open.tried?.alert, open.draft], [200, WORDS, r.typed, undefined])
  assert.deepEqual(open.tried!.rules, tried!.rules)
  assert.notEqual(open.tried!.id, tried!.id)
  k.teach.teachDeps.test = async (_, s) => (assert.equal(s.markets.length, 2), null)
  assert.equal((await send(k, '/api/try', k.tryRoute as never, { run: open.tried!.id })).status, 200)
  assert.equal((await post(k, { action: 'set', typed: open.tried!.id, subscription: b })).setups?.length, 1, 'and set again from there it’s the same one')
  // Your words are yours: neither another browser, nor a wallet, nor one that says no name gets to read them.
  const gone = { status: 404, error: 'That alert is over. Type your strategy again to set a new one.' }
  const other = browser()
  await post(k, { action: 'set', setup: 'macd-4h-SOL', subscription: other }).catch(() => null)
  for (const [body, who] of [[{ endpoint: other.endpoint }], [{}], [{}, wallet()], [{ endpoint: b.endpoint }, wallet()]] as [object, string?][]) assert.deepEqual(await post(k, { action: 'open', setup: r.typed, ...body }, who), gone)
  // Taken back.
  assert.deepEqual((await post(k, { action: 'drawn', changes: [{ setup: r.typed }], endpoint: b.endpoint })).setups, [])
  assert.deepEqual(kept(k), [], 'and nothing of it is left here')
  assert.deepEqual(await post(k, { action: 'open', setup: r.typed, endpoint: b.endpoint }), gone)
})

test('with a wallet: on your draft, by your own rules too, and on all your devices', async () => {
  const k = await all()
  reads(k, EVERY(['SOL', 'BTC']))
  const me = wallet()
  k.users.ensureUser(me)
  const read = async () => (await send(k, '/api/agent/teach', k.teachRoute as never, { words: WORDS }, me)).draft!
  const plain = await read()
  await rule(k, me, 'stop-max', 0.01)
  const draft = await read()
  assert.notEqual(draft.alert, plain.alert, 'with your rule on stops it’s another setup')
  assert.ok(k.sameWords(draft.alert as never, plain.alert as never), 'on the same words')
  const b = browser()
  const r = await post(k, { action: 'set', typed: draft.id, subscription: b }, me)
  assert.deepEqual([r.status, r.typed], [200, draft.alert])
  assert.equal(k.typedOf(r.typed!)!.strategy.stopPct, 0.01)
  assert.equal(k.typedOf(r.typed!)!.read.strategy.stopPct, 0.015, 'what was read stays as it was')
  assert.deepEqual({ ...hello(k, me) }, { title: 'Notifications are on', body: 'You’ll hear every time your setup comes up on SOL or BTC, when your agent asks or opens a trade, and when a stop or take profit fills.', url: `/agent/words?again=${r.typed}` })
  // Another draft since: opened from the alert, it's your draft again.
  reads(k, D())
  await read()
  const open = await post(k, { action: 'open', setup: r.typed }, me)
  assert.deepEqual([open.status, open.draft?.words, open.draft?.alert, open.tried], [200, WORDS, r.typed, undefined])
  assert.equal(k.taught.draftOf(me, open.draft!.id)?.words, WORDS)
  // Somebody else's number, and one that's gone.
  const other = wallet()
  k.users.ensureUser(other)
  for (const [id, who] of [[open.draft!.id, other], [draft.id, me]] as [number, string][]) assert.deepEqual(await post(k, { action: 'set', typed: id, subscription: browser() }, who), { status: 400, error: 'Read your words again first: this one is gone.' })
  assert.deepEqual((await post(k, { action: 'off', setup: r.typed }, me)).setups, [])
  assert.deepEqual(kept(k), [])
})

test('a wallet that connects takes it along, words and all', async () => {
  const k = await all()
  reads(k, EVERY(['SOL', 'BTC']))
  const { tried } = await send(k, '/api/try', k.tryRoute as never, { words: WORDS })
  const [b, me] = [browser(), wallet()]
  k.users.ensureUser(me)
  const { typed } = await post(k, { action: 'set', typed: tried!.id, subscription: b })
  assert.equal((await send(k, '/api/push', k.pushRoute as never, { action: 'subscribe', subscription: b }, me)).status, 200)
  assert.deepEqual(k.setupsOf(me).map(a => a.key), [typed])
  const open = await post(k, { action: 'open', setup: typed }, me)
  assert.deepEqual([open.draft?.words, open.draft?.alert], [WORDS, typed])
  assert.equal((await post(k, { action: 'open', setup: typed, endpoint: b.endpoint })).status, 401, 'signed out, that browser’s notices are the wallet’s')
})

test('two who type the same wait for one and the same, and it stays for the other when one stops', async () => {
  const k = await all()
  const x = typedBy(k, WORDS, EVERY(['SOL', 'BTC']))
  const [a, b] = [ready(k), ready(k)]
  const { key } = k.askTyped(a, x)
  assert.equal(k.askTyped(b, x).key, key)
  assert.equal(k.dropSetup(a, key), true)
  assert.equal(k.dropSetup(a, key), false)
  assert.deepEqual([kept(k), k.setupsOf(a).length, k.setupsOf(b).length], [[WORDS], 0, 1])
  k.dropSetup(b, key)
  assert.deepEqual(kept(k), [])
})

test('what makes it another one: anything you’d be shown, and what it waits for. The words have a print of their own', async () => {
  const k = await all()
  const base = typedBy(k, WORDS, EVERY(['SOL', 'BTC']))
  type T = Parameters<typeof k.printOf>[0]
  /** Read otherwise: `read` is what Claude made of it, `o` what your own rules did to that. */
  const print = (o: object = {}, words = WORDS, read: Partial<T['read']> = {}) => k.printOf({ words, read: { ...base.read, ...read }, strategy: { ...base.strategy, ...o } })
  const same = print()
  // However it was put together: read from the database its fields can stand in another order, those of its conditions too.
  const turned = (x: unknown): unknown => (Array.isArray(x) ? x.map(turned) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).reverse().map(([f, v]) => [f, turned(v)])) : x)
  const other = turned(base.strategy) as typeof base.strategy
  assert.notEqual(JSON.stringify(other.own), JSON.stringify(base.strategy.own))
  assert.equal(k.printOf({ words: WORDS, read: { ...base.read, strategy: other }, strategy: other }), same)
  // Your own rules on how much it trades, and when it was read. The busiest pairs change places all day long.
  for (const o of [{ leverage: 2 }, { marginPct: 0.2 }, { maxPerDay: 1 }, { cooldownMin: 15 }, { at: 5 }]) assert.equal(print(o), same, JSON.stringify(o))
  const turnedRound = { ...base.strategy, at: 7, markets: [...base.strategy.markets].reverse() }
  assert.equal(print({ markets: turnedRound.markets }, WORDS, { strategy: turnedRound }), same)
  for (const o of [{ stopPct: 0.02 }, { targetPct: 0.1 }, { withTrendOnly: true }, { sides: ['long'] }, { maxMove1h: 0.01 }, { markets: base.strategy.markets.slice(0, 1) }, { own: { ...base.strategy.own, hours: [{ from: 8, to: 16 }] } }]) assert.notEqual(print(o), same, JSON.stringify(o))
  // Read otherwise, down to the notes about somebody's chart and clock: nobody is shown another's.
  const [first, ...rest] = base.read.rules
  for (const read of [{ rules: [{ ...first, note: 'That’s 13:00 to 21:00 on your clock.' }, ...rest] }, { rules: rest }, { leftOut: [{ what: 'A trailing stop', why: 'It holds one stop.' }] }, { strategy: { ...base.strategy, leverage: 5 } }, { strategy: { ...base.strategy, headline: 'Other words for it.' } }]) {
    const it = print({}, WORDS, read)
    assert.ok(it !== same && k.sameWords(it, same), JSON.stringify(read).slice(0, 80))
  }
  assert.ok(k.sameWords(print({ stopPct: 0.02 }), same), 'read otherwise it’s still the alert on these words')
  assert.ok(!k.sameWords(print({}, `${WORDS}!`), same) && print({}, `${WORDS}!`) !== same, 'nobody’s alert is ever filed under another’s words')
  const loud = print({}, WORDS.toUpperCase())
  assert.ok(k.sameWords(loud, same) && loud !== same, 'a phone’s capital letter makes no second alert, and your words stay as you wrote them')
  assert.ok(!k.sameWords(same, same.replace('.1h.', '.15m.') as typeof same), 'on other candles it’s another one')
  // Its candles are part of its name, so a tap opens the chart at them; with none of its own, the hourly ones.
  assert.deepEqual([same, k.printOf(typedBy(k, 'x', D({ ...CROSS, conditions: crosses('4h') }))), k.printOf(typedBy(k, 'y', D()))].map(k.typedTf), ['1h', '4h', '1h'])
})

test('no other part of the app takes its key for an indicator’s', async () => {
  const k = await all()
  const key = k.printOf(typedBy(k, WORDS, CROSS))
  assert.deepEqual([k.chart.chartBy(key), k.chart.signalBy(key), k.typedKey(key)], [null, null, key])
  for (const no of ['', 'typed.1h.', 'typed.1h.short', 'typed.5m.0123456789abcdef', 'typed.1h.0123456789abcdefg', 'typed.1h.0123456789abcde!', 'ema9x21-1h-SOL', null, 7, { a: 1 }]) assert.equal(k.typedKey(no), null, String(no))
})

test('ten at once, those on indicators among them, and as many different ones as the watch can work out', async () => {
  const k = await all()
  const me = ready(k)
  for (let i = 0; i < 6; i++) k.askSetup(me, k.chart.chartBy(`rsi${10 + i}-1h-SOL`)!)
  const x = (i: number) => typedBy(k, `strategy number ${i}`, EVERY(['SOL']))
  for (let i = 0; i < 4; i++) k.askTyped(me, x(i))
  assert.throws(() => k.askTyped(me, x(4)), /^Error: That’s 10 setups you wait for\. Cancel one on Trade to add another\.$/)
  assert.equal(kept(k).length, 4, 'one that was turned away leaves no words behind')
  assert.throws(() => k.askSetup(me, k.chart.chartBy('rsi16-1h-SOL')!), /That’s 10 setups you wait for\. Cancel one to add another\./)
  assert.equal(k.askTyped(me, x(2)).key, k.printOf(x(2)), 'one you have already is no new one')
  // Everybody's together: those of wallets and those of browsers without one each have their own room.
  const put = k.db.prepare('INSERT INTO setup_alerts (owner, key, at, until) VALUES (?, ?, ?, ?)')
  k.db.transaction(() => Array.from({ length: k.MAX_TYPED - 4 }, (_, i) => put.run(`Many${i}`, `typed.1h.${String(i).padStart(16, '0')}`, 1, 4_000_000_000)))()
  const [late, here] = [ready(k), ready(k, 'here_abc')]
  assert.throws(() => k.askTyped(late, x(9)), /There’s no room for more alerts on typed strategies right now/)
  assert.equal(k.askTyped(late, x(1)).key, k.printOf(x(1)), 'one that’s worked out anyway has room for everybody')
  assert.equal(k.askTyped(here, x(9)).key, k.printOf(x(9)))
})

test('the words go when the last alert on them runs out, or its browser is gone', async () => {
  const k = await all()
  const [me, here] = [ready(k), ready(k, 'here_tidy')]
  k.askTyped(me, typedBy(k, 'the first one', EVERY(['SOL'])))
  k.askTyped(here, typedBy(k, 'the second one', EVERY(['SOL'])))
  assert.deepEqual(kept(k), ['the first one', 'the second one'])
  k.db.prepare('DELETE FROM push_subs WHERE wallet = ?').run(here)
  k.forgetSetupWatch()
  await k.watchSetups()
  assert.deepEqual(kept(k), ['the first one'])
  k.db.prepare('UPDATE setup_alerts SET until = 5 WHERE owner = ?').run(me)
  k.forgetSetupWatch()
  await k.watchSetups()
  assert.deepEqual([kept(k), k.setupsOf(me)], [[], []])
})

test('what it turns away', async () => {
  const k = await all()
  reads(k, EVERY(['SOL']))
  const b = browser()
  assert.deepEqual(await post(k, { action: 'set', typed: 'nothing-like-it', subscription: b }), { status: 400, error: 'Read your words again first: this one is gone.' })
  assert.deepEqual(await post(k, { action: 'set', typed: 12, subscription: b }), { status: 400, error: 'Read your words again first: this one is gone.' }, 'a draft’s number is only its wallet’s to use')
  const { tried } = await send(k, '/api/try', k.tryRoute as never, { words: WORDS })
  assert.deepEqual(await post(k, { action: 'set', typed: tried!.id }), { status: 400, error: 'Turn notifications on first, so it can reach you.' })
  assert.equal(k.push.walletOfEndpoint(b.endpoint), null)
  assert.deepEqual(kept(k), [])
  // By its key alone it can't be set: the key says nothing of what it waits for.
  assert.equal((await post(k, { action: 'set', setup: tried!.alert, subscription: b })).status, 400)
  // A session that ran out: these notices are the wallet's.
  const mine = browser()
  const me = wallet()
  k.push.subscribe(me, mine)
  assert.equal((await post(k, { action: 'set', typed: tried!.id, subscription: mine })).status, 401)
  assert.deepEqual([k.setupsOf(me), kept(k)], [[], []])
  // Pairs that aren't Pacifica's have no candles to wait on.
  const x = typedBy(k, 'x', CROSS)
  assert.throws(() => k.askTyped(me, { ...x, strategy: { ...x.strategy, markets: [{ id: 'cg-solana', symbol: 'SOL', maxLeverage: 1 }] } }), /no pair in it to wait on/)
  assert.deepEqual(kept(k), [])
})

// ---- the same words, read again ----

/** A rule of your own that goes over whatever you type, as one made from a trade does. */
const rule = async (k: Kit, owner: string, key: string, value: number) => {
  const { coached } = await import('../lib/agent/coach')
  // Its table is there once somebody's rules were asked for.
  coached(owner, typedBy(k, 'x', CROSS).strategy, 'practice')
  k.db.prepare("INSERT INTO coach_rules (wallet, key, source, value, text, active, account, at) VALUES (?, ?, 'lesson', ?, 'A rule of mine.', 1, 'real', ?) ON CONFLICT(wallet, key, source) DO UPDATE SET value = excluded.value").run(owner, key, value, Math.floor(Date.now() / 1000))
}
/** With no pair named: the ones that were the busiest that day. */
const onDay = (k: Kit, busy: string[], words = 'trade the 9/21 cross on the 1h') => {
  const read = k.taught.strategyOf(D({ ...CROSS, pairs: [] }), ALL, busy.map(s => ALL.find(p => p.symbol === s)!), words)
  return { words, read, strategy: read.strategy }
}

test('typed again they’re the one alert you have, on the pairs you were shown last', async () => {
  const k = await all()
  const me = ready(k)
  const [first, again, turnedRound] = [onDay(k, ['SOL', 'BTC']), onDay(k, ['ETH', 'SOL']), onDay(k, ['SOL', 'ETH'])]
  const C = await firstOn(k, first, 'SOL')
  k.askTyped(me, first, C / 1000 - 7_200)
  assert.equal(await k.watchSetups(C + 20_000), 1)
  assert.deepEqual(told(k, me).map(n => n.title), ['Your setup came up on SOL and BTC'])
  const { id, at } = k.db.prepare('SELECT id, at FROM setup_alerts WHERE owner = ? AND done IS NULL').get(me) as { id: number; at: number }
  // Some minutes later: today ETH is busier than BTC.
  const now = k.askTyped(me, again, C / 1000 + 200)
  assert.deepEqual(k.setupsOf(me).map(a => a.key), [now.key], 'one, not two')
  assert.notEqual(now.key, k.printOf(first))
  assert.deepEqual([now.pairs, now.told, now.came.map(c => c.on)], [['ETH', 'SOL'], C / 1000, ['SOL']], 'and it knows what it said')
  assert.deepEqual(k.db.prepare('SELECT id, until FROM setup_alerts WHERE owner = ? AND done IS NULL').all(me).map(r => (r as { id: number }).id), [id], 'the same one, so a notice of it still leads there')
  assert.deepEqual(kept(k), ['trade the 9/21 cross on the 1h'], 'nothing is left of the reading before')
  // SOL isn't said twice, and the new pair begins with the newest candle: it came up there as well.
  assert.equal(await k.watchSetups(C + 230_000), 1)
  assert.deepEqual(told(k, me).slice(1).map(n => [n.title, n.at * 1000]), [['Your setup came up on ETH', C]])
  assert.equal(k.askTyped(me, turnedRound, C / 1000 + 300).key, now.key, 'the busiest in another order are the same pairs')
  // An hour later that candle is no news for a pair that joins then.
  k.askTyped(me, onDay(k, ['SOL', 'HYPE']), C / 1000 + 3_000)
  assert.equal(await k.watchSetups(C + 3_020_000), 0)
  assert.ok(at < C / 1000)
})

test('a tap on yesterday’s notice, and a cancel from a page that’s still open, mean the one on those words', async () => {
  const k = await all()
  const me = ready(k)
  const [first, again] = [onDay(k, ['SOL', 'BTC']), onDay(k, ['ETH', 'SOL'])]
  const old = k.askTyped(me, first).key
  const is = k.askTyped(me, again).key
  k.users.ensureUser(me)
  const open = await post(k, { action: 'open', setup: old }, me)
  assert.deepEqual([open.status, open.draft?.words, open.draft?.alert], [200, first.words, is])
  assert.deepEqual((await post(k, { action: 'off', setup: old }, me)).setups, [])
  assert.deepEqual(kept(k), [])
  // The same without a wallet.
  const b = browser()
  k.push.subscribe('here_words', b)
  k.askTyped('here_words', first)
  k.askTyped('here_words', again)
  assert.deepEqual([(await post(k, { action: 'open', setup: old, endpoint: b.endpoint })).tried?.alert], [is])
  assert.deepEqual((await post(k, { action: 'drawn', changes: [{ setup: old }], endpoint: b.endpoint })).setups, [])
})

test('a wallet that has one on the same words already keeps that one alone', async () => {
  const k = await all()
  const me = ready(k)
  k.users.ensureUser(me)
  const [first, again] = [onDay(k, ['SOL', 'BTC']), onDay(k, ['ETH', 'SOL'])]
  const { key } = k.askTyped(me, first)
  const b = browser()
  k.push.subscribe('here_twice', b)
  k.askTyped('here_twice', again)
  k.askTyped('here_twice', typedBy(k, 'something else', CROSS))
  assert.equal((await send(k, '/api/push', k.pushRoute as never, { action: 'subscribe', subscription: b }, me)).status, 200)
  assert.deepEqual(k.setupsOf(me).map(a => ('says' in a ? a.key : null)), [key, k.printOf(typedBy(k, 'something else', CROSS))])
  assert.deepEqual([k.setupsOf('here_twice'), kept(k).length], [[], 2], 'and the other reading isn’t kept for nobody')
})

test('a page that reads your words anew says so, and what it shows is what rings', async () => {
  const k = await all()
  k.teach.teachDeps.pairs = async () => ALL
  k.teach.teachDeps.busy = async () => ALL.slice(0, 2)
  k.teach.teachDeps.readWords = async () => D({ ...CROSS, pairs: [] })
  const words = 'trade the 9/21 cross on the 1h, any pair'
  const read = async (busy: string[]) => {
    k.teach.teachDeps.busy = async () => busy.map(s => ALL.find(p => p.symbol === s)!)
    return (await send(k, '/api/try', k.tryRoute as never, { words })).tried!
  }
  const [b, other] = [browser(), browser()]
  const first = await read(['SOL', 'BTC'])
  assert.deepEqual((await post(k, { action: 'follow', typed: first.id, endpoint: b.endpoint })).setups, [], 'by itself it sets nothing')
  assert.deepEqual(kept(k), [])
  await post(k, { action: 'set', typed: first.id, subscription: b })
  await post(k, { action: 'set', typed: first.id, subscription: other })
  const today = await read(['ETH', 'BTC'])
  assert.notEqual(today.alert, first.alert)
  const r = await post(k, { action: 'follow', typed: today.id, endpoint: b.endpoint })
  assert.deepEqual([r.status, r.typed, r.setups?.map(s => [s.key, s.pairs])], [200, today.alert, [[today.alert, ['ETH', 'BTC']]]])
  assert.deepEqual((await post(k, { action: 'list', endpoint: other.endpoint })).setups?.map(s => s.key), [first.alert], 'somebody else’s stays as it is')
  assert.equal(kept(k).length, 2)
  assert.equal((await post(k, { action: 'follow', typed: 'gone', endpoint: b.endpoint })).status, 400)
  // Nor does a page set one on other words of a browser that's known already.
  const more = (await send(k, '/api/try', k.tryRoute as never, { words: `${words}, please` })).tried!
  const still = await post(k, { action: 'follow', typed: more.id, endpoint: b.endpoint })
  assert.deepEqual([still.typed, still.setups?.map(s => s.key)], [undefined, [today.alert]])
  assert.equal(kept(k).length, 2)
  assert.deepEqual((await post(k, { action: 'follow', typed: today.id })).setups, [], 'nobody asked')
})

test('you change your words: the alert goes along in one step, also when you have ten', async () => {
  const k = await all()
  const me = ready(k)
  k.users.ensureUser(me)
  const say = async (words: string, d: Draft) => {
    reads(k, d)
    return (await send(k, '/api/agent/teach', k.teachRoute as never, { words }, me)).draft!
  }
  for (let i = 0; i < 9; i++) k.askSetup(me, k.chart.chartBy(`rsi${10 + i}-1h-SOL`)!)
  const before = await say('trade the 9/21 cross, stop 1.5%', EVERY(['SOL']))
  await post(k, { action: 'set', typed: before.id }, me)
  const now = await say('trade the 9/21 cross, stop 2%', D({ ...EVERY(['SOL']), numbers: [{ field: 'stopPct', value: 2 }] }))
  assert.match((await post(k, { action: 'set', typed: now.id }, me)).error!, /That’s 10 setups/)
  assert.ok(k.typedAlert(me, before.alert as never), 'turned away, the one before is still on')
  assert.match((await post(k, { action: 'set', typed: 1e9, instead: before.alert }, me)).error!, /this one is gone/)
  assert.ok(k.typedAlert(me, before.alert as never))
  const r = await post(k, { action: 'set', typed: now.id, instead: before.alert }, me)
  assert.deepEqual([r.status, r.typed, r.setups?.length], [200, now.alert, 10])
  assert.equal(k.typedAlert(me, before.alert as never), null)
  assert.deepEqual(kept(k), ['trade the 9/21 cross, stop 2%'])
})

test('a rule of your own made later goes over it from the next candle on, and what you’re shown stays what rings', async () => {
  const k = await all()
  const [me, other] = [ready(k), ready(k)]
  k.users.ensureUser(me)
  const x = typedBy(k, WORDS, EVERY(['SOL']))
  const C = await firstOn(k, x, 'SOL')
  const next = await firstOn(k, x, 'SOL', C)
  for (const o of [me, other]) k.askTyped(o, x, C / 1000 - 600)
  await run(k, C, C + M15)
  await rule(k, me, 'stop-max', 0.01)
  await run(k, C + 2 * M15, next)
  const stop = (n: Out) => Number(/stop \$([\d.]+)/.exec(n.body)![1]) / Number(/ at \$([\d.]+)/.exec(n.body)![1]) - 1
  const stops = (o: string) => told(k, o).map(n => Math.abs(stop(n)).toFixed(3))
  assert.deepEqual([stops(me), stops(other)], [['0.015', '0.010'], ['0.015', '0.015']])
  assert.deepEqual(told(k, me).map(n => n.at * 1000), [C, next], 'nothing twice')
  // Opened from the first notice, it shows your rules as they are now, and it stays with what it showed.
  const old = k.printOf(x)
  const open = await post(k, { action: 'open', setup: old }, me)
  const its = () => k.setupsOf(me).map(a => a.key)
  assert.deepEqual([[open.draft!.alert], k.typedAlert(me, old)!.pairs], [its(), ['SOL']])
  assert.match(open.draft!.rules.find(r => r.key === 'stop')!.text, /1%/)
  await run(k, next + M15, next + 3 * M15)
  assert.deepEqual(its(), [open.draft!.alert])
  assert.deepEqual(k.setupsOf(other).map(a => a.key), [old], 'and nobody else’s changed')
})

test('a rule you made before you typed it steps aside for your newest word, in the alert as on the page', async () => {
  const k = await all()
  const { setRule } = await import('../lib/agent/coach')
  const me = ready(k)
  k.users.ensureUser(me)
  const t = Math.floor(Date.now() / 1000)
  setRule(me, 'trend', true)
  k.db.prepare('UPDATE coach_rules SET at = ? WHERE wallet = ?').run(t - 500, me)
  const x = typedBy(k, WORDS, EVERY(['SOL']))
  // Typed at that moment: before the rule, and after it.
  const typedAt = (at: number) => k.byYourRules(me, x.words, { ...x.read, strategy: { ...x.strategy, at } })
  const [before, after] = [typedAt(t - 900), typedAt(t - 100)]
  assert.deepEqual([before.strategy.withTrendOnly, after.strategy.withTrendOnly], [true, false])
  for (const is of [before, after]) {
    k.forgetSetupWatch()
    const { key } = k.askTyped(me, is, t - 50)
    assert.equal(key, k.printOf(is))
    await k.watchSetups(Date.now())
    assert.deepEqual(k.setupsOf(me).map(a => a.key), [key], 'the engine lays the same rules over it as the page')
  }
  // Opened from a notice of the one with that rule in it, it's read as of now. The rule is older than that, and what you're shown is what rings from here on.
  k.askTyped(me, before, t - 40)
  assert.deepEqual(k.setupsOf(me).map(a => a.key), [k.printOf(before)])
  const open = await post(k, { action: 'open', setup: k.printOf(before) }, me)
  assert.equal(open.draft!.alert, k.printOf(after))
  assert.deepEqual(k.setupsOf(me).map(a => a.key), [open.draft!.alert])
})

test('typed again a moment after a rule of yours, it goes by your words from then on too', async () => {
  const k = await all()
  const { setRule } = await import('../lib/agent/coach')
  const me = ready(k)
  k.users.ensureUser(me)
  const t = Math.floor(Date.now() / 1000)
  const x = typedBy(k, WORDS, EVERY(['SOL']))
  const typedAt = (at: number) => k.byYourRules(me, x.words, { ...x.read, strategy: { ...x.strategy, at } })
  // Set, then a rule against it, then typed again, all of it before the engine's next look.
  const { key } = k.askTyped(me, typedAt(t - 300), t - 300)
  setRule(me, 'trend', true)
  k.db.prepare('UPDATE coach_rules SET at = ? WHERE wallet = ?').run(t - 200, me)
  const again = typedAt(t - 100)
  assert.equal(k.printOf(again), key)
  assert.equal(k.followTyped(me, again, t - 100)!.key, key)
  k.forgetSetupWatch()
  await k.watchSetups(Date.now())
  assert.deepEqual(k.setupsOf(me).map(a => a.key), [key], 'what the page showed last')
})

test('your sign-in has run out: the notices of your wallet still come here, and say whose they are', async () => {
  const k = await all()
  const [me, b] = [wallet(), browser()]
  k.users.ensureUser(me)
  k.push.subscribe(me, b)
  const { key } = k.askTyped(me, typedBy(k, WORDS, EVERY(['SOL'])))
  const gone = await post(k, { action: 'open', setup: key, endpoint: b.endpoint })
  assert.deepEqual([gone.status, gone.error, gone.tried], [401, 'This alert is your wallet’s. Connect it, and your setup opens.', undefined])
  // Not to another browser, and not once it's over.
  assert.equal((await post(k, { action: 'open', setup: key, endpoint: browser().endpoint })).status, 404)
  assert.equal((await post(k, { action: 'open', setup: key }, me)).draft!.words, WORDS)
  k.dropSetup(me, key)
  assert.equal((await post(k, { action: 'open', setup: key, endpoint: b.endpoint })).status, 404)
})

test('a pair whose candle comes late is told, whatever the others have said since, a restart or not', async () => {
  const k = await all()
  const x = typedBy(k, 'trade the 9/21 cross', EVERY(['SOL', 'BTC']))
  const real = k.setupDeps.strategyUp
  const C = T0 + 8 * H1
  const up = (at: number, side: 'long' | 'short' = 'long') => ({ at, side, price: 60, stop: 59, target: 62, why: 'It crossed.' })
  /** What each pair shows, candle by candle. */
  let here: Record<string, ReturnType<typeof up>[] | null> = {}
  k.setupDeps.strategyUp = (async (on: string, _s: unknown, after: number, now: number) => {
    if (!here[on]) throw new Error('no candles')
    return { upto: k.history.formingAt(now), came: here[on]!.filter(c => c.at > after && c.at <= now) }
  }) as typeof real
  try {
    for (const restart of [false, true]) {
      k.forgetSetupWatch()
      const me = ready(k)
      k.askTyped(me, x, C / 1000 - 600)
      here = { SOL: [up(C)], BTC: null }
      for (const s of [20, 130]) await k.watchSetups(C + s * 1000)
      if (restart) k.forgetSetupWatch()
      here = { SOL: [up(C), up(C + M15, 'short')], BTC: null }
      for (const s of [20, 130]) await k.watchSetups(C + M15 + s * 1000)
      if (restart) k.forgetSetupWatch()
      here.BTC = [up(C), up(C + M15)]
      for (const s of [170, 180, 300]) await k.watchSetups(C + M15 + s * 1000)
      const said = told(k, me).map(n => [n.title.replace('Your setup came up on ', ''), (n.at * 1000 - C) / M15])
      assert.deepEqual(said.sort(), [['BTC', 0], ['BTC', 1], ['SOL', 0], ['SOL', 1]], restart ? 'restarted' : 'running on')
      const a = k.typedAlert(me, k.printOf(x))!
      assert.deepEqual(a.came.map(c => [c.on, c.side]).sort(), [['BTC', 'long'], ['SOL', 'short']])
      assert.equal(a.told, (C + M15) / 1000)
      k.dropSetup(me, a.key)
    }
    // One that only has the older candle to tell of doesn't make the newest one older.
    k.forgetSetupWatch()
    const me = ready(k)
    k.askTyped(me, x, C / 1000 - 600)
    here = { SOL: [up(C + M15, 'short')], BTC: null }
    for (const s of [20, 130]) await k.watchSetups(C + s * 1000)
    for (const s of [20, 130]) await k.watchSetups(C + M15 + s * 1000)
    here.BTC = [up(C)]
    for (const s of [170, 180, 300]) await k.watchSetups(C + M15 + s * 1000)
    const a = k.typedAlert(me, k.printOf(x))!
    assert.deepEqual(told(k, me).map(n => (n.at * 1000 - C) / M15).sort(), [0, 1])
    assert.deepEqual([a.told, a.side], [(C + M15) / 1000, 'short'])
  } finally {
    k.setupDeps.strategyUp = real
  }
})

test('who types the same words by another clock has notes of their own', async () => {
  const k = await all()
  const words = 'buy the 9/21 cross, london session only'
  const d = D({ ...CROSS, hours: [8, 16] })
  const by = (ahead: number) => {
    const read = k.taught.strategyOf(d, ALL, ALL.slice(0, 5), words, { ahead })
    return { words, read, strategy: read.strategy }
  }
  const [a, b] = [ready(k), ready(k)]
  const [one, two] = [k.askTyped(a, by(300)), k.askTyped(b, by(-300))]
  const note = (key: string) => k.typedOf(key)!.read.rules.find(r => r.key === 'hours')?.note
  assert.ok(note(one.key) && note(two.key), JSON.stringify(k.typedOf(one.key)!.read.rules))
  assert.notEqual(note(one.key), note(two.key))
})

test('where it waits is said by name', async () => {
  const { onPairs } = await import('../lib/agent/often')
  assert.deepEqual([['SOL'], ['SOL', 'BTC'], ['SOL', 'BTC', 'ETH', 'HYPE', 'ZEC'], ['SOL', 'BTC', 'ETH', 'HYPE', 'ZEC', 'XRP']].map(onPairs), ['on SOL', 'on SOL or BTC', 'on SOL, BTC, ETH, HYPE or ZEC', 'on any of its 6 pairs'])
})

// ---- how often, and what the pages say ----

test('how often it comes up is how often it would have rung', async () => {
  const k = await all()
  const { oftenWords } = await import('../lib/agent/often')
  const pairs = ['SOL', 'BTC']
  const cases: [string, Draft, number][] = [
    ['a cross on two pairs', EVERY(pairs), 5],
    ['a dip in the trend', D({ pairs }), 5],
    ['new highs, on both at once', D({ pairs, entry: 'breakout', headline: 'Buy new highs.' }), 0],
    ['a level, hours apart', D({ pairs, entry: 'level', headline: 'Buy at support.' }), 5],
  ]
  let [twice, together] = [0, 0]
  for (const [name, d, hours] of cases) {
    later = { BTC: hours * H1 }
    noCandles(k)
    const x = typedBy(k, name, d)
    const me = ready(k)
    k.askTyped(me, x, T0 / 1000)
    k.db.prepare('UPDATE setup_alerts SET until = 4000000000 WHERE owner = ?').run(me)
    await run(k, T0 + M15, T0 + 3 * DAY)
    const m15 = (s: string) => from(s, T0 - 20 * DAY, T0 + 3 * DAY, M15)
    const markets = ['SOL', 'BTC'].map(s => ({ ...ALL.find(p => p.symbol === s)!, m15: m15(s), h1: k.history.hoursOf(m15(s)) }))
    // Three days of it: so many looks that it has to keep to those.
    const times = await k.past.timesUp({ s: x.strategy, markets, to: T0 + 3 * DAY }, 3 * 96 * 2)
    if (x.strategy.entry === 'own') {
      // Conditions of your own are a moment, so all of its days are cheap to look through.
      assert.equal(times!.days, 21, 'twenty-three days of prices, less the two a first look reads')
      const since = await k.read.strategyUp('SOL', x.strategy, T0 - 18 * DAY, T0 + 3 * DAY + 20_000)
      const other = await k.read.strategyUp('BTC', x.strategy, T0 - 18 * DAY, T0 + 3 * DAY + 20_000)
      assert.equal(times!.n, new Set([...since!.came, ...other!.came].map(c => c.at)).size)
    } else {
      assert.deepEqual(times, { n: told(k, me).length, days: 3 }, name)
      const goes = pairs.map(s => alone(k, x.strategy, s))
      for (let T = T0 + M15; T < T0 + 3 * DAY; T += M15) {
        const [sol, btc] = goes.map(g => g(T))
        if (sol && goes[0](T - M15)?.side === sol.side) twice++
        if (sol && btc) together++
      }
    }
    k.dropSetup(me, k.printOf(x))
  }
  assert.ok(twice > 0 && together > 0, 'it stood on for a candle more, and both pairs had it at once: each of those counts as one')
  // Only what you're looking at says so: it's as long a look as the thirty days themselves.
  const s = typedBy(k, 'x', CROSS).strategy
  const [plain, said] = [await k.tries.tryStrategy('', s), await k.tries.tryStrategy('', s, { times: true })]
  assert.equal(plain!.times, undefined)
  assert.ok(said!.times!.days === 30 && said!.times!.n >= said!.list.length, `${JSON.stringify(said!.times)}, and ${said!.list.length} trades`)
  assert.equal(await k.past.timesUp({ s: typedBy(k, 'x', CROSS).strategy, markets: [], to: T0 }), null)
  const says: [number, number, string | null][] = [
    [0, 30, null],
    [1, 30, 'once in the last 30 days'],
    [2, 30, 'twice in the last 30 days'],
    [6, 30, '6 times in the last 30 days'],
    [7, 30, 'about twice a week'],
    [13, 30, 'about 3 times a week'],
    [24, 30, 'about once a day'],
    [60, 30, 'about twice a day'],
    [416, 30, 'about 14 times a day'],
    [345, 10, 'about 35 times a day'],
    [1528, 30, 'about 50 times a day'],
    [3, 0, null],
  ]
  for (const [n, days, words] of says) assert.equal(oftenWords({ n, days }), words, `${n} in ${days}`)
  // Under a button's words there's room for so much, on a phone 360 wide: about 38 letters.
  assert.deepEqual([1, 2, 6, 7, 60].map(n => oftenWords({ n, days: 30 }, true)), ['once in 30 days', 'twice in 30 days', '6 times in 30 days', 'about twice a week', 'about twice a day'])
  for (const days of [1, 7, 30, 38]) for (let n = 1; n <= 96 * days; n++) assert.ok(`${oftenWords({ n, days }, true)}, no wallet needed`.length <= 38, `${n} in ${days}: ${oftenWords({ n, days }, true)}`)
})

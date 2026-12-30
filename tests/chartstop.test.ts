import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Candle } from '../lib/markets/types'
import type { Strategy } from '../lib/agent/learn'
import { changesOf, changeWords, withChange } from '../lib/agent/adapt'
import { pastRun } from '../lib/agent/backtest'
import { linesFor, nearestStop, percentStop, percentTarget, withEnds, type Lines } from '../lib/agent/chartstop'
import { waitsFor } from '../lib/agent/decide'
import { cleanEdit, driftOf, editOf, sameEdit, startsOver } from '../lib/agent/edit'
import { movedIn, SAYS } from '../lib/agent/lines'
import { waitOf } from '../lib/agent/nearest'
import { diffRules } from '../lib/agent/proven'
import { skillsFrom } from '../lib/agent/skills'
import type { MarketRead } from '../lib/agent/market-read'
import { across, endsOn, ownSig, placeProblemOf, placeWords, type Own, type OwnStop, type OwnTarget, type OwnTf, type OwnValue } from '../lib/agent/own'
import { olderFor, ownAt, readerOf } from '../lib/agent/ownread'
import { heldBack } from '../lib/agent/without'
import { asTraded, followed, laidOver, nameOf, safer, sayOf, valuesOf } from '../components/screens/rules/rules'
import { toldOf } from '../components/screens/public/rules'

/**
 * A stop or a take profit the chart sets: "under the last low", "1.5 ATR away", "at resistance". Past prices, practice and
 * real money ask the same function where they stand; here what it answers is worked out from the candles themselves.
 */

const M15 = 900_000
const H1 = 3_600_000
const end = Date.UTC(2026, 11, 28)
/** 38 days of a price that wanders, with wicks. */
const m15: Candle[] = (() => {
  let [seed, p] = [7, 100]
  const rnd = () => ((seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647)
  return Array.from({ length: 38 * 96 }, (_, i) => {
    const o = p
    p = Math.max(20, p * (1 + (rnd() - 0.5) * 0.012))
    return { ts: end - (38 * 96 - i) * M15, o, h: Math.max(o, p) * (1 + rnd() * 0.003), l: Math.min(o, p) * (1 - rnd() * 0.003), c: p, v: 100 }
  })
})()
const by = (n: number): Candle[] =>
  Array.from({ length: Math.floor(m15.length / n) }, (_, k) => {
    const q = m15.slice(k * n, k * n + n)
    return { ts: q[0].ts, o: q[0].o, h: Math.max(...q.map(c => c.h)), l: Math.min(...q.map(c => c.l)), c: q[n - 1].c, v: 100 * n }
  })
const h1 = by(4)
const read = readerOf(m15)
const v = (of: OwnValue['of'], tf: OwnTf = '1h', more: Partial<OwnValue> = {}): OwnValue => ({ of, tf, ...more })
const close = (n: number): Own['long'] => [[{ a: v('close', '15m'), is: 'crosses-above', b: { of: 'number', tf: '15m', n } }]]
/** Twenty moments: none on the hour among the first, all of them later. */
const moments = Array.from({ length: 20 }, (_, k) => end - (k * 37 + 1) * M15)
const near = (a: number, b: number, what?: string) => assert.ok(Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b)), `${what ?? ''} ${a} is not ${b}`)
const priceAt = (stop: OwnStop, side: 'long' | 'short', T: number) => ((x: ReturnType<typeof read.placeNow>) => (x && 'price' in x ? x.price : NaN))(read.placeNow(stop, side, T))
const s = (stop: OwnStop | undefined, more: Partial<Strategy> = {}, own: Own = {}): Strategy =>
  ({ markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'own', maxMove1h: 1, leverage: 3, marginPct: 0.1, stopPct: 0.08, targetPct: 0.16, cooldownMin: 0, maxPerDay: 6, rules: [], own: { ...own, ...(stop ? { stop } : {}) }, ...more }) as unknown as Strategy
const seen = (more: Partial<MarketRead>): MarketRead => ({ price: 100, support: null, resistance: null, atr1h: null, ...more }) as MarketRead
const at = (x: Lines | { no: string }): Lines => (assert.ok(!('no' in x), 'no' in x ? x.no : ''), x as Lines)

test('under the last low is under the lowest of the candles that had closed, the newest among them', () => {
  for (const T of moments) {
    const closed = h1.filter(c => c.ts + H1 <= T)
    const ten = closed.slice(-10)
    near(priceAt({ long: v('lowest', '1h', { n: 10 }) }, 'long', T), Math.min(...ten.map(c => c.l)), 'low of 10')
    near(priceAt({ short: v('highest', '1h', { n: 10 }), pad: 0.1 }, 'short', T), Math.max(...ten.map(c => c.h)) * 1.001, 'high of 10, a little over')
    near(priceAt({ long: v('low'), pad: 0.5 }, 'long', T), closed.at(-1)!.l * 0.995, 'under the last candle')
    near(priceAt({ long: v('low', '1h', { ago: 1 }) }, 'long', T), closed.at(-2)!.l, 'and under the one before it')
  }
  // The hour that's under way isn't a candle yet: its low is nobody's last low.
  const T = end - 2 * M15
  assert.ok(T % H1 !== 0)
  near(priceAt({ long: v('low') }, 'long', T), h1.filter(c => c.ts + H1 <= T).at(-1)!.l)
})

test('so many ATR is a way from the price, and beside a low it is how far beyond it', () => {
  for (const T of moments.slice(0, 5)) {
    const atr = read.value(v('atr'), T)! / 100
    const away = read.placeNow({ long: v('atr', '1h', { times: 1.5 }) }, 'long', T) as { away: number }
    near(away.away, 1.5 * atr)
    near(priceAt({ long: v('lowest', '1h', { n: 5 }), atr: 1 }, 'long', T), read.value(v('lowest', '1h', { n: 5 }), T)! * (1 - atr))
    near(priceAt({ short: v('highest', '1h', { n: 5 }), atr: 2 }, 'short', T), read.value(v('highest', '1h', { n: 5 }), T)! * (1 + 2 * atr))
  }
  assert.equal(readerOf(m15.slice(0, 20)).placeNow({ long: v('atr', '4h') }, 'long', m15[20].ts), null, 'nobody can know yet')
})

test('the lines: at that very price, its take profit by the way to it', () => {
  const own = (long: number | null, short: number | null): MarketRead['own'] => ({ at: 0, stop: { long: long == null ? null : { price: long }, short: short == null ? null : { price: short } } })
  const low = { long: v('lowest'), short: v('highest') }
  // It stands where the chart says, and doesn't go along with the price.
  assert.deepEqual([99, 101].map(p => at(linesFor(s({ ...low, r: 2 }), seen({ own: own(97, 104) }), 'long', p)).stop), [97, 97])
  const x = at(linesFor(s({ ...low, r: 3 }), seen({ own: own(97, 104) }), 'long', 100))
  near(x.stopPct, 0.03); near(x.targetPct, 0.09); near(x.target, 109)
  assert.equal(x.fixed, true, 'and it says so')
  const y = at(linesFor(s({ ...low, r: 0.5 }), seen({ own: own(97, 104) }), 'short', 100))
  near(y.stop, 104); near(y.stopPct, 0.04); near(y.target, 98)
  // A take profit in percent stays one.
  near(at(linesFor(s(low, { targetPct: 0.05 }), seen({ own: own(97, null) }), 'long', 100)).target, 105)
  // Nearer than half a percent it's moved out, and the take profit is never nearer than the fees leave worth having.
  const z = at(linesFor(s({ ...low, r: 1 }), seen({ own: own(99.9, null) }), 'long', 100))
  near(z.stop, 99.5); near(z.stopPct, 0.005); near(z.targetPct, 0.0075)
  assert.equal(z.fixed, undefined)
  near(at(linesFor(s({ ...low, r: 3 }), seen({ own: own(99.9, null) }), 'long', 100)).targetPct, 0.015)
  near(at(linesFor(s({ ...low, r: 1, least: 0.02 }), seen({ own: own(99, null) }), 'long', 100)).targetPct, 0.02)
  near(at(linesFor(s({ ...low, r: 9 }), seen({ own: own(95, null) }), 'long', 100)).targetPct, 0.3)
  // So many ATR away goes along with the price, like a percent.
  const atr = (p: number) => at(linesFor(s({ long: v('atr'), short: v('atr'), r: 2 }), seen({ own: { at: 0, stop: { long: null, short: { away: 0.02 } } } as never }), 'short', p))
  near(atr(100).stop, 102); near(atr(100).target, 96); near(atr(200).stop, 204)
  assert.equal(atr(100).fixed, undefined)
})

test('further than it goes, passed already, or not known yet: no trade, and why', () => {
  const own = (long: number | null): MarketRead['own'] => ({ at: 0, stop: { long: long == null ? null : { price: long }, short: null } })
  const no = (r: Partial<MarketRead>, more: Partial<Strategy> = {}, stop: OwnStop = { long: v('lowest') }) => (linesFor(s(stop, more), seen(r), 'long', 100) as { no: string }).no
  assert.equal(no({ own: own(90.8) }), 'its stop would be 9.2% away, and it goes up to 8%.')
  assert.equal(no({ own: own(97.5) }, { stopPct: 0.02 }), 'its stop would be 2.5% away, and it goes up to 2%.')
  assert.equal(no({ own: own(100) }), 'price is under where its stop would be.')
  assert.equal(no({ own: own(101) }), 'price is under where its stop would be.')
  assert.equal(no({ own: own(null) }), 'there are too few candles yet for its stop.')
  assert.equal(no({}), 'there are too few candles yet for its stop.')
  assert.equal(no({}, {}, { level: true }), 'there’s no level under the price for its stop.')
  near(at(linesFor(s({ long: v('lowest') }), seen({ own: own(92) }), 'long', 100)).stopPct, 0.08, 'as far as it goes is still a trade')
  assert.equal((linesFor(s({ short: v('highest') }, {}), seen({ own: { at: 0, stop: { long: null, short: { price: 99 } } } }), 'short', 100) as { no: string }).no, 'price is over where its stop would be.')
})

test('under the level it goes in at', () => {
  const r = seen({ support: 98, resistance: 103, atr1h: 0.02 })
  near(at(linesFor(s({ level: true, pad: 0.1 }), r, 'long', 100)).stop, 98 * 0.999)
  near(at(linesFor(s({ level: true, pad: 0.1 }), r, 'short', 100)).stop, 103 * 1.001)
  near(at(linesFor(s({ level: true, atr: 0.5 }), r, 'long', 100)).stop, 98 * 0.99)
})

test('in percent it is what it always was', () => {
  for (const side of ['long', 'short'] as const) {
    const x = at(linesFor(s(undefined, { stopPct: 0.013, targetPct: 0.027 }), seen({}), side, 83.17))
    const dir = side === 'long' ? 1 : -1
    assert.deepEqual([x.stop, x.target], [side === 'long' ? 83.17 * (1 - 0.013) : 83.17 * (1 + 0.013), side === 'long' ? 83.17 * (1 + 0.027) : 83.17 * (1 - 0.027)], `${dir}`)
    assert.deepEqual([x.stopPct, x.targetPct], [0.013, 0.027])
  }
})

test('on past prices every trade has its own stop, and one that needs a further one isn’t there', () => {
  const own: Own = { long: [[{ a: v('close'), is: 'crosses-above', b: v('ema', '1h', { n: 9 }) }]], short: [[{ a: v('close'), is: 'crosses-below', b: v('ema', '1h', { n: 9 }) }]] }
  const stop: OwnStop = { long: v('lowest', '1h', { n: 10 }), short: v('highest', '1h', { n: 10 }), pad: 0.1, r: 2 }
  const o = (st: Strategy) => ({ s: { ...st, sides: ['long', 'short'] } as Strategy, markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20, m15, h1 }], to: end, days: 30, marginUsd: 25, leverage: 3 })
  const run = pastRun(o(s(stop, {}, own)))
  assert.ok(run.list.length > 10, `${run.list.length}`)
  for (const t of run.list) {
    const T = t.at * 1000
    const ten = h1.filter(c => c.ts + H1 <= T).slice(-10)
    const price = m15.find(c => c.ts === T)!.o
    const its = t.side === 'long' ? Math.min(...ten.map(c => c.l)) * 0.999 : Math.max(...ten.map(c => c.h)) * 1.001
    const away = Math.abs(price - its) / price
    if (away >= 0.005) near(t.stop, its, 'the stop')
    near(Math.abs(t.target / price - 1), Math.max(0.0075, 2 * Math.max(away, 0.005)), 'twice as far')
  }
  // Tighter, the ones that need more are left out, and the rest are the same trades.
  const [far, tight] = [run, pastRun(o(s(stop, { stopPct: 0.015 }, own)))]
  assert.ok(tight.list.length < far.list.length)
  assert.ok(tight.list.every(t => Math.abs(t.stop / t.entry - 1) < 0.0155))
})

test('none found, and its stop is to blame: it says so', async () => {
  const own: Own = { long: [[{ a: v('close'), is: 'crosses-above', b: v('ema', '1h', { n: 9 }) }]] }
  const found = await heldBack({ s: s({ long: v('lowest', '1h', { n: 200 }), pad: 0.1 }, { stopPct: 0.005 }, own), markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20, m15, h1 }], to: end, days: 30, marginUsd: 25, leverage: 3 })
  assert.match(found!, /^Without “stop 0\.1% under the 200-hour low, 0\.5% away at most” it would have found \d+\. It was further away each time, or the price had passed it\.$/)
})

test('in words, each side in its own', () => {
  const both = ['long', 'short'] as const
  const mirrored = (x: OwnValue, more: Partial<OwnStop> = {}): OwnStop => ({ long: x, short: across(x), ...more })
  const say = (stop: OwnStop, sides: readonly ('long' | 'short')[] = both, more: Partial<Strategy> = {}) => [SAYS.stop({ ...s(stop, more), sides: [...sides] }), SAYS.target(s(stop, more))]
  assert.deepEqual(say(mirrored(v('lowest', '1h', { n: 10 }), { pad: 0.1, r: 2 })), ['Stop 0.1% under the 10-hour low for a long, 0.1% over the 10-hour high for a short, 8% away at most.', 'Take profit twice as far away as the stop.'])
  assert.deepEqual(say(mirrored(v('lowest', '15m', { n: 10 }), { pad: 0.1, r: 3 }), ['long']), ['Stop 0.1% under the 10-candle low, on the 15-minute chart, 8% away at most.', 'Take profit 3 times as far away as the stop.'])
  assert.deepEqual(say(mirrored(v('low'), { r: 1 }), ['short']), ['Stop at the last candle’s high, on the 1-hour chart, 8% away at most.', 'Take profit as far away as the stop, 0.75% at least.'])
  assert.deepEqual(say(mirrored(v('ema', '4h', { n: 21 }), { r: 5 })), ['Stop at the 21 EMA, on the 4-hour chart, 8% away at most.', 'Take profit 5 times as far away as the stop, 30% at most.'])
  assert.deepEqual(say(mirrored(v('atr', '1h', { times: 1.5 }))), ['Stop 1.5 ATR away, on the 1-hour chart, 8% at most.', 'Take profit 16% away.'])
  assert.deepEqual(say(mirrored(v('lowest', '4h', { n: 6 }), { atr: 1 }), ['long'], { stopPct: 0.03 })[0], 'Stop 1 ATR under the 24-hour low, 3% away at most.')
  assert.equal(placeWords(mirrored(v('today-low'), { pad: 0.1 }), both), '0.1% under today’s low for a long, 0.1% over today’s high for a short')
  assert.equal(placeWords({ level: true, pad: 0.1 }, both), '0.1% under the nearest support for a long, 0.1% over the nearest resistance for a short')
  assert.equal(placeWords({ long: { of: 'number', tf: '15m', n: 58.4 } }, ['long']), 'at $58.4')
  assert.deepEqual([SAYS.stop({ stopPct: 0.015 }), SAYS.target({ targetPct: 0.03 })], ['Stop 1.5% away, on every trade.', 'Take profit 3% away.'])
})

test('what it can stand at, and what it reads for it', () => {
  const no = (x: OwnValue, onePair = false) => placeProblemOf(x, { onePair })
  assert.deepEqual([v('lowest'), v('ema'), v('bollinger-lower'), v('supertrend'), v('vwap'), v('atr'), v('atr', '1h', { times: 1.5 })].map(x => no(x)), Array(7).fill(null))
  assert.equal(no(v('rsi')), 'That isn’t a price a stop can stand at.')
  assert.equal(no(v('change')), 'That isn’t a price a stop can stand at.')
  assert.equal(no(v('atr', '1h', { times: 40 })), 'It isn’t clear how many ATR.')
  assert.equal(no(v('lowest', '1h', { n: 900 })), 'It reads 2 to 500 candles there.')
  assert.match(no({ of: 'number', tf: '15m', n: 58 })!, /one pair/)
  assert.equal(no({ of: 'number', tf: '15m', n: 58 }, true), null)
  // A stretch of the day is read off quarter hours.
  assert.deepEqual([{ n: 45, k: 8.25 }, { n: 60 }].map(o => no(v('stretch-high', '15m', o))), [null, null])
  for (const o of [{ n: 50, k: 8 }, { n: 60, k: 8.1 }, { n: 1_440 }]) assert.equal(no(v('stretch-high', '15m', o)), 'It reads a stretch of the day in quarter hours, 15 minutes to a day.')
  // Candles from further back than the kept days are asked for, for the stop alone too.
  assert.deepEqual(olderFor({ stop: { long: v('lowest', '1d', { n: 20 }) } }, 8), ['1d'])
  assert.deepEqual(olderFor({ stop: { long: v('lowest', '4h', { n: 5 }), atr: 1 } }, 8), ['4h'], 'and for the ATR beside it')
  assert.deepEqual(olderFor({ stop: { long: v('lowest', '1h', { n: 10 }) } }, 8), [])
  assert.deepEqual(olderFor({ target: { long: v('highest', '1d', { n: 20 }) } }, 8), ['1d'], 'a take profit asks for them too')
  assert.deepEqual(Object.keys(ownAt(read, { stop: { long: v('low') } }, end)), ['at', 'long', 'short', 'stop'])
  assert.deepEqual(Object.keys(ownAt(read, {}, end)), ['at', 'long', 'short'])
})

test('what stands on the other side of the price is a low for a high, and the rest is the same both ways', () => {
  const pairs = [['low', 'high'], ['lowest', 'highest'], ['bollinger-lower', 'bollinger-upper'], ['cloud-bottom', 'cloud-top'], ['today-low', 'today-high'], ['yesterday-low', 'yesterday-high'], ['stretch-low', 'stretch-high']] as const
  for (const [a, b] of pairs) assert.deepEqual([across(v(a)).of, across(v(b)).of], [b, a])
  assert.deepEqual(across(v('stretch-high', '15m', { n: 480, k: 0 })), v('stretch-low', '15m', { n: 480, k: 0 }))
  for (const of of ['ema', 'vwap', 'middle', 'supertrend', 'atr', 'bollinger-middle'] as const) assert.equal(across(v(of)).of, of)
})

test('another stop is another strategy, and one without is what it was', () => {
  const own: Own = { long: close(100) }
  assert.equal(ownSig(own), JSON.stringify([own.long, 0, 0, 0, 0]))
  const sigs = [{ long: v('low') }, { long: v('low'), pad: 0.1 }, { long: v('low'), r: 2 }, { long: v('low'), atr: 1 }, { long: v('low'), least: 0.02 }, { level: true as const }].map(stop => ownSig({ ...own, stop }))
  assert.equal(new Set([ownSig(own), ...sigs]).size, 7)
  const [a, b] = [s({ long: v('low'), r: 2 }), s(undefined, { stopPct: 0.08, targetPct: 0.16 })]
  assert.deepEqual([movedIn(a, b), movedIn(a, a), movedIn(a, s({ long: v('low'), r: 3 }))], [['stop', 'target'], [], ['target']])
  // Its take profit goes by its stop, so it ends a trade however far the furthest of them is.
  assert.equal(endsOn({ leave: { long: close(100) }, stop: { long: v('low'), r: 4 } }, 'short', 0.3), true)
  assert.equal(endsOn({ leave: { long: close(100) }, stop: { long: v('low') } }, 'short', 0.3), false)
})

/** A take profit at a place on the chart, its stop 2% away. */
const goal = (target: OwnTarget, more: Partial<Strategy> = {}, own: Own = {}): Strategy => s(undefined, { stopPct: 0.02, targetPct: 0.3, ...more }, { ...own, target })
const to = (long: number | null, short: number | null = null): MarketRead['own'] => ({ at: 0, target: { long: long == null ? null : { price: long }, short: short == null ? null : { price: short } } })
const TOP: OwnTarget = { long: v('highest'), short: v('lowest') }

test('at resistance, 3% at most, isn’t a take profit of 3%', () => {
  const both: Own = { long: close(100), short: close(100) }
  const three = goal(TOP, { stopPct: 0.015, targetPct: 0.03 }, both)
  const percent = s(undefined, { stopPct: 0.015, targetPct: 0.03 }, both)
  assert.deepEqual([movedIn(three, percent), movedIn(three, three), movedIn(percent, percent)], [['target'], [], []])
  // Nor is it the same once it has to be further away to be worth its fees.
  assert.deepEqual(movedIn(three, goal({ ...TOP, least: 0.02 }, { stopPct: 0.015, targetPct: 0.03 }, both)), ['target'])
  // So its past prices try the percent too, with everything else as it is.
  const tries = (x: Strategy) => changesOf(x).filter(c => c.entry === 'own' && c.sides.join() === 'long' && c.withTrendOnly === x.withTrendOnly && c.stopPct === 0.015 && c.targetPct === 0.03).map(c => Boolean(c.toChart))
  assert.deepEqual([tries(three), tries(percent)], [[false], []])
})

test('a side is only offered with something to end its trades: the chart’s take profit, or a percent that isn’t just a backstop', () => {
  const own: Own = { long: close(100), short: close(100), leave: { long: close(110) }, target: TOP }
  const names = (o: object) => {
    const at = { sides: ['long' as const], entry: 'own' as const, withTrendOnly: false, stopPct: 0.02, targetPct: 0.3, ...o }
    return valuesOf('sides', at, [at], own).map(x => x.name)
  }
  assert.deepEqual(names({ toChart: true }), ['Long only', 'Short only', 'Both ways'])
  assert.deepEqual(names({}), ['Long only'], 'without it a short has no way out')
  assert.deepEqual(names({ targetPct: 0.04 }), ['Long only', 'Short only', 'Both ways'])
})

test('a take profit on the chart stands at that price, and its stop where that goes', () => {
  const x = at(linesFor(goal(TOP), seen({ own: to(106, 95) }), 'long', 100))
  near(x.target, 106); near(x.targetPct, 0.06); near(x.stop, 98); near(x.stopPct, 0.02)
  assert.equal(x.fixed, true)
  // The price goes on: its take profit stays, and a stop in percent goes along.
  const y = at(linesFor(goal(TOP), seen({ own: to(106, 95) }), 'long', 101))
  near(y.target, 106); near(y.targetPct, 5 / 101); near(y.stop, 98.98)
  const z = at(linesFor(goal(TOP), seen({ own: to(106, 95) }), 'short', 100))
  near(z.target, 95); near(z.targetPct, 0.05); near(z.stop, 102)
  // Beside a stop on the chart, each at its own place.
  const both = at(linesFor(s({ long: v('lowest') }, { targetPct: 0.3 }, { target: TOP }), seen({ own: { at: 0, stop: { long: { price: 97 }, short: null }, target: { long: { price: 108 }, short: null } } }), 'long', 100))
  assert.deepEqual([both.stop, both.target, both.fixed], [97, 108, true])
  // At the next level on its way, or a little before it.
  const r = seen({ support: 96, resistance: 104, atr1h: 0.02 })
  const target = (t: OwnTarget, side: 'long' | 'short') => at(linesFor(goal(t), r, side, 100)).target
  near(target({ level: true }, 'long'), 104); near(target({ level: true }, 'short'), 96)
  near(target({ level: true, pad: 0.25 }, 'long'), 104 * 0.9975); near(target({ level: true, pad: 0.25 }, 'short'), 96 * 1.0025)
  near(target({ level: true, atr: 0.5 }, 'long'), 104 * 0.99)
  // So many ATR away goes along with the price.
  const atr = (p: number) => at(linesFor(goal({ long: v('atr', '1h', { times: 3 }) }), seen({ own: { at: 0, target: { long: { away: 0.045 }, short: null } } }), 'long', p))
  near(atr(100).target, 104.5); near(atr(200).target, 209)
  assert.equal(atr(100).fixed, undefined)
  // Beside a percent of yours it's whichever comes first.
  const most = (p: number) => at(linesFor(goal(TOP, { targetPct: 0.05 }), seen({ own: to(p) }), 'long', 100))
  assert.deepEqual([most(104).target, most(104).fixed, most(108).fixed], [104, true, undefined])
  near(most(108).target, 105); near(most(108).targetPct, 0.05)
})

test('a take profit too near for its fees, passed already, not there, or too few times its stop: no trade, and why', () => {
  const no = (t: OwnTarget, r: Partial<MarketRead>, side: 'long' | 'short' = 'long', more: Partial<Strategy> = {}) => (linesFor(goal(t, more), seen(r), side, 100) as { no: string }).no
  assert.equal(no(TOP, { own: to(100.5) }), 'its take profit would be 0.5% away, and it takes 0.75% or more.')
  assert.equal(no({ ...TOP, least: 0.016 }, { own: to(101.2) }), 'its take profit would be 1.2% away, and it takes 1.6% or more.')
  near(at(linesFor(goal(TOP), seen({ own: to(100.75) }), 'long', 100)).targetPct, 0.0075, 'as near as it goes is still a trade')
  assert.equal(no(TOP, { own: to(100) }), 'price is over where its take profit would be.')
  assert.equal(no(TOP, { own: to(null, 101) }, 'short'), 'price is under where its take profit would be.')
  assert.equal(no(TOP, { own: to(null) }), 'there are too few candles yet for its take profit.')
  assert.equal(no(TOP, {}), 'there are too few candles yet for its take profit.')
  assert.equal(no({ level: true }, {}), 'there’s no level over the price for its take profit.')
  assert.equal(no({ level: true }, { resistance: 104 }, 'short'), 'there’s no level under the price for its take profit.')
  assert.equal(no({ long: v('stretch-high', '15m', { n: 480 }) }, { own: to(null) }), 'its take profit goes by the high of 00:00 to 08:00 UTC, and that isn’t known before 08:00 UTC.')
  assert.equal((linesFor(s({ long: v('stretch-low', '15m', { n: 480, k: 13 }) }), seen({}), 'long', 100) as { no: string }).no, 'its stop goes by the low of 13:00 to 21:00 UTC, and that isn’t known before 21:00 UTC.')
  // Only where it's worth it: held against the stop it really has, and the take profit it really has.
  const two = { ...TOP, r: 2 }
  assert.equal(no(two, { own: to(103) }), 'its take profit would be 1.5 times as far as its stop, and it takes 2 or more.')
  near(at(linesFor(goal(two), seen({ own: to(104) }), 'long', 100)).target, 104)
  assert.equal(no(two, { own: to(108) }, 'long', { targetPct: 0.03 }), 'its take profit would be 1.5 times as far as its stop, and it takes 2 or more.')
  const by = (stop: number) => linesFor(s({ long: v('lowest') }, { targetPct: 0.3 }, { target: two }), seen({ own: { at: 0, stop: { long: { price: stop }, short: null }, target: { long: { price: 103 }, short: null } } }), 'long', 100)
  assert.deepEqual([(by(98) as { no: string }).no, at(by(98.5)).target], ['its take profit would be 1.5 times as far as its stop, and it takes 2 or more.', 103])
  // What's wrong with its stop is said first.
  assert.equal((linesFor(s({ long: v('lowest') }, {}, { target: TOP }), seen({}), 'long', 100) as { no: string }).no, 'there are too few candles yet for its stop.')
})

test('on past prices each trade’s take profit is where the chart had it then', async () => {
  const own: Own = { long: [[{ a: v('rsi', '1h'), is: 'crosses-above', b: { of: 'number', tf: '15m', n: 45 } }]], short: [[{ a: v('rsi', '1h'), is: 'crosses-below', b: { of: 'number', tf: '15m', n: 55 } }]] }
  const target: OwnTarget = { long: v('highest', '1h', { n: 24 }), short: v('lowest', '1h', { n: 24 }) }
  const o = (st: Strategy) => ({ s: { ...st, sides: ['long', 'short'] } as Strategy, markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20, m15, h1 }], to: end, days: 30, marginUsd: 25, leverage: 3 })
  const run = pastRun(o(goal(target, {}, own)))
  assert.ok(run.list.length > 10, `${run.list.length}`)
  for (const t of run.list) {
    const T = t.at * 1000
    const last = h1.filter(c => c.ts + H1 <= T).slice(-24)
    const price = m15.find(c => c.ts === T)!.o
    near(t.target, t.side === 'long' ? Math.max(...last.map(c => c.h)) : Math.min(...last.map(c => c.l)), 'the take profit')
    assert.ok(Math.abs(t.target / price - 1) >= 0.0075)
    near(t.stop, price * (t.side === 'long' ? 0.98 : 1.02), 'the stop')
  }
  // Only the ones worth twice the stop.
  const two = pastRun(o(goal({ ...target, r: 2 }, {}, own)))
  assert.ok(two.list.length < run.list.length && two.list.every(t => Math.abs(t.target / t.entry - 1) > 0.039))
  // None found, and its take profit is to blame.
  const found = await heldBack({ ...o(goal({ ...target, r: 14 }, {}, own)) })
  assert.match(found!, /^Without “take profit at the 24-hour high for a long, at the 24-hour low for a short, if that’s at least 14 times as far as the stop” it would have found \d+\. It was too near each time, or the price had passed it\.$/)
  const none = await heldBack({ ...o(goal({ level: true, r: 14 }, { sides: ['long'] }, { long: own.long })), s: goal({ level: true, r: 14 }, {}, { long: own.long }) })
  assert.match(none!, /^Without “take profit at the nearest resistance, if that’s at least 14 times as far as the stop” it would have found \d+\. It was too near each time, or there was none\.$/)
})

test('a take profit in words, each side in its own', () => {
  const say = (target: OwnTarget, sides: readonly ('long' | 'short')[] = ['long'], more: Partial<Strategy> = {}) => SAYS.target({ ...goal(target, more), sides: [...sides] })
  const both = ['long', 'short'] as const
  assert.equal(say({ level: true }), 'Take profit at the nearest resistance.')
  assert.equal(say({ level: true, pad: 0.25 }, both), 'Take profit 0.25% under the nearest resistance for a long, 0.25% over the nearest support for a short.')
  assert.equal(say({ long: v('highest', '1h', { n: 10 }), short: v('lowest', '1h', { n: 10 }) }, both), 'Take profit at the 10-hour high for a long, at the 10-hour low for a short.')
  assert.equal(say({ long: v('highest', '15m', { n: 10 }), r: 2 }), 'Take profit at the 10-candle high, on the 15-minute chart, if that’s at least twice as far as the stop.')
  assert.equal(say({ level: true, r: 1 }), 'Take profit at the nearest resistance, if that’s at least as far as the stop.')
  assert.equal(say({ level: true, r: 1.5 }, ['short'], { targetPct: 0.05 }), 'Take profit at the nearest support, 5% away at most, if that’s at least 1.5 times as far as the stop.')
  assert.equal(say({ long: v('atr', '1h', { times: 3 }) }), 'Take profit 3 ATR away, on the 1-hour chart.')
  assert.equal(say({ long: v('atr', '1h', { times: 3 }) }, ['long'], { targetPct: 0.05 }), 'Take profit 3 ATR away, on the 1-hour chart, 5% at most.')
  assert.equal(say({ long: v('middle', '1h', { n: 24 }), short: v('middle', '1h', { n: 24 }) }, both), 'Take profit at the middle of the 24-hour range.')
  assert.equal(say({ long: v('stretch-high', '15m', { n: 480 }), short: v('stretch-low', '15m', { n: 480 }) }, both), 'Take profit at the high of 00:00 to 08:00 UTC for a long, at the low of 00:00 to 08:00 UTC for a short.')
  assert.equal(say({ long: v('yesterday-high') }), 'Take profit at yesterday’s high.')
  assert.equal(say({ long: { of: 'number', tf: '15m', n: 200 } }), 'Take profit at $200.')
  assert.equal(placeProblemOf(v('rsi'), { onePair: false, name: 'take profit' }), 'That isn’t a price a take profit can stand at.')
})

test('an edit keeps the chart’s take profit, or has a percent in its place', () => {
  const st = goal({ long: v('highest'), short: v('lowest') }, { sides: ['long', 'short'] }, { long: close(100), short: close(100) })
  const now = editOf(st)
  assert.deepEqual(now, { sides: ['long', 'short'], entry: 'own', withTrendOnly: false, stopPct: 0.02, targetPct: 0.3, toChart: true })
  assert.deepEqual(cleanEdit(now, st.own, now), now, 'as the page sends it')
  assert.equal(cleanEdit(now, { long: st.own!.long, short: st.own!.short }, now), null, 'the furthest it could go is never taken for one of its own')
  const three = percentTarget(now, 0.03)
  assert.deepEqual(three, { sides: ['long', 'short'], entry: 'own', withTrendOnly: false, stopPct: 0.02, targetPct: 0.03 })
  assert.deepEqual(cleanEdit(three, st.own, now), three)
  const a = withChange(st, three)
  assert.deepEqual([a.stopPct, a.targetPct, a.own], [0.02, 0.03, { long: st.own!.long, short: st.own!.short }])
  // Another stop, or another way in: its take profit is still the chart's.
  const b = withChange(st, { ...percentStop(now, 0.01), entry: 'trend', withTrendOnly: true })
  assert.deepEqual([b.entry, b.stopPct, b.targetPct, b.own], ['trend', 0.01, 0.3, st.own])
  // With both on the chart, each goes by itself.
  const two = s({ long: v('lowest') }, { targetPct: 0.3 }, { long: close(100), target: TOP })
  const its = editOf(two)
  assert.deepEqual([its.atChart, its.toChart, its.times], [true, true, undefined])
  assert.deepEqual(withChange(two, percentStop(its, 0.02)).own, { long: close(100), target: TOP })
  assert.deepEqual(withChange(two, percentTarget(its, 0.05)).own, { long: close(100), stop: { long: v('lowest') } })
  assert.deepEqual([[now, now], [now, { ...now, targetPct: 0.2 }], [now, three], [three, { ...three, targetPct: 0.04 }]].map(([x, y]) => sameEdit(x, y)), [true, true, false, false])
  assert.deepEqual([startsOver(now, now, three), startsOver(three, three, now), startsOver(now, now, percentStop(now, 0.021)), startsOver(now, now, percentStop(now, 0.01))], [true, true, false, true])
  assert.match(changeWords(now, ['SOL'], st), /, stop 2%, take profit at the 20-hour high for a long, at the 20-hour low for a short$/)
  assert.ok(changesOf(st).some(c => c.toChart && c.entry === 'trend') && changesOf(st).some(c => !c.toChart && c.targetPct === 0.03))
  assert.deepEqual([movedIn(st, a), movedIn(st, st)], [['target'], []])
  // It ends a trade on either side, however far the furthest of them is.
  assert.deepEqual([endsOn({ leave: { long: close(100) }, target: TOP }, 'short', 0.3), endsOn({ leave: { long: close(100) } }, 'short', 0.3)], [true, false])
  const lately = { side: 'long' as const, stopPct: 0.02, targetPct: 0.02, withTrend: null, atLevel: null }
  assert.equal(driftOf({ ...now, sides: ['long', 'short'] }, { ...now, toChart: undefined, targetPct: 0.02 }, [lately, lately, lately]), null, 'yours have been nearer lately, and that says nothing about one without a percent')
})

test('a take profit on the chart, on its rules page, as anyone reads it, and before its real trades', () => {
  const plain = (x: string) => x.replace(/\u2060/g, '').replace(/\u00a0/g, ' ')
  const says = (x: readonly string[]) => plain(x.join(''))
  const st = goal({ ...TOP }, { sides: ['long', 'short'] }, { long: close(100), short: close(100) })
  const now = editOf(st)
  const PLACE = 'at the 20-hour high for a long, at the 20-hour low for a short'
  assert.equal(says(sayOf('target', st)), `Its target is ${PLACE}.`)
  assert.equal(says(sayOf('target', { ...st, own: { ...st.own, target: { level: true, r: 2 } }, sides: ['long'] })), 'Its target is at the nearest resistance, if that’s at least 2× the stop.')
  assert.deepEqual([valuesOf('target', now, [now], st.own).map(x => x.name), nameOf('target', now)], [['By the chart', '1%', '2%', '3%', '4%', '6%'], 'by the chart'])
  assert.deepEqual(valuesOf('stop', now, [now], st.own).map(x => x.name), ['0.5%', '1%', '1.5%', '2%', '3%'])
  // Trying 3%, and going back.
  const three = percentTarget(now, 0.03)
  assert.equal(says(sayOf('target', laidOver(st, three))), 'Its target is 3% away.')
  assert.deepEqual(valuesOf('target', three, [now], st.own).find(x => x.name === 'By the chart')!.change, now)
  assert.deepEqual(laidOver(st, now).own, st.own)
  assert.equal(followed(now, percentStop(now, 0.01)), false, 'nothing followed its stop')
  const fees = { key: 'fees', source: 'correction', active: true, value: 20, text: 'At least twenty times the fees.', why: null, fromTrade: 12 }
  const told = (x: Strategy) => (({ words, why }) => [plain(words), why])(toldOf(x as never, { playbook: [fees] } as never).rules.find(r => r.key === 'target')!)
  assert.deepEqual([told(st), told({ ...st, own: { ...st.own, target: { ...TOP, least: 0.016 } } })], [[`Its target is ${PLACE}.`, null], [`Its target is ${PLACE}.`, 'From its trader’s trade 12.']])
  const trades = [1, -1, 2].map((pnl, i) => ({ id: i, status: 'closed', symbol: 'SOL', side: 'long', leverage: 3, margin: 10, reason: 'manual', opened_at: i, closed_at: i + 1, context: null, pnl }))
  assert.ok(skillsFrom(trades as never, { best: [], mistakes: [], strategy: st } as never).find(x => x.key === 'exits')!.line.startsWith(`Stop 2% away, on every trade. Take profit ${PLACE}.`))
  const diff = (x: Strategy, y: Strategy) => diffRules(x, y).map(d => [d.key, d.safer, d.words])
  assert.deepEqual(diff(st, withChange(st, three)), [['target', false, 'take profit 3%']])
  assert.deepEqual(diff(withChange(st, three), st), [['target', false, `take profit ${PLACE}`]])
  assert.deepEqual(diff(st, { ...st, own: { ...st.own, target: { ...TOP, r: 2 } } }), [['target', false, `take profit ${PLACE}`]])
  assert.deepEqual([diff(st, st), diff(st, { ...st, own: { ...st.own, target: { ...TOP, least: 0.016 } } })], [[], []])
})

/** Both ways on a price, its stop beyond the last ten hours, its take profit twice as far. */
const swing = (more: Partial<Strategy> = {}, stop: Partial<OwnStop> = {}): Strategy => s({ long: v('lowest', '1h', { n: 10 }), short: v('highest', '1h', { n: 10 }), pad: 0.1, r: 2, ...stop }, { sides: ['long', 'short'], ...more }, { long: close(100), short: close(100) })

test('an edit keeps to the chart, or has a percent in its place', () => {
  const st = swing()
  const now = editOf(st)
  assert.deepEqual(now, { sides: ['long', 'short'], entry: 'own', withTrendOnly: false, stopPct: 0.08, targetPct: 0.16, atChart: true, times: 2 })
  assert.deepEqual(cleanEdit(now, st.own, now), now, 'as the page sends it')
  assert.equal(cleanEdit(now, { long: st.own!.long, short: st.own!.short }, now), null, 'the furthest the chart’s could go is never taken for a stop of its own')
  // Another way in, and its stop is still the chart's.
  const other = withChange(st, { ...now, entry: 'trend', withTrendOnly: true })
  assert.deepEqual([other.entry, other.own, other.stopPct, other.targetPct], ['trend', st.own, 0.08, 0.16])
  // A percent for its stop keeps the take profit as many times as far; for its take profit alone, its stop stays.
  const two = percentStop(now, 0.02)
  assert.deepEqual(two, { sides: ['long', 'short'], entry: 'own', withTrendOnly: false, stopPct: 0.02, targetPct: 0.04 })
  near(percentStop(editOf(swing({}, { r: 3 })), 0.02).targetPct, 0.06)
  assert.deepEqual(cleanEdit({ ...now, times: 3, targetPct: 0.05 }, st.own, now), { sides: ['long', 'short'], entry: 'own', withTrendOnly: false, stopPct: 0.08, targetPct: 0.05, atChart: true }, 'only as many times as it has')
  const a = withChange(st, two)
  assert.deepEqual([a.stopPct, a.targetPct, a.own], [0.02, 0.04, { long: st.own!.long, short: st.own!.short }])
  const five = percentTarget(now, 0.05)
  const b = withChange(st, five)
  assert.deepEqual([b.stopPct, b.targetPct, b.own!.stop], [0.08, 0.05, { long: v('lowest', '1h', { n: 10 }), short: v('highest', '1h', { n: 10 }), pad: 0.1 }])
  assert.deepEqual(percentStop(five, 0.01), { sides: ['long', 'short'], entry: 'own', withTrendOnly: false, stopPct: 0.01, targetPct: 0.05 }, 'one of so many percent already stays')
  // With only a stop of the chart, a percent leaves no conditions of its own behind.
  assert.equal(withEnds(s({ long: v('low') }), two).own, undefined)
  // Kept to the chart, and its strategy has none by now: that one's own.
  assert.deepEqual(withEnds(s(undefined, { stopPct: 0.015, targetPct: 0.03 }), now), { stopPct: 0.015, targetPct: 0.03, own: undefined })
  assert.deepEqual([[now, now], [now, { ...now, stopPct: 0.05 }], [now, two], [now, five], [five, { ...five, targetPct: 0.06 }]].map(([x, y]) => sameEdit(x, y)), [true, true, false, false, false])
  // Its practice was by another stop, or another take profit: it says nothing about this one.
  assert.deepEqual([startsOver(now, now, two), startsOver(two, two, now), startsOver(now, now, five), startsOver(now, now, { ...now, stopPct: 0.05 }), startsOver(now, two, now)], [true, true, true, false, false])
  assert.equal(changeWords(now, ['SOL'], st), `${changeWords(two, ['SOL'], st).split(', stop ')[0]}, stop 0.1% under the 10-hour low for a long, 0.1% over the 10-hour high for a short, take profit 2× the stop`)
  // What it looks for on past prices: its own stop with another way in, and the usual percents.
  const tries = changesOf(st)
  assert.ok(tries.some(c => c.atChart && c.times === 2 && c.entry === 'trend') && tries.some(c => !c.atChart && c.stopPct === 0.015 && c.targetPct === 0.03))
  assert.ok(!tries.some(c => sameEdit(c, now)), 'never what it trades by now')
  const alike = { sides: ['long', 'short'], entry: 'own', withTrendOnly: false, stopPct: 0.015, targetPct: 0.03 } as const
  assert.ok(changesOf(swing({ stopPct: 0.015, targetPct: 0.03 }, { r: undefined })).some(c => sameEdit(c, { ...alike, sides: [...alike.sides] })), 'the same numbers in percent are another stop')
  assert.deepEqual(withChange(st, tries.find(c => c.atChart && c.entry === 'trend')!).own, st.own)
  // Yours have been nearer lately: that says nothing about a stop that has no percent.
  const lately = { side: 'long' as const, stopPct: 0.01, targetPct: 0.02, withTrend: null, atLevel: null }
  assert.equal(driftOf({ ...now, sides: ['long', 'short'] }, { ...now, atChart: undefined, times: undefined, stopPct: 0.01, targetPct: 0.02 }, [lately, lately, lately]), null)
})

test('on its rules page: what it is, what else it could be, and nothing about more careful', () => {
  const st = swing()
  const now = editOf(st)
  const says = (x: readonly string[]) => x.join('').replace(/\u2060/g, '').replace(/\u00a0/g, ' ')
  assert.equal(says(sayOf('stop', st)), 'Its stop is 0.1% under the 10-hour low for a long, 0.1% over the 10-hour high for a short. 8% away at most.')
  assert.equal(says(sayOf('target', st)), 'Its target is 2× the stop.')
  assert.equal(says(sayOf('stop', s({ long: v('atr', '1h', { times: 1.5 }), short: v('atr', '1h', { times: 1.5 }) }, { stopPct: 0.05 }))), 'Its stop is 1.5 ATR away, on the 1-hour chart. 5% at most.')
  assert.deepEqual(valuesOf('stop', now, [now], st.own).map(x => x.name), ['By the chart', '0.5%', '1%', '1.5%', '2%', '3%'])
  assert.deepEqual(valuesOf('target', now, [now], st.own).map(x => x.name), ['2× the stop', '1%', '2%', '3%', '4%', '6%'])
  // Trying 2% and going back to the chart brings its take profit back with it.
  const two = percentStop(now, 0.02)
  assert.deepEqual(valuesOf('stop', two, [now], st.own).find(x => x.name === 'By the chart')!.change, now)
  assert.deepEqual(valuesOf('target', two, [now], st.own).map(x => x.name), ['1%', '2%', '3%', '4%', '6%'], 'so many times a percent is a percent')
  assert.deepEqual([nameOf('stop', now), nameOf('target', now), nameOf('stop', two)], ['by the chart', '2× the stop', '2%'])
  assert.deepEqual([safer(now, two), safer(two, now), safer(now, { ...now, sides: ['long'] })], [false, false, true])
  // While it's tried its sentences say it, and a take profit that only followed the stop is as many times as far as before.
  const tried = laidOver(st, two)
  assert.deepEqual([says(sayOf('stop', tried)), says(sayOf('target', tried))], ['Its stop is 2% away.', 'Its target is 4% away.'])
  assert.deepEqual([followed(now, two), followed(now, percentTarget(two, 0.03)), followed(now, percentTarget(now, 0.16)), followed(two, two)], [true, false, false, false])
  assert.deepEqual([laidOver(st, now).own, says(sayOf('stop', laidOver(st, now)))], [st.own, says(sayOf('stop', st))])
  // Nearer or further, a percent is another stop than the chart's: never only a more careful one.
  const flat = percentTarget(now, 0.06)
  assert.equal(safer(flat, percentStop(flat, 0.02)), false)
  // Ten times a stop of 3% is only as far as a take profit goes, and its shorts have no other way out.
  const ten = swing({}, { r: 10 })
  const names = (own: Own) => valuesOf('stop', editOf({ ...ten, own }), [editOf({ ...ten, own })], own).map(x => x.name)
  assert.ok(names(ten.own!).includes('3%') && !names({ ...ten.own!, leave: { long: close(120) } }).includes('3%'))
  // One passed on, with a change of yours: the page says what it trades by.
  const theirs = { ...st, by: 'theirs' as never }
  assert.deepEqual([asTraded(theirs, two, []).own?.stop, asTraded(theirs, two, []).stopPct, asTraded(theirs, now, []).own?.stop], [undefined, 0.02, st.own!.stop])
})

test('as anyone reads it, and among what it has learned', () => {
  const plain = (x: string) => x.replace(/\u2060/g, '').replace(/\u00a0/g, ' ')
  const fees = { key: 'fees', source: 'correction', active: true, value: 20, text: 'At least twenty times the fees.', why: null, fromTrade: 12 }
  const told = (st: Strategy, key: string) => (({ words, why }) => [plain(words), why])(toldOf(st as never, { playbook: [fees] } as never).rules.find(r => r.key === key)!)
  assert.equal(told(swing(), 'stop')[0], 'Its stop is 0.1% under the 10-hour low for a long, 0.1% over the 10-hour high for a short. 8% away at most.')
  // Twenty times the fees is 1.6%: the reason under its take profit only where that's what it keeps to.
  assert.deepEqual(told(swing({}, { least: 0.016 }), 'target'), ['Its target is 2× the stop.', 'From its trader’s trade 12.'])
  assert.deepEqual(told(swing(), 'target'), ['Its target is 2× the stop.', null])
  const trades = [1, -1, 2].map((pnl, i) => ({ id: i, status: 'closed', symbol: 'SOL', side: 'long', leverage: 3, margin: 10, reason: 'manual', opened_at: i, closed_at: i + 1, context: null, pnl }))
  const exits = (st: Strategy) => skillsFrom(trades as never, { best: [], mistakes: [], strategy: st } as never).find(x => x.key === 'exits')!.line
  assert.ok(exits(swing()).startsWith('Stop 0.1% under the 10-hour low for a long, 0.1% over the 10-hour high for a short, 8% away at most. Take profit twice as far away as the stop.'), exits(swing()))
  assert.ok(exits(s(undefined, { stopPct: 0.02, targetPct: 0.04 })).startsWith('Stop 2% away, take profit 4% away.'))
})

test('before its real trades: another place is another stop, and says which', () => {
  const st = swing()
  const to = (x: Strategy) => diffRules(st, x).map(d => [d.key, d.safer, d.words])
  assert.deepEqual(to(swing()), [])
  assert.deepEqual(to(withChange(st, percentStop(editOf(st), 0.02))), [['stop', false, 'stop 2%'], ['target', false, 'take profit 4%']])
  assert.deepEqual(diffRules(withChange(st, percentStop(editOf(st), 0.02)), st).map(d => d.words), ['stop 0.1% under the 10-hour low for a long, 0.1% over the 10-hour high for a short', 'take profit 2× the stop'])
  assert.deepEqual(to(swing({}, { r: 3 })), [['target', false, 'take profit 3× the stop']])
  assert.deepEqual(to(swing({ stopPct: 0.03 })), [['stop', true, 'stop 0.1% under the 10-hour low for a long, 0.1% over the 10-hour high for a short']], 'the same place, and it takes none of the far ones')
  assert.deepEqual(to({ ...st, own: { ...st.own, long: close(101) } }).map(x => x[0]), ['own'])
})

test('what the smallest order has to fit is its nearest stop, not its furthest', () => {
  assert.deepEqual([nearestStop(swing()), nearestStop(s(undefined, { stopPct: 0.02 }))], [0.005, 0.02])
})

test('on Agent, a setup that fits but for its stop says what it waits for', () => {
  const st = s({ level: true, pad: 0.1 }, { entry: 'level', stopPct: 0.01 })
  const r = (support: number) => seen({ support, bouncedSupport: true, rsi15m: 30 })
  assert.equal(waitOf(st, r(99.5), 'long', 'SOL')!.here, 'It fits its rules right now')
  assert.deepEqual((({ here, on }) => [here, on])(waitOf(st, r(97), 'long', 'SOL')!), ['Its stop would be 3.1% away, and it goes up to 1%', 'On SOL its stop would be 3.1% away, and it goes up to 1%.'])
  const far = goal({ level: true }, { entry: 'level', stopPct: 0.01 })
  assert.equal(waitOf(far, { ...r(99.5), resistance: 100.3 }, 'long', 'SOL')!.here, 'Its take profit would be 0.3% away, and it takes 0.75% or more')
  assert.equal(waitOf(far, { ...r(99.5), resistance: 102 }, 'long', 'SOL')!.here, 'It fits its rules right now')
})

test('beside an order it says when its own would wait for its stop', () => {
  const st = s({ level: true, pad: 0.1 }, { entry: 'level', stopPct: 0.01 })
  const r = (support: number) => seen({ support, bouncedSupport: true, rsi15m: 30 })
  assert.equal(waitsFor(st, r(99.5), 'long', 'SOL'), null)
  assert.equal(waitsFor(st, r(97), 'long', 'SOL'), 'its stop would be 3.1% away, and it goes up to 1%')
})

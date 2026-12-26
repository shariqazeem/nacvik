import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decide, waitsFor } from '../lib/agent/decide'
import { edgesOf, NO_MOMENT, readCandles, type MarketRead } from '../lib/agent/market-read'
import { rangeFrom, rsiFrom, WAY_CHIP, WAYS, wayWords } from '../lib/agent/ways'
import type { Strategy } from '../lib/agent/learn'
import type { Candle } from '../lib/markets/types'

/** The four ways in: a level, the trend, a breakout and an RSI turn, each a moment on the last closed 15-minute candle. */

const s = (over: Partial<Strategy>): Strategy => ({ markets: [], sides: ['long', 'short'], withTrendOnly: false, entry: 'breakout', maxMove1h: 0.05, leverage: 3, marginPct: 0.1, stopPct: 0.015, targetPct: 0.03, cooldownMin: 60, maxPerDay: 3, rules: [], ...over })
const M15 = 900_000
const candles = (closes: number[]): Candle[] => closes.map((c, i) => ({ ts: i * M15, o: i ? closes[i - 1] : c, h: Math.max(c, i ? closes[i - 1] : c), l: Math.min(c, i ? closes[i - 1] : c), c, v: 1 }))
const read = (closes: number[], price = closes[closes.length - 1]): MarketRead => readCandles(candles(closes), [], price)
const flat = Array.from({ length: 118 }, (_, i) => 100 + (i % 2 ? 0.1 : -0.1))

test('a breakout: the last closed candle closes above the highest price of the hours before it, or below the lowest', () => {
  const up = read([...flat, 100.4, 100.45])
  assert.deepEqual(decide(s({}), up), { side: 'long', why: 'Price closed above its 12-hour high, $100.10.' })
  const down = read([...flat, 99.6, 99.5])
  assert.deepEqual(decide(s({}), down), { side: 'short', why: 'Price closed below its 12-hour low, $99.90.' })
  assert.equal(decide(s({ sides: ['long'] }), down), null, 'long only stays out')
  // Still forming: price is above the high, but no candle has closed there.
  assert.equal(decide(s({}), read([...flat, 100.05, 100.6])), null)
  // The candle after a breakout isn't one more: its high is in the range now.
  assert.equal(decide(s({}), read([...flat.slice(1), 100.4, 100.38, 100.38])), null)
  // Its own hours: a high 6 hours back stops a 12-hour breakout, not a 4-hour one.
  const old = [...flat]
  old[118 - 24] = 101
  assert.equal(decide(s({ rangeH: 12 }), read([...old, 100.4, 100.4])), null)
  assert.equal(decide(s({ rangeH: 4 }), read([...old, 100.4, 100.4]))?.side, 'long')
})

test('the edges it breaks out of are prices on the chart, each at the moment price was there', () => {
  const cs = candles([...flat, 100.4, 100.45])
  cs[80].h = 101.2
  cs[110].l = 98.7
  // Twelve hours before the last closed candle: that candle's own high is no part of them.
  const e = edgesOf(cs, 12)!
  assert.deepEqual(e, { hi: 101.2, lo: 98.7, hiAt: 80 * M15, loAt: 110 * M15 })
  for (const h of [4, 12, 24]) assert.deepEqual(edgesOf(cs, h) && [h, edgesOf(cs, h)!.hi, edgesOf(cs, h)!.lo], [h, ...(r => [r.hi, r.lo])(readCandles(cs, [], 100).range!.find(x => x.h === h)!)], 'the same it decides by')
  assert.equal(edgesOf(cs.slice(-49), 12), null, 'one candle short of them')
  // Twice at the same price: the first time, where a line begins.
  cs[90].h = 101.2
  assert.equal(edgesOf(cs, 12)!.hiAt, 80 * M15)
})

test('an RSI turn: under its low and turned up, or over its high and turned down', () => {
  const fall = [...flat.slice(20), ...Array.from({ length: 14 }, (_, i) => 100 - 0.25 * (i + 1))]
  const turned = read([...fall, 96.8, 96.9])
  assert.ok(turned.last!.rsiWas! < 30 && turned.last!.rsi! > turned.last!.rsiWas!, JSON.stringify(turned.last))
  assert.deepEqual(decide(s({ entry: 'reversal' }), turned), { side: 'long', why: 'RSI went under 30 and turned up.' })
  assert.equal(decide(s({ entry: 'reversal' }), read([...fall, 96.2, 96.1])), null, 'still falling')
  assert.equal(decide(s({ entry: 'reversal', withTrendOnly: true }), turned), null, 'only with the trend, and there is none')
  const rise = [...flat.slice(20), ...Array.from({ length: 14 }, (_, i) => 100 + 0.25 * (i + 1))]
  assert.deepEqual(decide(s({ entry: 'reversal' }), read([...rise, 103.2, 103.1])), { side: 'short', why: 'RSI went over 70 and turned down.' })
  assert.equal(decide(s({ entry: 'reversal', rsi: 15 }), read([...rise.slice(0, -6), 102, 101.8, 101.7])), null)
})

test('each way keeps to its own moment, and a market whose candles are behind has none', () => {
  const up = read([...flat, 100.4, 100.45])
  for (const entry of ['level', 'trend', 'reversal'] as const) assert.equal(decide(s({ entry }), up), null, entry)
  for (const entry of WAYS) assert.equal(decide(s({ entry }), { ...up, ...NO_MOMENT }), null, entry)
  // A move too fast for its rules is left alone, a breakout too.
  assert.equal(decide(s({ maxMove1h: 0.002 }), up), null)
})

test('in words, one side at a time, with its own numbers when they aren’t the usual ones', () => {
  assert.equal(wayWords({ entry: 'breakout' }, 'long', 'SOL'), 'buy SOL when it closes above its 12-hour high')
  assert.equal(wayWords({ entry: 'breakout', rangeH: 24 }, 'short', 'ETH'), 'short ETH when it closes below its 24-hour low')
  assert.equal(wayWords({ entry: 'reversal' }, 'long', 'SOL'), 'buy SOL when RSI turns up from under 30')
  assert.equal(wayWords({ entry: 'reversal', rsi: 25 }, 'short', 'SOL'), 'short SOL when RSI turns down from over 75')
  assert.deepEqual(Object.keys(WAY_CHIP), [...WAYS, 'own'], 'the four of its own, and yours')
  assert.deepEqual([rsiFrom(30), rsiFrom(70), rsiFrom(5), rsiFrom(48)], [30, 30, 15, 45])
  assert.deepEqual([rangeFrom(4), rangeFrom(10), rangeFrom(20), rangeFrom(168)], [4, 12, 24, 24])
})

test('why it would wait: the first thing in the way, in the same order as its decision, and nothing when its rules say yes', () => {
  const up = read([...flat, 100.4, 100.45])
  assert.equal(waitsFor(s({}), up, 'long', 'SOL'), null, 'a breakout: its rules say yes')
  assert.equal(waitsFor(s({}), up, 'short', 'SOL'), 'it waits for a close under 99.90')
  assert.equal(waitsFor(s({ sides: ['long'] }), up, 'short', 'SOL'), 'your rules only go long')
  assert.equal(waitsFor(s({ only: true, markets: [{ id: 'pac-ETH', symbol: 'ETH', maxLeverage: 50 }] }), read(flat), 'long', 'SOL'), 'your rules only trade ETH')
  assert.equal(waitsFor(s({ withTrendOnly: true }), up, 'long', 'SOL'), 'there’s no clear 1-hour trend')
  assert.equal(waitsFor(s({ withTrendOnly: true }), { ...up, trend: 'down' }, 'long', 'SOL'), 'the 1-hour trend is down')
  assert.equal(waitsFor(s({ maxMove1h: 0.002 }), { ...up, move1h: 0.0312 }, 'long', 'SOL'), 'SOL rose 3.1% in an hour, your rule is 0.2% at most')
  const calm: MarketRead = { ...read(flat), rsi15m: 52, support: 98.4, resistance: 103.25, last: { c: 100, up: true, rsi: 42, rsiWas: 40 } }
  assert.equal(waitsFor(s({ entry: 'reversal', rsi: 32 }), calm, 'long', 'SOL'), 'RSI is 42, your rule is under 32')
  assert.equal(waitsFor(s({ entry: 'reversal' }), calm, 'short', 'SOL'), 'RSI is 42, your rule is over 70')
  assert.equal(waitsFor(s({ entry: 'reversal' }), { ...calm, last: { c: 100, up: false, rsi: 27, rsiWas: 29 } }, 'long', 'SOL'), 'RSI is 27 and hasn’t turned yet')
  assert.equal(waitsFor(s({ entry: 'level' }), calm, 'long', 'SOL'), 'price hasn’t come back to 98.40')
  assert.equal(waitsFor(s({ entry: 'level' }), { ...calm, bouncedSupport: true }, 'long', 'SOL'), 'RSI is 52, it buys at a level under 45')
  assert.equal(waitsFor(s({ entry: 'level' }), { ...calm, resistance: null }, 'short', 'SOL'), 'there’s no level over the price yet')
  assert.equal(waitsFor(s({ entry: 'trend' }), calm, 'long', 'SOL'), 'the dip hasn’t held yet')
  // Whatever the market did, there is a reason exactly when its decision is to wait, and every reason reads as one.
  let yes = 0
  let a = 7
  const rnd = () => (a = (a * 48271) % 2147483647) / 2147483647
  for (let i = 0; i < 4_000; i++) {
    const closes = [100]
    while (closes.length < 120) closes.push(closes[closes.length - 1] * (1 + (rnd() - 0.5) * 0.02))
    const r: MarketRead = { ...read(closes), trend: (['up', 'down', 'flat', null] as const)[Math.floor(rnd() * 4)], support: rnd() < 0.8 ? 99 : null, resistance: rnd() < 0.8 ? 101 : null, bouncedSupport: rnd() < 0.3, rejectedResistance: rnd() < 0.3, heldPullbackUp: rnd() < 0.3, heldPullbackDown: rnd() < 0.3 }
    const st = s({ entry: WAYS[i % 4], withTrendOnly: rnd() < 0.5, sides: rnd() < 0.5 ? ['long', 'short'] : rnd() < 0.5 ? ['long'] : ['short'] })
    for (const side of ['long', 'short'] as const) {
      const why = waitsFor(st, r, side, 'SOL')
      assert.equal(why == null, st.sides.includes(side) && decide({ ...st, sides: [side] }, r) != null)
      if (why == null) yes++
      else assert.ok(why.length > 10 && !/undefined|NaN|null|Infinity|\$/.test(why), why)
    }
  }
  assert.ok(yes > 100, `some of them should say yes: ${yes}`)
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decide, waitsFor } from '../lib/agent/decide'
import type { Strategy } from '../lib/agent/learn'
import type { MarketRead } from '../lib/agent/market-read'
import { nearestOf, waitHere, waitOf } from '../lib/agent/nearest'
import type { Own, OwnNow } from '../lib/agent/own'

/** What it's waiting for (lib/agent/nearest.ts): on a pair's own chart, with the pair's name, and which pair is nearest. */

const SOL = { id: 'pac-SOL', symbol: 'SOL', maxLeverage: 50 }
const S = (o: Partial<Strategy> = {}) => ({ markets: [SOL], sides: ['long', 'short'], withTrendOnly: false, entry: 'breakout', rangeH: 24, maxMove1h: 0.03, leverage: 3, marginPct: 0.1, stopPct: 0.015, targetPct: 0.04, cooldownMin: 60, maxPerDay: 3, rules: [], ...o }) as Strategy
const R = (o: Partial<MarketRead> = {}) => ({ price: 60, trend: 'flat', move1h: 0, move24h: 0, rsi15m: 50, rsi1h: 50, support: null, resistance: null, atr1h: 0.5, last: { c: 60, up: true, rsi: 50, rsiWas: 50 }, range: [{ h: 4, hi: 60.5, lo: 59.5 }, { h: 12, hi: 61, lo: 59 }, { h: 24, hi: 60.6, lo: 57 }], ...o }) as MarketRead

test('a breakout: the nearer edge of its range, how far that is, and what counts once price is through', () => {
  const w = waitHere(S(), R(), 'SOL')!
  assert.deepEqual({ ...w, by: 0 }, { side: 'long', here: 'It waits for a close over 60.60', on: 'It waits for SOL to close over 60.60, 1.0% from here.', by: 0 })
  assert.equal(waitHere(S(), R({ price: 57.3 }), 'SOL')!.on, 'It waits for SOL to close under 57.00, 0.5% from here.')
  // Through it, and the candle hasn't closed: that's the moment to watch.
  assert.equal(waitHere(S(), R({ price: 60.7 }), 'SOL')!.on, 'SOL is over 60.60. It goes in if this 15-minute candle closes there.')
  assert.equal(waitHere(S(), R({ price: 60.7 }), 'SOL')!.here, 'It goes in if this 15-minute candle closes over 60.60')
  assert.equal(waitHere(S(), R({ price: 60.7, last: { c: 60.65, up: true, rsi: 60, rsiWas: 55 } }), 'SOL')!.on, 'SOL fits its rules right now.')
})

test('RSI, a level and a trend: what has to come, on the side that can still go', () => {
  const turn = S({ entry: 'reversal', rsi: 30, sides: ['long'] })
  const last = (rsi: number, rsiWas = rsi) => R({ last: { c: 60, up: false, rsi, rsiWas } })
  assert.deepEqual({ ...waitHere(turn, last(36.2), 'SOL')!, by: 0 }, { side: 'long', here: 'It waits for RSI under 30. It’s 36 now', on: 'It waits for SOL’s RSI to go under 30. It’s 36 now.', by: 0 })
  assert.equal(waitHere(turn, last(27.4), 'SOL')!.on, 'SOL’s RSI is 27. It waits for it to turn up.')
  assert.equal(waitHere(S({ entry: 'reversal', rsi: 30, sides: ['short'] }), last(64), 'SOL')!.on, 'It waits for SOL’s RSI to go over 70. It’s 64 now.')
  const level = S({ entry: 'level', withTrendOnly: true })
  assert.equal(waitHere(level, R({ trend: 'up', support: 58.4 }), 'SOL')!.on, 'It waits for SOL to come back to 58.40, 2.7% from here.')
  assert.equal(waitHere(level, R({ trend: 'up' }), 'SOL')!.on, 'It sees no level under SOL’s price yet.')
  // It came and turned, and RSI says it's no dip.
  assert.match(waitHere(level, R({ trend: 'up', support: 59.9, bouncedSupport: true, rsi15m: 51 }), 'SOL')!.on, /^On SOL it waits: RSI is 51/)
  const trend = S({ entry: 'trend', withTrendOnly: true })
  assert.equal(waitHere(trend, R({ trend: 'up' }), 'SOL')!.on, 'It waits for a dip on SOL to hold.')
  assert.equal(waitHere(trend, R({ trend: 'down' }), 'SOL')!.on, 'It waits for a bounce on SOL to turn down.')
})

test('something in front of it comes first: the trend, and an hour that ran', () => {
  const trend = S({ withTrendOnly: true })
  assert.equal(waitHere(trend, R(), 'SOL')!.on, 'On SOL it waits for a clear 1-hour trend.')
  assert.equal(waitHere(S({ withTrendOnly: true, sides: ['long'] }), R({ trend: 'down' }), 'SOL')!.here, 'It waits for the 1-hour trend to turn up')
  assert.equal(waitHere(S({ sides: ['long'] }), R({ move1h: 0.041 }), 'SOL')!.on, 'On SOL it waits for a calmer hour. It rose 4.1% in this one.')
  // Its other side is free, and that's the one it says.
  assert.equal(waitHere(S(), R({ move1h: 0.041 }), 'SOL')!.side, 'short')
})

test('your own conditions: the one that’s missing, in the words your rules use', () => {
  const cross = { a: { of: 'ema', tf: '1h', n: 9 }, is: 'crosses-above', b: { of: 'ema', tf: '1h', n: 21 } } as const
  const over = { a: { of: 'close', tf: '1h' }, is: 'above', b: { of: 'ema', tf: '1h', n: 200 } } as const
  const own = { long: [[cross, over]] } as unknown as Own
  const s = S({ entry: 'own', sides: ['long'], own })
  const now = (holds: (boolean | null)[], o: Partial<OwnNow> = {}) => R({ own: { at: 0, long: { met: false, began: false, inTime: true, rows: [cross, over].map((cond, i) => ({ cond, holds: holds[i], a: 60, b: 60.3 })), ...o } } as never })
  assert.equal(waitHere(s, now([false, true]), 'SOL')!.on, 'On SOL it waits until the 9 EMA crosses above the 21 EMA on the 1-hour chart.')
  assert.equal(waitHere(s, now([false, true]), 'SOL')!.here, 'It waits until the 9 EMA crosses above the 21 EMA on the 1-hour chart')
  assert.ok(waitHere(s, now([false, true]), 'SOL')!.by < waitHere(s, now([false, false]), 'SOL')!.by, 'one missing is nearer than two')
  assert.equal(waitHere(s, now([true, true], { began: true, met: true }), 'SOL')!.on, 'SOL fits its rules right now.')
  // True since before: it has to come again.
  assert.equal(waitHere(s, now([true, true], { met: true }), 'SOL')!.on, 'On SOL it’s true already. It goes in when it becomes true again.')
  assert.equal(waitHere(s, now([null, true]), 'SOL'), null, 'too few candles: nothing is said')
  assert.equal(waitHere(s, R(), 'SOL'), null, 'not read yet')
})

test('where it never goes, nothing is said', () => {
  assert.equal(waitOf(S({ sides: ['short'] }), R(), 'long', 'SOL'), null)
  assert.equal(waitHere(S({ only: true }), R(), 'ETH'), null)
  assert.ok(waitHere(S(), R(), 'ETH'), 'it practises on others too')
})

test('of several pairs, the nearest; one that’s held back only when they all are', () => {
  const s = S({ withTrendOnly: true })
  const pair = (symbol: string, o: Partial<MarketRead>) => ({ id: `pac-${symbol}`, symbol, read: R(o) })
  const far = pair('BTC', { trend: 'up', price: 59 })
  const near = pair('SOL', { trend: 'up', price: 60.4 })
  const flat = pair('ETH', { price: 60.59 })
  assert.equal(nearestOf(s, [flat, far, near])!.symbol, 'SOL')
  assert.equal(nearestOf(s, [flat])!.on, 'On ETH it waits for a clear 1-hour trend.')
  assert.equal(nearestOf(s, [flat, pair('HYPE', {})])!.symbol, 'ETH', 'in a tie, the first')
  assert.equal(nearestOf(s, []), null)
})

test('it says what it decides by, whatever the market does', () => {
  let x = 11
  const rnd = () => ((x = (x * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648)
  const or = <T,>(a: T, b: T) => (rnd() < 0.5 ? a : b)
  let yes = 0
  for (let i = 0; i < 6_000; i++) {
    const s = S({ entry: (['breakout', 'level', 'trend', 'reversal'] as const)[i % 4], withTrendOnly: rnd() < 0.5, sides: or(['long', 'short'], [or('long', 'short')]) as Strategy['sides'], rsi: 25 + Math.floor(rnd() * 15) })
    const price = 55 + rnd() * 10
    const r = R({
      price,
      trend: (['up', 'down', 'flat', null] as const)[Math.floor(rnd() * 4)],
      move1h: (rnd() - 0.5) * 0.09,
      rsi15m: rnd() * 100,
      support: or(price * (1 - rnd() * 0.03), null),
      resistance: or(price * (1 + rnd() * 0.03), null),
      bouncedSupport: rnd() < 0.3,
      rejectedResistance: rnd() < 0.3,
      heldPullbackUp: rnd() < 0.3,
      heldPullbackDown: rnd() < 0.3,
      last: { c: 55 + rnd() * 10, up: rnd() < 0.5, rsi: rnd() * 100, rsiWas: rnd() * 100 },
    } as Partial<MarketRead>)
    for (const side of ['long', 'short'] as const) {
      const goes = decide({ ...s, sides: s.sides.filter(k => k === side) }, r)
      const w = waitOf(s, r, side, 'SOL')
      if (goes) yes++
      assert.equal(w?.by === -1, goes != null, JSON.stringify({ s, r, side }))
      if (!w) {
        assert.ok(!s.sides.includes(side), `it says nothing on a side it takes: ${JSON.stringify({ s, r, side })}`)
        continue
      }
      if (!goes) assert.ok(w.by >= 0 && waitsFor(s, r, side, 'SOL'), 'it waits, and its rules say why')
      assert.match(w.on, /^[A-Z].*[^.]\.$/)
      assert.match(w.here, /^[A-Z].*[^.]$/)
      assert.doesNotMatch(w.on + w.here, /undefined|null|NaN|Infinity| {2}/)
    }
  }
  assert.ok(yes > 200, `${yes} said yes`)
})

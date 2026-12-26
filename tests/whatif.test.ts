import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ReplayTrade } from '../lib/client/replay'
import type { Candle } from '../lib/markets/types'
import { span, whatIfsOf } from '../lib/course/whatif'

const H = 3_600_000
const T0 = Date.UTC(2026, 11, 1, 0)
/** Candles from a list of closes; each opens at the last close and spans ±0.2%. */
const series = (closes: number[], bar = H): Candle[] =>
  closes.map((c, i) => {
    const o = i ? closes[i - 1] : c
    return { ts: T0 + i * bar, o, h: Math.max(o, c) * 1.002, l: Math.min(o, c) * 0.998, c, v: 1 }
  })
const trade = (over: Partial<ReplayTrade>): ReplayTrade => ({
  key: 't1', who: 'you', symbol: 'SOL', marketId: 'pac-SOL', side: 'long', leverage: 5, margin: 10, size: 50,
  entry: 100, exit: 98, stop: 98, target: null, openedAt: (T0 + 30 * H) / 1000, closedAt: (T0 + 33 * H) / 1000,
  pnl: -1.06, reason: 'stop', hi: 101, lo: 98, fees: 0.06, atLevel: false, chased: false, withTrend: true, move1h: 0.004, note: null, ...over,
})

/** A floor at 98 that held twice, a ceiling at 102 that held twice, then the entry at 100 on candle 30. */
const ranged = () => {
  const closes: number[] = []
  for (let i = 0; i < 30; i++) closes.push([100, 101, 102, 101, 100, 99, 98, 99][i % 8])
  return closes
}

test('no trade is always there, at $0, and says what yours was', () => {
  const cs = series([...ranged(), 100, 99, 98, 97])
  const { list } = whatIfsOf(trade({}), cs, '1h')
  const skip = list.find(w => w.key === 'skip')!
  assert.equal(skip.pnl, 0)
  assert.match(skip.line, /instead of −\$1\.06/)
})

test('a lower leverage scales the result, and is offered only above 3×', () => {
  const cs = series([...ranged(), 100, 99, 98, 97])
  const lev = whatIfsOf(trade({}), cs, '1h').list.find(w => w.key === 'lev')!
  assert.equal(lev.chip, '3× not 5×')
  assert.equal(lev.pnl, Math.round(((-1.06 * 3) / 5) * 100) / 100)
  assert.deepEqual(lev.rule, { key: 'leverage', value: 3, text: '3× at most' })
  assert.equal(whatIfsOf(trade({ leverage: 3 }), cs, '1h').list.some(w => w.key === 'lev'), false)
  // A liquidation is a different path at a lower leverage: not offered.
  assert.equal(whatIfsOf(trade({ reason: 'liquidated' }), cs, '1h').list.some(w => w.key === 'lev'), false)
})

test('a take profit at the level ahead fills when price reaches it, and is honest when it does not', () => {
  // Price rises to the ceiling after the entry, then falls back: the take profit at the level wins.
  const up = series([...ranged(), 100, 101, 102.5, 101, 99, 97.5])
  const t = trade({ exit: 98, stop: 98, closedAt: (T0 + 35 * H) / 1000 })
  const tp = whatIfsOf(t, up, '1h').list.find(w => w.key === 'target')
  assert.ok(tp, 'offered when a level stood ahead')
  assert.equal(tp!.exit?.how, 'target')
  assert.ok(tp!.pnl > 0)
  assert.match(tp!.line, /filled \d+ hours? in/)
})

test('one its rule closed ends there in its versions too, unless their own exit came first', () => {
  const cs = series([...ranged(), 100, 101, 100.5, 101, 101, 101, 101])
  const tp = whatIfsOf(trade({ who: 'agent', reason: 'rule', exit: 100.5, stop: 95, closedAt: (T0 + 33 * H) / 1000, pnl: 0.19 }), cs, '1h').list.find(w => w.key === 'target')!
  assert.deepEqual([tp.exit?.how, tp.exit?.ms, tp.exit?.p], ['close', T0 + 33 * H, 100.5])
})

test('its pick is made from the entry, not from how it turned out', () => {
  const cs = series([...ranged(), 100, 99, 98, 97])
  // Against the trend: its pick is no trade, whatever the other moves would have made.
  assert.equal(whatIfsOf(trade({ withTrend: false }), cs, '1h').pick, 'skip')
})

test('spans read as words', () => {
  assert.equal(span(60_000), 'a minute')
  assert.equal(span(40 * 60_000), '40 minutes')
  assert.equal(span(3 * H), '3 hours')
  assert.equal(span(72 * H), '3 days')
})

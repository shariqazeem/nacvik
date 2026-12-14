import { test } from 'node:test'
import assert from 'node:assert/strict'
import { heldWithoutStop, lessonOf, movesOf, pickTf, realChartLessons, summaryOf, windowOf, type ReplayTrade } from '../lib/client/replay'
import type { Candle } from '../lib/markets/types'

const H = 3_600_000
const T0 = Date.UTC(2026, 11, 1, 0)
/** Hourly candles from a list of closes; each candle opens at the last close and spans ±0.2%. */
const series = (closes: number[]): Candle[] => closes.map((c, i) => {
  const o = i ? closes[i - 1] : c
  return { ts: T0 + i * H, o, h: Math.max(o, c) * 1.002, l: Math.min(o, c) * 0.998, c, v: 1 }
})
const trade = (over: Partial<ReplayTrade>): ReplayTrade => ({
  key: 't1', who: 'you', symbol: 'SOL', marketId: 'pac-SOL', side: 'long', leverage: 3, margin: 6, size: 18,
  entry: 100, exit: 98, stop: 98, target: null, openedAt: (T0 + 10 * H) / 1000, closedAt: (T0 + 16 * H) / 1000,
  pnl: -0.37, reason: 'stop', hi: 103, lo: 98, fees: 0.01, atLevel: true, chased: false, withTrend: true, move1h: 0.004, note: null, ...over,
})

test('the frame fits the trade in 20 to 60 candles', () => {
  assert.equal(pickTf(3600), '5m')
  assert.equal(pickTf(6 * 3600), '15m')
  assert.equal(pickTf(30 * 3600), '1h')
  assert.equal(pickTf(5 * 86_400), '4h')
  const w = windowOf(trade({}), '1h', T0 + 1000 * H)
  assert.ok(w.from < T0 + 10 * H && w.to > T0 + 16 * H)
})

test('a trade that closed moments ago: its window holds still for a whole candle', () => {
  const t = trade({ closedAt: (T0 + 16 * H) / 1000 })
  const a = windowOf(t, '1m', T0 + 16 * H + 3 * 60_000 + 1_000)
  const b = windowOf(t, '1m', T0 + 16 * H + 3 * 60_000 + 59_000)
  assert.deepEqual(a, b, 'the same request for the whole minute')
  assert.equal(a.to, T0 + 16 * H + 4 * 60_000)
})

test('a stopped trade that ran 3% first: four moves right, the wait cost what it gave back', () => {
  const cs = series([...Array(10).fill(100), 101, 102, 103, 101, 99.5, 98.4, 97.9, 97, 96, 95, 94, 93])
  const t = trade({})
  const m = movesOf(t, cs, '1h')
  assert.deepEqual(m.map(x => x.key), ['setup', 'entry', 'stop', 'wait', 'exit'])
  const wait = m.find(x => x.key === 'wait')!
  assert.equal(wait.verdict, 'cost')
  // Up $0.53 at $103 (18 × 3% − fees), then −$0.37: it gave back $0.90.
  assert.equal(wait.cost, 0.9)
  assert.equal(summaryOf(m), 'Four moves right. One cost you $0.90.')
})

test('held without the stop, the same trade is worth what the last candle says, and the lesson says so', () => {
  const cs = series([...Array(10).fill(100), 101, 102, 103, 101, 99.5, 98.4, 97.9, 97, 96, 95, 94, 93])
  const t = trade({})
  const held = heldWithoutStop(t, cs, '1h')!
  assert.ok(held.worse)
  // 18 × (93 − 100) / 100 − fees both ways.
  assert.equal(held.pnl, -1.27)
  const l = lessonOf(t, movesOf(t, cs, '1h'), held, null, null)
  assert.equal(l.you, 'A take profit keeps a run you already had.')
  assert.match(l.price, /^This lesson cost \$0\.37\. You’d chosen up to \$0\.\d\d\.$/)
})

test('a take profit at a level: all five moves right, and the lesson names the level', () => {
  const t = trade({ exit: 104, target: 104, reason: 'target', pnl: 0.71, hi: 104.2 })
  const cs = series([...Array(10).fill(100), 101, 102, 103, 104, 104.2, 104])
  const m = movesOf(t, cs, '1h')
  assert.equal(summaryOf(m), 'All five moves right.')
  assert.equal(lessonOf(t, m, null, null, null).you, 'Waiting for the level paid.')
  assert.match(lessonOf(t, m, null, [{ key: 'level', text: 'buy SOL at a level it has held.' }], null).agent, /^Buy SOL at a level it has held\.$/)
})

test('a chase that lost is a cost, and a trade with no stop says it had none', () => {
  const t = trade({ chased: true, atLevel: false, move1h: 0.031, withTrend: true })
  const m = movesOf(t, series(Array(24).fill(100)), '1h')
  assert.equal(m.find(x => x.key === 'entry')!.verdict, 'cost')
  assert.equal(lessonOf(t, m, null, null, null).you, 'Chasing a run. The stop held it.')
  const bare = trade({ stop: null, reason: 'manual', pnl: -1.2, exit: 93.4 })
  const mb = movesOf(bare, series(Array(24).fill(100)), '1h')
  assert.equal(mb.find(x => x.key === 'stop')!.line, 'No stop on the order.')
  assert.equal(lessonOf(bare, mb, null, null, null).price, 'This lesson cost $1.20, with no stop to cap it.')
})

test('a trade that ends at $0.00 is even: no loss, no cost, said the way the result shows it', () => {
  const t = trade({ exit: 100.01, reason: 'manual', pnl: -0.004, hi: 100.05, lo: 99.95, withTrend: false, chased: false, atLevel: false })
  const m = movesOf(t, series(Array(24).fill(100)), '1h')
  assert.ok(m.every(x => x.verdict !== 'cost'), 'nothing cost money')
  assert.equal(lessonOf(t, m, null, null, null).you, 'You closed it by hand, at $0.00.')
  const its = { ...t, who: 'agent' as const, call: true }
  assert.equal(lessonOf(its, movesOf(its, series(Array(24).fill(100)), '1h'), null, null, null).you, 'Closed early, at even.')
})

test('lessons on real charts find a 2% stop that filled before price kept falling', () => {
  const closes = [...Array(60).fill(0).map((_, i) => 100 + Math.sin(i / 3)), 100, 99.5, 98.6, 97.7, 97, 96.2, 95.5, 95, 94.4, 94, 93.5, 93, 92.6, 92.2, 92, 91.8, 91.5, 91.2, 91, 90.8]
  const ls = realChartLessons('SOL', 'pac-SOL', series(closes))
  const stop = ls.find(l => l.key === 'ex-stop')
  assert.ok(stop, 'found the stop lesson')
  assert.equal(stop!.reason, 'stop')
  assert.ok(stop!.pnl < 0 && stop!.pnl > -1.5)
  assert.ok(stop!.example && stop!.example.candles.length > 20)
})

test('its calls speak in its voice, and a call or an example never prices a win as money made', () => {
  const cs = series([...Array(10).fill(100), 101, 102, 103, 104, 104.2, 104])
  // Its call at a level, closed at its take profit: "its", "worked", and the price is its risk, with no money.
  const call = trade({ who: 'agent', call: true, exit: 104, target: 104, reason: 'target', pnl: 0.71, hi: 104.2 })
  const mc = movesOf(call, cs, '1h')
  assert.equal(mc.find(x => x.key === 'wait')!.line, 'It reached its take profit at $104.00.')
  const lc = lessonOf(call, mc, null, null, null)
  assert.equal(lc.you, 'Waiting for the level worked.')
  assert.match(lc.price, /^Practice money on this one\. It risked up to \$0\.\d\d\.$/)
  assert.doesNotMatch(lc.price, /made|paid|\+\$/)
  // Its call stopped out: its stop, the loss it chose.
  const stopped = trade({ who: 'agent', call: true, atLevel: false, withTrend: null, hi: 100.1 })
  const ms = movesOf(stopped, series(Array(24).fill(100)), '1h')
  assert.match(ms.find(x => x.key === 'exit')!.line, /The loss it chose\.$/)
  assert.equal(lessonOf(stopped, ms, null, null, null).you, 'Its stop ended it at a loss it chose.')
  assert.match(lessonOf(stopped, ms, null, null, null).price, /^Practice money on this one\. Its stop kept it to \$0\.37/)
  // An example on a real chart that won: no money, never "paid".
  const ex = trade({ exit: 104, target: 104, reason: 'target', pnl: 0.71, hi: 104.2, example: { title: 'At a level', candles: cs, tf: '1h', level: 100 } })
  const le = lessonOf(ex, movesOf(ex, cs, '1h'), null, null, null)
  assert.equal(le.you, 'Waiting for the level worked.')
  assert.match(le.price, /^No money on this one\./)
})

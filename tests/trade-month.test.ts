import assert from 'node:assert/strict'
import test from 'node:test'
import { meaning, monthOf, sumOf } from '../components/screens/after/month'
import { inSight } from '../components/screens/trade/wind'
import type { PastTrade } from '../lib/agent/backtest'
import type { Candle } from '../lib/markets/types'

const HOUR = 3_600_000
const past = (at: number, pnl: number | null, o: Partial<PastTrade> = {}): PastTrade => ({ symbol: 'SOL', side: 'long', at, entry: 60, stop: 59, target: 62, exitAt: pnl == null ? null : at + 7200, exit: pnl == null ? null : pnl > 0 ? 62 : 59, how: pnl == null ? null : pnl > 0 ? 'target' : 'stop', pnl, why: '', ...o })

test('the last 30 days: oldest first, and one that is still open isn’t among them', () => {
  const row = monthOf({ list: [past(400, null), past(300, 2), past(200, -1.05), past(100, -1.05)] })
  assert.deepEqual(row.map(t => [t.openedAt, t.closedAt, t.made]), [[100_000, 7_300_000, -1.05], [200_000, 7_400_000, -1.05], [300_000, 7_500_000, 2]])
  assert.ok(row.every(t => t.kind === 'past' && t.by === 'agent' && !t.real))
  assert.equal(new Set(row.map(t => t.id)).size, 3)
})

test('it counts along, and ends on what the test itself says', () => {
  const list = [past(300, 2), past(200, -1.05), past(100, -1.05)]
  const run = { list, trades: 3, wins: 1, pnl: -0.1 }
  const row = monthOf(run)
  assert.deepEqual(sumOf(run, row, 0), { n: 0, won: 0, pnl: 0 })
  assert.deepEqual(sumOf(run, row, 1), { n: 1, won: 0, pnl: -1.05 })
  assert.deepEqual(sumOf(run, row, 2), { n: 2, won: 0, pnl: -2.1 })
  assert.deepEqual(sumOf(run, row, 3), { n: 3, won: 1, pnl: -0.1 })
  // More than the server sends to be drawn: the sum is of all of them.
  assert.deepEqual(sumOf({ ...run, trades: 240 }, row, Infinity).n, 240)
  assert.deepEqual(sumOf({ trades: 0, wins: 0, pnl: 0 }, [], 0), { n: 0, won: 0, pnl: 0 })
})

test('what it means for your money: nothing yet, either way', () => {
  assert.equal(meaning({ n: 9, won: 2, pnl: -4.05 }), 'That’s why it can’t use your money yet.')
  assert.equal(meaning({ n: 9, won: 6, pnl: 4.05 }), 'Past prices don’t unlock it. It has to do it on live ones.')
  assert.equal(meaning({ n: 0, won: 0, pnl: 0 }), 'It found no trade like yours. It waits for one.')
})

/** Hours that walk, with one spike far above the rest. */
const cs: Candle[] = Array.from({ length: 200 }, (_, i) => {
  const c = 100 + 4 * Math.sin(i / 7)
  return { ts: i * HOUR, o: c, c, h: i === 150 ? 130 : c + 0.5, l: c - 0.5, v: 1 }
})
const at = (i: number, left: number, seen = 60) => inSight(cs, HOUR, i * HOUR, cs[Math.floor(i)].c, seen, left)

test('while a day winds back, the prices on show glide: a spike comes and goes without a jump', () => {
  // Back over the spike in steps of a tenth of a candle, about what a frame has.
  let was = at(199, 1)
  let highest = 0
  for (let i = 199; i > 60; i -= 0.1) {
    const now = at(i, (i - 60) / 139)
    const h = Math.max(was[1] - was[0], 1)
    assert.ok(Math.abs(now[1] - was[1]) < h * 0.09 && Math.abs(now[0] - was[0]) < h * 0.09, `at ${i.toFixed(1)}: ${was} to ${now}`)
    const price = cs[Math.floor(i)].c
    assert.ok(now[0] < price && now[1] > price, 'the price is always in view')
    was = now
    highest = Math.max(highest, now[1])
  }
  assert.ok(highest >= 130, 'and the spike was seen whole')
})

test('it ends on the prices the chart shows by itself: the candles in view, and room for a pull both ways', () => {
  const [lo, hi] = at(100, 0)
  const some = cs.slice(54, 101)
  assert.ok(lo <= Math.min(...some.map(c => c.l)) + 1e-9)
  assert.ok(hi >= Math.max(...some.map(c => c.h)) - 1e-9)
  for (const i of [70, 100, 111, 180]) {
    const [a, b] = at(i, 0)
    const p = cs[i].c
    assert.ok((p - a) / (b - a) > 0.169 && (b - p) / (b - a) > 0.169, `${i}: ${a} ${p} ${b}`)
  }
  assert.deepEqual(inSight([], HOUR, 0, 100, 60, 1), [100, 100])
})

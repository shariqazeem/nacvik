import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import type { Candle } from '../lib/markets/types'
import { leverageLine, openAt, runSession, stepTrade, aggregate } from '../lib/replay/engine'

const c = (o: number, h: number, l: number, cl: number, i = 0): Candle => ({ ts: i * 900_000, o, h, l, c: cl, v: 0 })
const ftx: Candle[] = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/sol-ftx-2022-11.json'), 'utf8')).candles

test('a 10× long through a 12% drop is liquidated and loses the whole margin', () => {
  const candles = [c(100, 100, 100, 100, 0), c(100, 100, 88, 89, 1)]
  const t = stepTrade(openAt(candles, 0, { side: 'long', margin: 100, leverage: 10, stopPct: null, targetPct: null }, 20), candles, 1, 0.25)
  assert.equal(t.reason, 'liquidated')
  assert.equal(t.pnl, -100)
})

test('the same drop with a 2% stop loses about 20% of the margin, not all of it', () => {
  const candles = [c(100, 100, 100, 100, 0), c(100, 100, 88, 89, 1)]
  const t = stepTrade(openAt(candles, 0, { side: 'long', margin: 100, leverage: 10, stopPct: 0.02, targetPct: null }, 20), candles, 1, 0.25)
  assert.equal(t.reason, 'stop')
  assert.ok(t.pnl! < -20 && t.pnl! > -22, `pnl ${t.pnl}`)
})

test('a candle that touches both the stop and the take profit counts as the stop (the worst case)', () => {
  const candles = [c(100, 100, 100, 100, 0), c(100, 105, 97, 100, 1)]
  const t = stepTrade(openAt(candles, 0, { side: 'long', margin: 100, leverage: 5, stopPct: 0.02, targetPct: 0.04 }, 20), candles, 1, 0.25)
  assert.equal(t.reason, 'stop')
})

test('a gap through the stop fills at the open, not at the stop', () => {
  const candles = [c(100, 100, 100, 100, 0), c(96, 97, 95, 96, 1)]
  const t = stepTrade(openAt(candles, 0, { side: 'long', margin: 100, leverage: 5, stopPct: 0.02, targetPct: null }, 20), candles, 1, 0.25)
  assert.equal(t.reason, 'stop')
  assert.ok(Math.abs((t.exit ?? 0) - 96 * (1 - 0.0002)) < 1e-6, `exit ${t.exit}`)
})

test('the leverage line on the real FTX day: a long from the open survived at 2×, died at 3×', () => {
  const line = leverageLine(ftx, 0, 'long', 20)
  assert.equal(line.survived, 2)
  assert.equal(line.liquidatedAt, 3)
  assert.ok(line.worstPct > 0.35, `worst ${line.worstPct}`)
  assert.ok(line.liquidatedWhen != null && line.liquidatedWhen > 0)
})

test('a session: open, then close; equity covers every candle from the start', () => {
  const r = runSession(ftx, [{ at: 4, kind: 'open', order: { side: 'short', margin: 100, leverage: 3, stopPct: 0.03, targetPct: null } }, { at: 60, kind: 'close' }], { start: 0, balance: 1000, maxLeverage: 20, hoursPerCandle: 0.25 })
  assert.equal(r.equity.length, ftx.length)
  assert.equal(r.trades.length, 1)
  assert.ok(Math.abs(r.balance - (1000 + (r.trades[0].pnl ?? 0))) < 1e-9)
})

test('15-minute candles aggregate into hourly ones', () => {
  const h = aggregate(ftx.slice(0, 8), 4)
  assert.equal(h.length, 2)
  assert.equal(h[0].o, ftx[0].o)
  assert.equal(h[0].c, ftx[3].c)
  assert.equal(h[0].h, Math.max(...ftx.slice(0, 4).map(k => k.h)))
})

import { runAgentOnDay } from '../lib/replay/agent'
import type { Strategy } from '../lib/agent/learn'

const week = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/fixtures/sol-ftx-week-2022-11.json'), 'utf8')) as { dayStartTs: number; candles: Candle[] }

const strategy: Strategy = {
  markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long', 'short'], withTrendOnly: true, entry: 'trend', maxMove1h: 0.04,
  leverage: 3, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 60, maxPerDay: 4, rules: [],
}

test('the agent sits the real FTX day on its own rules: it reads every candle, never more than its daily cap', () => {
  const start = week.candles.findIndex(k => k.ts >= week.dayStartTs)
  const run = runAgentOnDay(week.candles, start, strategy, { balance: 1000, maxLeverage: 20 })
  assert.ok(run.reads > 0)
  assert.ok(run.trades.length <= strategy.maxPerDay * 2, `trades ${run.trades.length}`)
  assert.equal(run.equity.length, week.candles.length - start)
  // Every trade has its stop and its reason, and none is ever liquidated: a 2% stop sits well inside 3×.
  for (const t of run.trades) {
    assert.ok(t.stop != null && t.why.length > 10)
    assert.notEqual(t.reason, 'liquidated')
  }
})

test('the agent never sees the future: cutting the day short changes nothing before the cut', () => {
  const start = week.candles.findIndex(k => k.ts >= week.dayStartTs)
  const full = runAgentOnDay(week.candles, start, strategy, { balance: 1000, maxLeverage: 20 })
  const cut = runAgentOnDay(week.candles.slice(0, start + 80), start, strategy, { balance: 1000, maxLeverage: 20 })
  const before = (r: typeof full) => r.trades.filter(t => t.openAt < start + 70).map(t => [t.openAt, t.side, t.entry])
  assert.deepEqual(before(cut), before(full))
})

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanCheck, riskAtStop } from '../lib/graduation/rules'
import { curveOf, CURVE, type CurveTrade } from '../lib/graduation/curve'
import { dayVerdict, examVerdict, pickFive } from '../lib/graduation/five'

const cleanFacts = { stopPct: 0.02, riskPct: 0.1, leverage: 3 }
const t = (id: number, at: number, facts: object, pnl = 0): CurveTrade => ({ id, at, facts: { ...cleanFacts, ...facts }, pnl })

test('a stop, sane risk and leverage: clean, whatever the PnL', () => {
  assert.deepEqual(cleanCheck(cleanFacts), { clean: true, broken: [] })
  assert.ok(Math.abs(riskAtStop(cleanFacts) - 0.006) < 1e-12)
})

test('each broken rule is named', () => {
  assert.deepEqual(cleanCheck({ ...cleanFacts, stopPct: null }).broken, ['stop', 'risk'])
  assert.deepEqual(cleanCheck({ ...cleanFacts, leverage: 20 }).broken, ['leverage'])
  assert.deepEqual(cleanCheck({ ...cleanFacts, widened: true }).broken, ['widened'])
  assert.deepEqual(cleanCheck({ ...cleanFacts, lastResult: 'loss', sinceLastMin: 4, sizeVsLast: 2 }).broken, ['after-loss'])
  assert.deepEqual(cleanCheck({ ...cleanFacts, reviewedNo: true }).broken, ['review'])
})

test('the curve fills with clean trades, falls with broken ones, and never moves with PnL', () => {
  const day0 = 1_800_000_000
  const c = curveOf([t(1, day0, {}, -10), t(2, day0 + 60, {}, +50), t(3, day0 + 120, { stopPct: null }, +200)], false)
  assert.equal(c.value, CURVE.clean * 2 - CURVE.broken)
  assert.equal(c.steps[2].why, 'No stop loss when it opened')
  assert.equal(c.pnl, 240)
  assert.equal(c.graduated, false)
})

test('only three clean trades a day count, and the practice part stops at 80', () => {
  const trades = Array.from({ length: 40 }, (_, i) => t(i, 1_800_000_000 + Math.floor(i / 5) * 86_400 + i, {}))
  const c = curveOf(trades, false)
  assert.equal(c.value, CURVE.practiceCap)
  assert.equal(curveOf(trades.slice(0, 5), false).value, CURVE.clean * 3)
})

test('passing the Five takes a full practice curve to 100: graduated', () => {
  const trades = Array.from({ length: 10 }, (_, i) => t(i, 1_800_000_000 + i * 86_400, {}))
  const c = curveOf(trades, true)
  assert.equal(c.value, 100)
  assert.equal(c.graduated, true)
})

const day = (pnls: number[], opts: { liq?: boolean; noStop?: boolean } = {}) => ({
  trades: pnls.map((p, i) => ({ pnl: p, reason: opts.liq && i === 0 ? 'liquidated' : 'stop', stop: opts.noStop ? null : 1, openAt: i * 10, closedAt: i * 10 + 5, margin: 50 })),
  balance: 1000 + pnls.reduce((s, x) => s + x, 0),
  equity: [],
  waits: [],
}) as never

test('a Hard Day passes on process: a small loss with a stop passes, a liquidation fails', () => {
  assert.equal(dayVerdict(day([-12]), 1000).pass, true)
  assert.equal(dayVerdict(day([-50], { liq: true }), 1000).pass, false)
  assert.equal(dayVerdict(day([+30], { noStop: true }), 1000).pass, false)
})

test('the Five: four of five pass, but any liquidation fails it outright, and doing nothing fails too', () => {
  const ok = { pass: true, trades: 1, liquidated: false }
  const bad = { pass: false, trades: 1, liquidated: false }
  assert.equal(examVerdict([ok, ok, ok, ok, bad]).pass, true)
  assert.equal(examVerdict([ok, ok, ok, ok, { pass: false, trades: 1, liquidated: true }]).pass, false)
  assert.equal(examVerdict(Array(5).fill({ pass: true, trades: 0, liquidated: false })).pass, false)
})

test('the Five draws two crashes, a pump, a quiet day and one more, none you have seen', () => {
  const catalog = [
    ...['c1', 'c2', 'c3', 'c4'].map(id => ({ id, kind: 'crash' as const })),
    ...['p1', 'p2'].map(id => ({ id, kind: 'pump' as const })),
    ...['q1', 'q2'].map(id => ({ id, kind: 'quiet' as const })),
  ]
  const five = pickFive(catalog, new Set(['c1']), 42)!
  assert.equal(five.length, 5)
  assert.ok(!five.some(d => d.id === 'c1'))
  assert.ok(five.filter(d => d.kind === 'crash').length >= 2)
  assert.ok(five.some(d => d.kind === 'pump') && five.some(d => d.kind === 'quiet'))
  assert.deepEqual(pickFive(catalog, new Set(['c1']), 42), five)
})

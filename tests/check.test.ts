import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkOf, lessonLead, type CheckDraft } from '../lib/course/check'
import { numbered, type DebriefTrade } from '../lib/course/debrief'
import type { PlayRule, RuleCtx } from '../lib/course/rules'

const T0 = 1_800_000_000
let id = 100
function trade(o: Partial<DebriefTrade> = {}): DebriefTrade {
  return { id: id++, symbol: 'SOL', side: 'long', leverage: 3, margin: 20, size: 60, entry: 100, exit: 99, stop: 98, target: null, pnl: -1, fees: 0.048, opened_at: T0 + id, closed_at: T0 + id + 600, reason: 'manual', context: { withTrend: true, chased: false, atLevel: false }, ...o }
}
// $20 at 3× on SOL at $100, a 2% stop: −$1.25 at the stop with fees and slippage.
const draft: CheckDraft = { symbol: 'SOL', side: 'long', lev: 3, margin: 20, size: 60, price: 100, stop: 98, stopUsd: 1.25, target: null, fee: 0.024, liq: 67 }
const calm: RuleCtx = { withTrend: true, chased: false, atLevel: false, move1h: 0.004, lastResult: 'win', sinceLastMin: 200 }

test('after a loss: the minutes since it, and what your trades like this one lost', () => {
  const after = (pnl: number) => trade({ pnl, context: { lastResult: 'loss', sinceLastMin: 5, withTrend: true } })
  const history = numbered([trade(), after(-2.4), after(-2.4), after(-2.4), after(-2.4)])
  const c = checkOf(draft, { ...calm, lastResult: 'loss', sinceLastMin: 6 }, history, [])!
  assert.equal(c.kind, 'after-loss')
  assert.equal(c.line, 'This is 6 minutes after a loss on SOL. Your 4 trades like that lost $9.60.')
  assert.equal(c.watch?.n, 5)
  assert.equal(c.key, 'wait-after-loss')
})

test('the first time after a loss: that loss in dollars, and its replay to watch', () => {
  const history = numbered([trade({ pnl: 0.4 }), trade({ pnl: -0.12 })])
  const c = checkOf(draft, { ...calm, lastResult: 'loss', sinceLastMin: 6 }, history, [])!
  assert.equal(c.line, 'This is 6 minutes after a loss on SOL. That one lost $0.12. I wait an hour after a loss.')
  assert.deepEqual(c.watch, { id: history[1].t.id, n: 2 })
})

test('a small loss reads to the cent, as its result card showed it; the chart says at least a minute', () => {
  const history = numbered([trade({ pnl: -0.037 })])
  const c = checkOf(draft, { ...calm, lastResult: 'loss', sinceLastMin: 0 }, history, [])!
  assert.equal(c.line, 'This is a minute after a loss on SOL. That one lost $0.04. I wait an hour after a loss.')
  assert.equal(c.ruler?.label, '1 min after a loss')
})

test('chasing with no history behind it: this trade’s own numbers', () => {
  const c = checkOf(draft, { ...calm, chased: true, move1h: 0.031 }, numbered([trade()]), [], [{ price: 98.6, role: 'support', touches: 3 }])!
  assert.equal(c.kind, 'chase')
  assert.equal(c.line, 'SOL ran 3.1% in the last hour. The level is 1.4% below. A pullback to it costs you $0.84.')
  assert.deepEqual(c.ruler, { a: 100, b: 98.6, label: '1.4% to the level', tone: 'agent' })
  // At the level, a run isn't a chase.
  assert.equal(checkOf(draft, { ...calm, chased: true, move1h: 0.031, atLevel: true }, [], []), null)
})

test('only the first match speaks, and a calm draft says nothing', () => {
  const both = checkOf(draft, { ...calm, lastResult: 'loss', sinceLastMin: 10, withTrend: false, trend: 'down' }, [], [])!
  assert.equal(both.kind, 'after-loss')
  assert.equal(checkOf(draft, calm, numbered([trade(), trade()]), []), null)
})

test('against the trend, leverage above your usual, and a stop wider than your rule', () => {
  const against = checkOf(draft, { ...calm, withTrend: false, trend: 'down' }, numbered([trade({ pnl: -0.5, context: { withTrend: false } })]), [])!
  assert.equal(against.line, 'This long is against SOL’s 1-hour trend, which is down. Your one trade like that lost $0.50.')
  const usual = numbered([trade(), trade(), trade()])
  const lev = checkOf({ ...draft, lev: 5, size: 100, liq: 80.4 }, calm, usual, [])!
  assert.equal(lev.kind, 'leverage')
  assert.match(lev.line, /^5× is above your usual 3×\./)
  const rule: PlayRule = { key: 'stop-max', text: 'A stop no wider than 2%.', value: 0.02, source: 'lesson', fromTrade: 1, at: T0, active: true }
  const wide = checkOf({ ...draft, stop: 97 }, calm, [], [rule])!
  assert.equal(wide.kind, 'stop')
  assert.equal(wide.line, 'Your stop is 3% away. Your rule, from trade 1: a stop no wider than 2%. That’s $0.60 more at the stop.')
  assert.equal(wide.rule, rule)
})

test('the course’s first measure follows the lesson', () => {
  const fmt = (p: number) => p.toFixed(2)
  const stop = lessonLead('stop', draft, [], fmt) as { line: string }
  assert.equal(stop.line, 'If price gets to 98.00, this trade loses $1.25, fees in. You choose that number before you open.')
  assert.equal(lessonLead('leverage', draft, [], fmt), null)
  const cost = lessonLead('cost', draft, [], fmt) as { line: string }
  assert.equal(cost.line, '$0.048 in fees, open and close. SOL has to rise 0.08% before you make anything.')
  const exit = lessonLead('exit', draft, [{ price: 102.1, role: 'resistance', touches: 2 }], fmt) as { line: string }
  assert.equal(exit.line, 'No take profit yet. The next level is 2.1% up: +$1.21 there, fees in.')
})

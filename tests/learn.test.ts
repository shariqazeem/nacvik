import { test } from 'node:test'
import assert from 'node:assert/strict'
import { learn, noteFor, MIN_TRADES } from '../lib/agent/learn'
import type { Position } from '../lib/practice/book'

let n = 0
const t0 = 1_800_000_000
function trade(over: Partial<Position> & { ctx?: object }): Position {
  n++
  const { ctx, ...rest } = over
  const base: Position = {
    id: n, wallet: 'w', who: 'you', market_id: 'pac-SOL', symbol: 'SOL', kind: 'perp', side: 'long', leverage: 3, max_leverage: 20,
    margin: 100, size: 300, qty: 3, entry: 100, liq: 69, stop: null, target: null, fee_open: 0.15, funding: 0, funded_at: t0,
    liquidity: null, status: 'closed', opened_at: t0 + n * 7200, closed_at: t0 + n * 7200 + 1800, exit: 101, fee_close: 0.15,
    pnl: 2.7, reason: 'manual', hi: 102, lo: 99, context: null, note: null,
  }
  return { ...base, ...rest, context: ctx ? JSON.stringify(ctx) : null }
}

const winners = [1, 2, 3].map(() =>
  trade({ pnl: 12, leverage: 3, stop: 98, target: 104, exit: 104, reason: 'target', ctx: { side: 'long', leverage: 3, riskPct: 0.1, stopPct: 0.02, targetPct: 0.04, withTrend: true, atLevel: true, chased: false, atr1h: 0.012 } }),
)
const losers = [1, 2, 3].map(() =>
  trade({ market_id: 'sol-BONKMINT', symbol: 'BONK', pnl: -60, leverage: 20, stop: null, exit: 97, ctx: { side: 'long', leverage: 20, riskPct: 0.3, stopPct: null, withTrend: false, chased: true, move1h: 0.07, atr1h: 0.02 } }),
)

test('needs five trades before it has a strategy', () => {
  const l = learn(winners.slice(0, 2))
  assert.equal(l.needed, MIN_TRADES - 2)
  assert.equal(l.strategy, null)
})

test('finds the mistakes that cost money, biggest first', () => {
  const l = learn([...winners, ...losers])
  const keys = l.mistakes.map(m => m.key)
  for (const k of ['leverage', 'no-stop', 'chasing', 'against-trend']) assert.ok(keys.includes(k), `missing ${k}: ${keys}`)
  assert.ok(l.mistakes.every(m => m.impact < 0))
  assert.equal(l.mistakes[0].impact <= l.mistakes[l.mistakes.length - 1].impact, true)
})

test('finds the best moves', () => {
  const keys = learn([...winners, ...losers]).best.map(b => b.key)
  for (const k of ['with-trend', 'at-level', 'planned', 'market', 'leverage-band']) assert.ok(keys.includes(k), `missing ${k}: ${keys}`)
})

test('the strategy keeps what works and fixes what costs', () => {
  const s = learn([...winners, ...losers]).strategy!
  assert.deepEqual(s.markets.map(m => m.symbol), ['SOL'])
  assert.ok(s.leverage <= 5, `leverage ${s.leverage}`)
  assert.equal(s.entry, 'level')
  assert.equal(s.withTrendOnly, true)
  assert.equal(s.maxMove1h, 0.02)
  assert.ok(s.stopPct > 0 && s.targetPct >= 1.5 * s.stopPct)
  assert.ok(s.rules.some(r => r.includes('chasing')))
  assert.ok(s.rules.some(r => r.includes('high-leverage')))
})

test('a note for a liquidation without a stop says both', () => {
  const p = trade({ pnl: -100, reason: 'liquidated', leverage: 20, liq: 97.5, stop: null })
  const note = noteFor(p)
  assert.match(note.bad[0], /Liquidated/)
  assert.match(note.bad[1], /stop loss/)
})

test('the strategy reads as a few short rules, each with its own numbers, costliest first', () => {
  const s = learn([...winners, ...losers]).strategy!
  const lines = s.lines!
  assert.ok(lines.length >= 4 && lines.length <= 6, `${lines.length} lines`)
  const stop = lines.find(l => l.key === 'stop')!
  assert.match(stop.text, /^Always set a stop loss, about 2% away\.$/)
  assert.match(stop.why ?? '', /3 trades without one lost \$180\.00/)
  const lev = lines.find(l => l.key === 'leverage')!
  assert.match(lev.text, /^\d+× or less\.$/)
  // Every line is short enough to read in a glance.
  assert.ok(lines.every(l => l.text.length <= 60), lines.map(l => l.text).join(' | '))
  // A rule that cut a mistake comes before one that didn't.
  const firstPlain = lines.findIndex(l => !(l.impact != null && l.impact < 0))
  const lastCost = lines.map(l => l.impact != null && l.impact < 0).lastIndexOf(true)
  assert.ok(firstPlain === -1 || lastCost < firstPlain)
})

const ctx = (over: object = {}) => ({ side: 'long', leverage: 3, riskPct: 0.1, stopPct: 0.02, ...over })

test('your reasons: the one that pays and the one that costs, from the “because” you gave', () => {
  const dips = [1, 2].map(() => trade({ pnl: 15, ctx: ctx({ because: 'dip' }) }))
  const hunches = [1, 2].map(() => trade({ pnl: -20, ctx: ctx({ because: 'hunch' }) }))
  const l = learn([...dips, ...hunches, trade({ pnl: 1 })])
  assert.ok(l.best.some(b => b.key === 'because-dip' && b.title === 'Your “dip” trades pay'), JSON.stringify(l.best.map(b => b.key)))
  assert.ok(l.mistakes.some(m => m.key === 'because-hunch' && m.impact === -40))
})

test('leverage you backed off from pays, and advice you kept costs', () => {
  const lowered = [1, 2].map(() => trade({ pnl: 10, leverage: 3, ctx: ctx({ draft: { edits: [{ word: 'lev', from: 10, to: 3 }], nudges: [{ word: 'lev', action: 'fix' }] } }) }))
  const kept = [1, 2].map(() => trade({ pnl: -30, leverage: 10, ctx: ctx({ leverage: 10, draft: { edits: [], nudges: [{ word: 'lev', action: 'keep' }] } }) }))
  const l = learn([...lowered, ...kept, trade({ pnl: 1 })])
  assert.ok(l.best.some(b => b.key === 'backed-off'))
  assert.ok(l.mistakes.some(m => m.key === 'kept-advice' && m.impact === -60))
  assert.ok(l.strategy!.leverage <= 3)
})

test('a stop moved further away mid-trade is named', () => {
  const l = learn([trade({ pnl: -25, ctx: ctx({ widened: true }) })])
  assert.ok(l.mistakes.some(m => m.key === 'widened'))
})

test('losing “pump” trades make the agent skip big moves', () => {
  const pumps = [1, 2].map(() => trade({ pnl: -15, ctx: ctx({ because: 'pump' }) }))
  const rest = [1, 2, 3].map(() => trade({ pnl: 8, ctx: ctx() }))
  const s = learn([...pumps, ...rest]).strategy!
  assert.equal(s.maxMove1h, 0.02)
  assert.ok(s.rules.some(r => r.includes('“pump” trades lost')))
})

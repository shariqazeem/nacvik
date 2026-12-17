import { test } from 'node:test'
import assert from 'node:assert/strict'
import { learn, noteFor, sourceOf, theirSource, MIN_TRADES } from '../lib/agent/learn'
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

test('what you do mid-trade becomes findings with their dollars, and every lesson says where it came from', () => {
  const day = (d: number, h: number) => Date.UTC(2026, 11, d, h) / 1000
  // Two stops moved to the entry or past it, both won; two moved closer, both stopped out; two closed early by
  // hand at a loss; two left to their take profit.
  const be = [11, 12].map(d => trade({ pnl: 4, stop: 98, target: 104, reason: 'target', opened_at: day(d, 9), closed_at: day(d, 11), ctx: { breakeven: true, tightened: true } }))
  const closer = [12, 13].map(d => trade({ pnl: -1.2, stop: 98, reason: 'stop', opened_at: day(d, 9), closed_at: day(d, 10), ctx: { tightened: true } }))
  const hand = [12, 13].map(d => trade({ symbol: 'ETH', market_id: 'pac-ETH', pnl: -2, stop: 98, target: 104, reason: 'manual', opened_at: day(d, 14), closed_at: day(d, 15) }))
  const l = learn([...be, ...closer, ...hand])
  const best = Object.fromEntries(l.best.map(f => [f.key, f]))
  const bad = Object.fromEntries(l.mistakes.map(f => [f.key, f]))
  assert.match(best.breakeven.detail, /^2 times you moved a stop to your entry or past it mid-trade\. Those trades made \+\$8\.00, and 2 of them won\.$/)
  assert.equal(best.breakeven.from, 'from your SOL trades, 11–12 Dec')
  assert.equal(bad.tightened.title, 'Moving your stop closer')
  assert.match(bad.tightened.detail, /lost \$2\.40, and 2 closed at that stop\.$/)
  assert.equal(bad['by-hand'].title, 'Closing early by hand')
  assert.match(bad['by-hand'].detail, /^2 trades you closed by hand before the stop or the target: you won 0 and lost \$4\.00\. Left to the stop or the target, 4 trades made \$5\.60\.$/)
  assert.equal(bad['by-hand'].from, 'from your ETH trades, 12–13 Dec')
  assert.equal(best.targets.detail, '2 trades reached the take profit you set: +$8.00.')
  // Its rules carry the source of what put them there, and say what it does instead of your costly move.
  const exits = l.strategy!.lines!.find(x => x.key === 'exits')!
  assert.equal(exits.text, 'Let the stop or the target close each trade.')
  assert.equal(exits.from, 'from your ETH trades, 12–13 Dec')
  // One trade, and trades across pairs and months.
  assert.equal(sourceOf([{ symbol: 'SOL', opened_at: day(13, 9) }]), 'from your SOL trade, 13 Dec')
  assert.equal(sourceOf([{ symbol: 'SOL', opened_at: Date.UTC(2026, 10, 28) / 1000 }, { symbol: 'ETH', opened_at: day(3, 9) }, { symbol: 'SOL', opened_at: day(2, 9) }]), 'from your trades on SOL and ETH, 28 Nov – 3 Dec')
  assert.equal(sourceOf([{ symbol: 'SOL', opened_at: day(12, 9) }, { symbol: 'SOL', opened_at: day(12, 20) }], 'at your marks'), 'from your SOL trades at your marks, 12 Dec')
  assert.equal(theirSource('from your SOL trades at your marks, 12 Dec', 'Sam'), 'from Sam’s SOL trades at Sam’s marks, 12 Dec')
  assert.equal(sourceOf([]), undefined)
})

test('high leverage that made money overall is no mistake, and the leverage rule only cites a sweet spot it sits in', () => {
  // Wins at 25× on BTC, small wins and two bigger losses at 10× or more elsewhere, low-leverage wins in between.
  const big = [1, 2, 3].map(() => trade({ market_id: 'pac-BTC', symbol: 'BTC', leverage: 25, max_leverage: 50, pnl: 900, exit: 104 }))
  const hiLosers = [1, 2].map(() => trade({ market_id: 'pac-ETH', symbol: 'ETH', leverage: 12, max_leverage: 50, pnl: -150, exit: 98 }))
  const small = [1.2, 1.4, 2.3, 1.8].map(leverage => trade({ leverage, max_leverage: 20, pnl: 20 }))
  const l = learn([...big, ...hiLosers, ...small])
  assert.ok(!l.mistakes.some(m => m.key === 'leverage'), 'trading at 10× or more made money here')
  assert.ok(l.best.some(b => b.title === 'Your sweet spot is 16× and up'))
  const rule = l.strategy!.lines!.find(r => r.key === 'leverage')!
  assert.equal(rule.text, '2× or less.')
  assert.equal(rule.why, '4 of your 7 winning trades ran at 2× or less.')
  assert.equal(rule.impact, undefined, 'no dollars from a sweet spot it is not in')
})

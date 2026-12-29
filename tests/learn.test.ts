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

test('a trade that was up by what it risked and ended at a loss is named, and moves the take profit to where it got to', () => {
  const plan = { stopPct: 0.02, targetPct: 0.08 }
  const wins = [1, 2, 3].map(() => trade({ pnl: 6, stop: 98, target: 108, exit: 102, hi: 102, ctx: ctx({ ...plan, ran: true }) }))
  const gave = trade({ pnl: -6, stop: 98, target: 108, exit: 98, reason: 'stop', hi: 104.5, lo: 98, ctx: ctx({ ...plan, ran: true }) })
  const l = learn([...wins, gave, trade({ pnl: 1 })])
  const f = l.mistakes.find(m => m.key === 'gave-back')!
  assert.equal(f.title, 'A trade that was up ended at a loss')
  assert.equal(f.detail, '1 losing trade was up 4.5% first, then lost $6.00.')
  assert.deepEqual(f.trades, [gave.id])
  assert.equal(l.strategy!.targetPct, 0.045, 'no further than your trades got, where the plan said 8%')
  assert.ok(l.strategy!.lines!.some(x => x.key === 'take' && x.text === 'Take the profit at 4.5%.' && x.why === '1 trade was up first, then lost $6.00.'))
  assert.ok(noteFor(gave).bad.includes('It was up 4.5% at best, and it ended at a loss.'))
  // A short, the other way round. Never closer than one and a half stops.
  const short = (n: number) => trade({ side: 'short', pnl: -6, stop: 102, exit: 102, reason: 'stop', hi: 102, lo: n, ctx: ctx({ side: 'short', ...plan, ran: true }) })
  const s = learn([...wins, short(97.6), short(97.8), trade({ pnl: 1 })])
  assert.equal(s.mistakes.find(m => m.key === 'gave-back')!.detail, '2 losing trades were up about 2.3% first, then lost $12.00.')
  assert.equal(s.strategy!.targetPct, 0.03)
})

test('a loss that was never really up, or whose candles nobody read, isn’t called one', () => {
  const plan = { stopPct: 0.02, targetPct: 0.04 }
  const lost = (over: Partial<Position>, c: object) => learn([trade({ pnl: -6, stop: 98, exit: 98, reason: 'stop', lo: 98, ...over, ctx: ctx({ ...plan, ...c }) })]).mistakes.some(m => m.key === 'gave-back')
  assert.equal(lost({ hi: 101.9 }, { ran: true }), false, 'up less than it risked')
  assert.equal(lost({ hi: 104 }, {}), false, 'its best price is a guess')
  assert.equal(lost({ hi: 104 }, { ran: true, breakeven: true }), false, 'its stop had moved to the entry: that kept it')
  assert.equal(lost({ hi: 104 }, { ran: true }), true)
  assert.equal(lost({ hi: 100.9, stop: null }, { ran: true, stopPct: null }), false, 'no stop: it has to be up 1%')
  assert.equal(lost({ hi: 101, stop: null }, { ran: true, stopPct: null }), true)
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

test('one way loses while the other pays: a finding with both numbers, and a rule of its own', () => {
  const t = (i: number, side: 'long' | 'short', pnl: number) => trade({ id: i, side, pnl, opened_at: 1_700_000_000 + i * 86_400, closed_at: 1_700_000_000 + i * 86_400 + 3_600 })
  const both = [t(1, 'long', -4), t(2, 'long', -3.5), t(3, 'long', 1), t(4, 'short', 5), t(5, 'short', 4)]
  const l = learn(both)
  const f = l.mistakes.find(x => x.key === 'side')!
  assert.deepEqual([f.title, f.detail, f.trades, f.impact], ['Your longs lose', 'Your 3 longs lost $6.50. Your 2 shorts made $9.00.', [1, 2, 3], -6.5])
  assert.deepEqual(l.strategy!.sides, ['short'])
  const line = l.strategy!.lines!.find(x => x.key === 'sides')!
  assert.deepEqual([line.text, line.why], ['Short only.', f.detail])
  assert.match(l.strategy!.lines!.find(x => x.key === 'where')!.text, /^SOL first\. 6 trades a day at most\.$/, 'said once')
  // Two losing trades one way say too little; and with neither way paying there's no better side to point at.
  assert.equal(learn(both.slice(1)).mistakes.find(x => x.key === 'side'), undefined)
  assert.equal(learn(both.map(x => ({ ...x, pnl: -1 }))).mistakes.find(x => x.key === 'side'), undefined)
})

test('what a finding came to adds up from what its trades show; the whole record stays exact', () => {
  const up = (pnl: number) => trade({ pnl, stop: 98, exit: 98, reason: 'stop', hi: 112, lo: 98, ctx: { side: 'long', leverage: 3, riskPct: 0.1, stopPct: 0.02, ran: true } })
  const l = learn([up(-0.3495), up(-0.4052)]) // −$0.35 and −$0.41 on the page, −$0.7547 behind the cents
  const f = l.mistakes.find(m => m.key === 'gave-back')!
  assert.equal(f.impact, -0.76)
  assert.match(f.detail, /then lost \$0\.76\.$/)
  assert.ok(Math.abs(l.pnl - -0.7547) < 1e-9)
  assert.equal(learn([up(-0.004), up(-0.004)]).mistakes.find(m => m.key === 'gave-back'), undefined, 'two that show $0.00 cost nothing')
})

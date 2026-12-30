import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LUCK, byWeight, chanceOf, coinSays, coinsOf, luckSays, saidOf, sure } from '../lib/agent/chance'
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

// Four and four: of the 70 ways to pick four of the eight, one is as bad as this, so nothing here is luck.
const winners = [1, 2, 3, 4].map(() =>
  trade({ pnl: 12, leverage: 3, stop: 98, target: 104, exit: 104, reason: 'target', ctx: { side: 'long', leverage: 3, riskPct: 0.1, stopPct: 0.02, targetPct: 0.04, withTrend: true, atLevel: true, chased: false, atr1h: 0.012 } }),
)
const losers = [1, 2, 3, 4].map(() =>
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

test('what lost by more than luck becomes a rule, and so does what is dangerous by itself', () => {
  const l = learn([...winners, ...losers])
  for (const key of ['chasing', 'against-trend']) assert.ok(l.mistakes.find(m => m.key === key)!.luck! <= LUCK, key)
  // Losing without a stop, and at 20×: luck has no say in those.
  for (const key of ['no-stop', 'leverage']) assert.equal(l.mistakes.find(m => m.key === key)!.luck, undefined, key)
  const s = l.strategy!
  assert.deepEqual(s.markets.map(m => m.symbol), ['SOL'])
  assert.ok(s.leverage <= 5, `leverage ${s.leverage}`)
  assert.equal(s.entry, 'trend')
  assert.equal(s.withTrendOnly, true)
  assert.equal(s.maxMove1h, 0.02)
  assert.ok(s.stopPct > 0 && s.targetPct >= 1.5 * s.stopPct)
  assert.ok(s.rules.some(r => r.includes('chasing')))
  assert.ok(s.rules.some(r => r.includes('high-leverage')))
})

test('had a coin decided every trade, for the same money and the same fees: how often it would come to this much', () => {
  const of = (...pnl: number[]) => pnl.map(x => ({ pnl: x, fee_open: 0, fee_close: 0 }))
  // Five won: none of the 32 ways does better, and one as well. Five lost: every way does as well, and all but one better.
  assert.deepEqual(coinsOf(of(1, 1, 1, 1, 1)), { better: 0, asWell: 1 / 32 })
  assert.deepEqual(coinsOf(of(-1, -1, -1, -1, -1)), { better: 31 / 32, asWell: 1 })
  // Two of five won, all of the same size: 16 of the 32 ways win three or more, and 10 win two as well.
  assert.deepEqual(coinsOf(of(1, -1, 1, -1, -1)), { better: 16 / 32, asWell: 26 / 32 })
  // One big one is worth more than how many: a way does as well when it wins that one and two of the five small ones.
  assert.deepEqual(coinsOf(of(9, 1, 1, -1, -1, -1)), { better: 16 / 64, asWell: 26 / 64 })
  // What it moved, before the fees: they're paid whichever way it falls. Of five that moved $1 for you and cost $0.40 each, one way does as well.
  assert.deepEqual(coinsOf([1, 1, 1, 1, 1].map(() => ({ pnl: 0.6, fee_open: 0.2, fee_close: 0.2 }))), { better: 0, asWell: 1 / 32 })
  assert.deepEqual(coinsOf([1, 1, 1, 1, 1].map(() => ({ pnl: -0.4, fee_open: 0.2, fee_close: 0.2 }))), { better: 0, asWell: 1 }, 'nothing moved, so every coin comes to the same')
  assert.equal(coinsOf(of(5, 5, 5, 5)), null, 'four trades say nothing')
  const ways = (n: number, k: number): number => (k ? (ways(n - 1, k - 1) * n) / k : 1)
  const exact = (k: number, n: number) => Array.from({ length: n + 1 - k }, (_, i) => Math.round(ways(n, k + i))).reduce((a, b) => a + b) / 2 ** n
  const won = (k: number, n: number) => of(...Array.from({ length: n }, (_, i) => (i < k ? 1 : -1)))
  // Up to fifteen trades every way is looked at: seven or more of fifteen.
  assert.deepEqual(coinsOf(won(7, 15)), { better: exact(8, 15), asWell: exact(7, 15) })
  // Beyond that they're flipped ten thousand times, the same way each time it's asked, and close to what it comes to.
  const flipped = coinsOf(won(9, 20))!
  assert.ok(Math.abs(flipped.asWell - exact(9, 20)) < 0.015, `${flipped.asWell} for ${exact(9, 20)}`)
  assert.ok(Math.abs(flipped.better - exact(10, 20)) < 0.015, `${flipped.better} for ${exact(10, 20)}`)
  assert.deepEqual(coinsOf(won(9, 20)), flipped)
  assert.deepEqual(coinsOf(won(30, 30)), { better: 0, asWell: 1 / 10_001 }, 'never none at all')
  const say = (better: number, asWell = better) => coinSays({ better, asWell })
  assert.deepEqual([coinSays(null), say(1), say(0.995), say(0.99), say(0.634), say(0.5, 0.81), ...[0.5, 0.312, 0.051, 0.05, 0.031, 0.01, 0.0005].map(x => say(x))], [
    '',
    'Coin flips would do better almost every time.',
    'Coin flips would do better almost every time.',
    'Coin flips would do better 99% of the time.',
    'Coin flips would do better 63% of the time.',
    // Half of them do better, and many exactly as well: what's said is true of each.
    'Coin flips would do this well 81% of the time.',
    'Coin flips would do this well 50% of the time.',
    'Coin flips would do this well 31% of the time.',
    'Coin flips would do this well 5% of the time.',
    'Coin flips would do this well 5% of the time. That’s more than luck.',
    'Coin flips would do this well 3% of the time. That’s more than luck.',
    'Coin flips would do this well 1% of the time. That’s more than luck.',
    'Coin flips would do this well less than 1% of the time. That’s more than luck.',
  ])
  // What says something comes first, the most money first; what can't be asked of luck says something.
  const f = (impact: number, luck?: number) => ({ impact, luck })
  assert.deepEqual([f(9, 0.4), f(-3, 0.02), f(2), f(-20, 0.06), f(-4)].sort(byWeight).map(x => x.impact), [-4, -3, 2, -20, 9])
})

test('could it be luck: as many trades picked by chance, and how often they come out as badly', () => {
  const [lost, won] = [[-10, -12, -9, -11], [10, 12, 9, 11]]
  // 1 of the 70 ways to pick four of the eight.
  assert.equal(chanceOf(lost, won), 0.0143)
  assert.equal(chanceOf(won, lost), 1, 'nothing comes out better, so everything is as bad')
  assert.equal(chanceOf(won, lost, { up: true }), 0.0143)
  // The larger part is worked out from the smaller one, the other way round.
  assert.equal(chanceOf([-10, 1, 2, 1, 2, 1], [1, 2]), 0.5357, '15 of the 28 ways')
  // The worst of five pairs looks this bad five times as easily, and never more than always.
  assert.equal(chanceOf(lost, won, { of: 5 }), 0.0714)
  assert.equal(chanceOf([-1, -1], [1, -1], { of: 9 }), 1)
  // Three of six, the three worst: 1 way in 20, and that's enough. With five trades nothing is.
  assert.deepEqual([chanceOf([-1, -2, -3], [1, 2, 3]), sure({ luck: chanceOf([-1, -2, -3], [1, 2, 3]) })], [0.05, true])
  assert.deepEqual([chanceOf([-1, -2], [1, 2, 3]), chanceOf([-9], [1, 2, 3, 4])], [0.1, 0.2])
  // Too many ways to look at each: then they're drawn, always the same for the same trades, and close to what it comes to.
  const flips = (n: number, lost: number) => Array.from({ length: n }, (_, i) => (i < lost ? -1 : 1))
  const ways = (n: number, k: number): number => (k ? (ways(n - 1, k - 1) * n) / k : 1)
  // 13 or more of 20 lost, where 60 of all 120 did.
  const exact = [13, 14, 15, 16, 17, 18, 19, 20].reduce((s, x) => s + ways(60, x) * ways(60, 20 - x), 0) / ways(120, 20)
  const drawn = chanceOf(flips(20, 13), flips(100, 47))
  assert.ok(Math.abs(drawn - exact) < 0.02, `${drawn} for ${exact}`)
  assert.equal(chanceOf(flips(20, 13), flips(100, 47)), drawn, 'asked again, it says the same')
  assert.ok(Math.abs(chanceOf(flips(100, 47), flips(20, 13), { up: true }) - drawn) < 0.02, 'the larger part says the same as the smaller one')
  assert.equal(chanceOf(flips(20, 20), flips(20, 0)), 0.0005, 'never none at all: that it hasn’t come up in two thousand draws')
  // With nothing to hold them against, nobody can say.
  assert.equal(chanceOf([-5, -6, -7], []), 1)
  assert.equal(chanceOf([], [1, 2]), 1)
  assert.deepEqual([undefined, 0.3, 0.0501, 0.05, 0.0143, 0.0031, 0.0005].map(luckSays), [
    '',
    'That could be luck.',
    'That could be luck.',
    'Luck would do that 1 time in 20.',
    'Luck would do that 1 time in 69.',
    'Luck would do that 1 time in 320.',
    'Luck would do that less than 1 time in 1,000.',
  ])
  assert.deepEqual([{ luck: 0.05 }, { luck: 0.0501 }, {}].map(sure), [true, false, true])
  assert.equal(saidOf({ detail: 'Your 3 longs lost $6.50.', luck: 0.2 }), 'Your 3 longs lost $6.50. That could be luck.')
  assert.equal(saidOf({ detail: '2 losing trades had no stop.' }), '2 losing trades had no stop.')
})

test('how you trade is taken from all your trades, whatever they made', () => {
  const plan = (side: 'long' | 'short', leverage: number, stopPct: number, atLevel: boolean, withTrend: boolean) => ({ side, leverage, stop: side === 'long' ? 98 : 102, ctx: { side, leverage, riskPct: leverage / 40, stopPct, targetPct: 2.5 * stopPct, atLevel, withTrend } })
  // Two winners at 2×, close to the price; five losers at 4×, further away.
  const won = [1, 2].map(() => trade({ ...plan('short', 2, 0.01, false, true), pnl: 9 }))
  const lost = [1, 2, 3, 4, 5].map(i => trade({ ...plan(i > 2 ? 'long' : 'short', 4, 0.03, i > 1, i > 3), pnl: -2 }))
  const s = learn([...won, ...lost]).strategy!
  assert.deepEqual([s.leverage, s.marginPct, s.stopPct, s.targetPct], [4, 0.1, 0.03, 0.075])
  // Three longs lost and four shorts made money: that could be luck, so it goes both ways, as you do.
  assert.deepEqual([s.sides, s.entry, s.withTrendOnly], [['long', 'short'], 'level', true])
  assert.deepEqual(
    s.lines!.map(l => [l.key, l.why]),
    [
      ['trend', '4 of your 7 trades went with it.'],
      ['stop', 'About where your own stops were.'],
      ['leverage', 'All 7 of your trades ran at 4× or less.'],
      ['wait', 'From the basics, the same for every agent.'],
      ['entry', '4 of your 7 trades went in near a level.'],
      ['where', 'All 7 of your trades were on SOL.'],
    ],
  )
  // Against the trend more often than not: then either way. And mostly away from a level: with the trend, after a pause.
  const against = [1, 2, 3, 4, 5].map(i => trade({ ...plan(i % 2 ? 'long' : 'short', 3, 0.02, true, i > 3), pnl: i - 3 }))
  assert.deepEqual([learn(against).strategy!.entry, learn(against).strategy!.withTrendOnly], ['level', false])
  const away = [1, 2, 3, 4, 5].map(i => trade({ ...plan(i % 2 ? 'long' : 'short', 3, 0.02, i > 3, i > 2), pnl: i - 3 }))
  assert.deepEqual([learn(away).strategy!.entry, learn(away).strategy!.withTrendOnly], ['trend', true])
  // Neither: against the trend and away from levels. The trend's pause would be the opposite of what you do, so a level it is, either way.
  const own = learn([1, 2, 3, 4, 5].map(i => trade({ ...plan(i % 2 ? 'long' : 'short', 3, 0.02, i > 3, i > 3), pnl: i - 3 }))).strategy!
  assert.deepEqual([own.entry, own.withTrendOnly, own.lines!.find(l => l.key === 'entry')!.why], ['level', false, '3 of your 5 trades went against the trend.'])
})

test('after a liquidation it goes in smaller, whatever your usual size and leverage', () => {
  const at = (o: Partial<Position>) => trade({ leverage: 12, ...o, ctx: ctx({ leverage: 12, riskPct: 0.2 }) })
  const usual = [1, 2, 3, 4].map(() => at({ pnl: 5 }))
  const size = (l: Position[]) => (s => [s.leverage, s.marginPct])(learn(l).strategy!)
  assert.deepEqual([size([...usual, at({ pnl: -3 })]), size([...usual, at({ pnl: -3, reason: 'liquidated' })])], [[12, 0.2], [5, 0.1]])
})

test('what is true of all your trades says nothing about a choice of yours, so it is no finding', () => {
  const on = (sym: string, pnl: number, leverage = 3) => trade({ market_id: `pac-${sym}`, symbol: sym, pnl, leverage, stop: 98, target: 104, ctx: ctx({ withTrend: true }) })
  const l = learn([on('SOL', 5), on('SOL', 4), on('SOL', -2), on('SOL', 3), on('SOL', 1)])
  assert.deepEqual(l.best.filter(f => ['market', 'leverage-band', 'with-trend', 'planned'].includes(f.key)), [])
  const both = learn([on('SOL', 5), on('SOL', 4), on('SOL', -2), on('ETH', -3, 12), on('ETH', 1, 12)])
  assert.deepEqual(both.best.map(f => f.key).filter(k => ['market', 'leverage-band'].includes(k)).sort(), ['leverage-band', 'market'])
})

test('a way you hardly ever go stays out of it, and says so in your own numbers', () => {
  const go = (longs: number, shorts: number) => learn([...Array.from({ length: longs }, (_, i) => trade({ pnl: i % 2 ? 3 : -3, ctx: ctx() })), ...Array.from({ length: shorts }, (_, i) => trade({ side: 'short', pnl: i % 2 ? 3 : -3, ctx: ctx({ side: 'short' }) }))]).strategy!
  assert.deepEqual([go(5, 0), go(9, 1), go(18, 2)].map(s => s.sides), [['long'], ['long'], ['long']])
  assert.deepEqual([go(4, 1), go(8, 1), go(17, 2)].map(s => s.sides), [['long', 'short'], ['long', 'short'], ['long', 'short']])
  assert.deepEqual(go(1, 9).sides, ['short'])
  const line = go(9, 1).lines!.find(l => l.key === 'sides')!
  assert.deepEqual([line.text, line.why, line.impact], ['Long only.', '9 of your 10 trades went long.', undefined])
  assert.equal(go(8, 1).lines!.find(l => l.key === 'sides'), undefined)
  assert.equal(go(5, 0).lines!.find(l => l.key === 'sides')!.why, 'All 5 of your trades went long.')
  // The way you hardly go is the only one left when the other one lost by more than luck.
  const s = learn([...Array.from({ length: 27 }, () => trade({ pnl: -5, ctx: ctx() })), ...[1, 2, 3].map(() => trade({ side: 'short', pnl: 40, ctx: ctx({ side: 'short' }) }))]).strategy!
  assert.deepEqual(s.sides, ['short'])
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
  assert.ok(lines.length >= 4 && lines.length <= 7, `${lines.length} lines`)
  const stop = lines.find(l => l.key === 'stop')!
  assert.match(stop.text, /^Always set a stop loss, about 2% away\.$/)
  assert.match(stop.why ?? '', /4 trades without one lost \$240\.00/)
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
  assert.ok(l.best.some(b => b.key === 'because-dip' && b.title === 'Your “dip” trades paid'), JSON.stringify(l.best.map(b => b.key)))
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

test('“pump” trades that lost by more than luck make the agent skip big moves', () => {
  const of = (pumps: number, others: number) => learn([...Array.from({ length: pumps }, () => trade({ pnl: -15, ctx: ctx({ because: 'pump' }) })), ...Array.from({ length: others }, () => trade({ pnl: 8, ctx: ctx() }))])
  const s = of(3, 5).strategy!
  assert.equal(s.maxMove1h, 0.02)
  assert.ok(s.rules.some(r => r.includes('“pump” trades lost')))
  // Two of five: 1 way in 10 to pick them. It's told, and it could be luck.
  const few = of(2, 3)
  const f = few.mistakes.find(m => m.key === 'because-pump')!
  assert.equal(f.luck, 0.1)
  assert.match(saidOf(f), /That could be luck\.$/)
  assert.equal(few.strategy!.maxMove1h, 0.04)
  assert.ok(!few.strategy!.rules.some(r => r.includes('“pump”')))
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

test('high leverage that made money overall is no mistake, and the leverage rule says how many of yours ran at it', () => {
  // Wins at 25× on BTC, small wins and two bigger losses at 10× or more elsewhere, low-leverage wins in between.
  const big = [1, 2, 3].map(() => trade({ market_id: 'pac-BTC', symbol: 'BTC', leverage: 25, max_leverage: 50, pnl: 900, exit: 104 }))
  const hiLosers = [1, 2].map(() => trade({ market_id: 'pac-ETH', symbol: 'ETH', leverage: 12, max_leverage: 50, pnl: -150, exit: 98 }))
  const small = [1.2, 1.4, 2.3, 1.8].map(leverage => trade({ leverage, max_leverage: 20, pnl: 20 }))
  const l = learn([...big, ...hiLosers, ...small])
  assert.ok(!l.mistakes.some(m => m.key === 'leverage'), 'trading at 10× or more made money here')
  assert.ok(l.best.some(b => b.title === '16× and up paid you most'))
  const rule = l.strategy!.lines!.find(r => r.key === 'leverage')!
  assert.equal(rule.text, '12× or less.')
  assert.equal(rule.why, '6 of your 9 trades ran at 12× or less.')
  assert.equal(rule.impact, undefined, 'no dollars from the leverage that paid most')
})

test('one way lost while the other paid: a finding with both numbers, and a rule of its own once it is more than luck', () => {
  const t = (i: number, side: 'long' | 'short', pnl: number) => trade({ id: i, side, pnl, opened_at: 1_700_000_000 + i * 86_400, closed_at: 1_700_000_000 + i * 86_400 + 3_600 })
  const both = [t(1, 'long', -4), t(2, 'long', -3.5), t(3, 'long', 1), t(4, 'short', 5), t(5, 'short', 4)]
  const l = learn(both)
  const f = l.mistakes.find(x => x.key === 'side')!
  assert.deepEqual([f.title, f.detail, f.trades, f.impact], ['Your longs lost', 'Your 3 longs lost $6.50. Your 2 shorts made $9.00.', [1, 2, 3], -6.5])
  // Three of five: 1 way in 10 to pick them, and either way could have been the one. So it's told, and it's no rule.
  assert.equal(f.luck, 0.2)
  assert.deepEqual(l.strategy!.sides, ['long', 'short'])
  assert.equal(l.strategy!.lines!.find(x => x.key === 'sides'), undefined)
  // The same twice over: 1 way in 210.
  const more = learn([...both, ...both.map((x, i) => ({ ...x, id: 11 + i, opened_at: x.opened_at + 6 * 86_400, closed_at: x.closed_at! + 6 * 86_400 }))])
  const g = more.mistakes.find(x => x.key === 'side')!
  assert.equal(g.luck, 0.0095)
  assert.deepEqual(more.strategy!.sides, ['short'])
  const line = more.strategy!.lines!.find(x => x.key === 'sides')!
  assert.deepEqual([line.text, line.why, line.impact], ['Short only.', 'Your 6 longs lost $13.00. Your 4 shorts made $18.00.', -13])
  assert.match(more.strategy!.lines!.find(x => x.key === 'where')!.text, /^SOL first\. 6 trades a day at most\.$/, 'said once')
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

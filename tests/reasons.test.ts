import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Position } from '../lib/practice/book'
import type { TradeContext } from '../lib/agent/read'
import type { PositionView } from '../lib/views'

/**
 * Why a rule is the one it is, wherever it's said (Its rules, Ask, Read any trader, what it noticed): how you trade, or a
 * loss that was more than luck, and never a stretch of a few trades that could have been anybody's.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-reasons-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))
globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`blocked ${String(input instanceof Request ? input.url : input)}`)
}) as typeof fetch

const { learn } = await import('../lib/agent/learn')
const { coinSays, saidOf, strongest, sure } = await import('../lib/agent/chance')
const { ofThem, rulesOf } = await import('../components/screens/rules/rules')
const { answerOf, START } = await import('../components/screens/ask/example')
const { foundIn, saysOf, theirs } = await import('../components/screens/read/found')
const { known, knownOf } = await import('../components/screens/read/reader')
const { example } = await import('../lib/example')
const { db } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { syncState } = await import('../lib/live/history')
const { agentOf, relearn } = await import('../lib/agent/trader')
const { recordAnswer } = await import('../lib/agent/answer')
const { recordOf } = await import('../lib/agent/mind')
const { stepsOf } = await import('../lib/agent/steps')

const plain = (x: string) => x.replace(/\u2060/g, '').replace(/\u00a0/g, ' ')

let id = 0
/** One closed trade, as the page has it (its context read) and as the learner has it (its context kept as text). */
const trade = (o: { pnl: number; side?: 'long' | 'short'; lev?: number; stop?: number | null; near?: boolean; trend?: boolean; on?: string }) => {
  const { pnl, side = 'long', lev = 3, stop = 0.015, near = true, trend = true, on = 'SOL' } = o
  const at = Date.UTC(2026, 11, 1) / 1000 + ++id * 23_400
  const context = { side, leverage: lev, riskPct: lev / 40, stopPct: stop, targetPct: 0.03, withTrend: trend, atLevel: near, chased: false, lastResult: null, sinceLastMin: null, sizeVsLast: null } as unknown as TradeContext
  const sgn = side === 'long' ? 1 : -1
  return { id, wallet: 'w', who: 'you', market_id: `pac-${on}`, symbol: on, kind: 'perp', side, leverage: lev, max_leverage: 20, margin: 20, size: 20 * lev, qty: 0.2 * lev, entry: 100, exit: 100 + sgn * pnl, liq: 100 - sgn * 28, stop: stop == null ? null : 100 * (1 - sgn * stop), target: 100 * (1 + sgn * 0.03), status: 'closed', opened_at: at, closed_at: at + 5_400, fee_open: 0.02, fee_close: 0.02, funding: 0, funded_at: at, liquidity: null, pnl, reason: pnl > 0 ? 'target' : stop == null ? 'manual' : 'stop', hi: 101, lo: 99, context } as unknown as PositionView
}
const kept = (l: PositionView[]) => l.map(p => ({ ...p, context: JSON.stringify(p.context) })) as unknown as Position[]
/** Its rules as the page says them, each with its reason. */
const said = (l: PositionView[], strategy = {}) => {
  const learned = learn(kept(l))
  return Object.fromEntries(rulesOf({ ...learned.strategy!, ...strategy }, 'trades', learned, l).settings.map(x => [x.key, [plain(x.said.join('')), x.why, x.trades.length]]))
}

test('its rules: each with how you trade, where nothing you lost was more than luck', () => {
  assert.deepEqual(said([trade({ pnl: 2 }), trade({ pnl: -1, side: 'short', trend: false }), trade({ pnl: 2, near: false }), trade({ pnl: -1, side: 'short' }), trade({ pnl: -1, trend: false }), trade({ pnl: 1.5 }), trade({ pnl: 0.5, side: 'short', near: false })]), {
    sides: ['It goes long and short.', 'You went long 4 times and short 3 times.', 0],
    entry: ['It goes in at a level that has held.', '5 of your 7 trades went in near a level.', 5],
    trend: ['It goes only with the 1-hour trend.', '5 of your 7 trades went with it.', 5],
    stop: ['Its stop is 1.5% away.', 'Your trades had theirs there.', 7],
    target: ['Its target is 3% away.', '4 trades reached yours and made $6.00.', 4],
    leverage: ['It uses 3× at most.', 'All 7 of your trades did.', 7],
    wait: ['After a loss it waits an hour.', 'From the basics.', 0],
    where: ['SOL first, 6 trades a day at most.', 'All 7 of your trades were on SOL.', 7],
  })
})

test('its rules: a way you hardly go, against the trend, and one you or Claude changed', () => {
  const l = [1, 2, 3, 4, 5, 6].map(i => trade({ pnl: i % 2 ? 2 : -1, near: i > 4, trend: i > 4, on: i > 5 ? 'ETH' : 'SOL' }))
  const s = said(l)
  assert.deepEqual([s.sides, s.entry, s.trend], [
    ['It only goes long.', 'All 6 of your trades went long.', 6],
    ['It goes in at a level price has held.', '4 of your 6 trades went against the trend.', 4],
    ['It goes with or against the 1-hour trend.', '4 of your 6 trades went against it.', 4],
  ])
  // Once each: "once", "twice".
  assert.equal(said([trade({ pnl: 1 }), trade({ pnl: 1 }), trade({ pnl: 1 }), trade({ pnl: -1, side: 'short' }), trade({ pnl: 1, side: 'short' })]).sides[1], 'You went long 3 times and short twice.')
  assert.equal(said([trade({ pnl: 1 }), trade({ pnl: 1 }), trade({ pnl: 1 }), trade({ pnl: 1 }), trade({ pnl: -1, side: 'short' })]).sides[1], 'You went long 4 times and short once.')
  // Set another way since, none of your trades is the reason.
  const other = said(l, { stopPct: 0.03, leverage: 2, sides: ['short'], withTrendOnly: true, markets: [{ id: 'pac-BTC', symbol: 'BTC', maxLeverage: 50 }] })
  assert.deepEqual([other.stop, other.leverage, other.sides, other.trend, other.where], [
    ['Its stop is 3% away.', null, 0],
    ['It uses 2× at most.', null, 0],
    ['It only goes short.', null, 0],
    ['It goes only with the 1-hour trend.', null, 0],
    ['BTC first, 6 trades a day at most.', null, 0],
  ])
})

test('a loss is the reason once it’s more than luck, and the whole of it says how often luck would do that', () => {
  const { me } = example('ready')
  const learned = me.agent.learned!
  const { settings } = rulesOf(learned.strategy!, 'trades', learned, me.you.closed)
  const of = (key: string) => settings.find(x => x.key === key)!
  assert.deepEqual(['sides', 'entry', 'target'].map(k => [of(k).why, of(k).more]), [
    ['6 longs lost $9.22, 8 shorts made $6.80.', 'Your 6 longs lost $9.22. Your 8 shorts made $6.80. Luck would do that 1 time in 44.'],
    ['7 trades against the trend lost $8.37.', 'Against the 1-hour trend you won 1 of 7 and lost $8.37. With it, you won 3 of 4. Luck would do that 1 time in 44.'],
    ['3 trades were up, then lost $5.34.', '3 losing trades were up about 2.1% first, then lost $5.34.'],
  ])
  // Straight back in after a loss could be luck, so its hour's wait is the one every agent has, and which pair comes first says it could be too.
  assert.deepEqual([of('wait').why, of('wait').trades], ['From the basics.', []])
  assert.equal(of('where').more, 'You won 4 of 5 on SOL: +$6.51. That could be luck.')
  for (const x of settings) assert.ok(x.why, `a rule without a reason: ${x.key}`)
  // Asked about it, it says the same.
  const you = me.you.closed.map(v => ({ open: false, pnl: v.pnl, view: v }))
  assert.equal(answerOf(START.mistake, { me, you: you as never, practice: [], pot: 25 })!.split('\n\n')[0], 'Your 6 longs lost $9.22. The worst was trade 2: −$1.94. Your 8 shorts made $6.80. That’s why I only go short.')
  assert.equal(ofThem('SOL paid you most: $6.51.'), 'SOL made them $6.51.')
})

test('Read any trader: how often coin flips would do better, and what’s more than luck before what could be', () => {
  const ex = knownOf(example('learning'))
  assert.equal(coinSays(ex.coins), 'Coin flips would do better 58% of the time.')
  assert.deepEqual(
    ex.found.map(f => [saysOf(f), sure(f)]),
    [
      ['5 that hit the target', true],
      ['6 longs', true],
      ['7 against the trend', true],
      ['4 with the trend', true],
      ['3 that were up, then lost', true],
      ['5 on SOL', false],
    ],
  )
  // An address's come as the server picked them: three that pay and three that cost, each with how far it is from luck.
  const f = (key: string, impact: number, luck?: number) => ({ key, kind: impact > 0 ? 'best' : 'mistake', title: '', detail: '', trades: [1], impact, luck }) as never
  const picked = strongest([f('a', 5, 0.3), f('b', 1), f('c', 9, 0.4), f('d', 3, 0.05), f('e', 0.004), f('g', 2, 0.9)] as { key: string; impact: number; luck?: number }[], 1, 3)
  assert.deepEqual(picked.map(x => x.key), ['d', 'b', 'c'])
  const read = { fills: 12, complete: true, trades: 6, wins: 3, net: -4, coins: { better: 0.61, asWell: 0.62 }, markets: 2, first: 0, best: picked, mistakes: [f('h', -8, 0.02), f('i', -20, 0.2)], rules: [], needed: 0, results: [], at: 0 }
  const it = known('abcd…wxyz', read as never)
  assert.deepEqual([it.found.map(x => x.key), it.coins], [['h', 'd', 'b', 'i', 'c'], { better: 0.61, asWell: 0.62 }])
})

test('Read any trader: what was found, about somebody else, and what could be luck says so', () => {
  const [pays, costs] = foundIn(example('ready').me.agent.learned)
  // What's more than luck stands before what could be, whatever the money.
  assert.deepEqual(pays.map(saysOf), ['5 that hit the target', '4 with the trend', '5 on SOL'])
  assert.deepEqual(costs.map(saysOf), ['6 longs', '7 against the trend', '3 that were up, then lost', '7 straight after a loss'])
  assert.deepEqual([pays[2], costs[0], costs[3]].map(f => theirs(saidOf(f))), [
    'They won 4 of 5 on SOL: +$6.51. That could be luck.',
    'Their 6 longs lost $9.22. Their 8 shorts made $6.80. Luck would do that 1 time in 44.',
    '7 trades opened within 15 minutes of a loss lost $3.18, 3 of them bigger than the trade before. That could be luck.',
  ])
  const band = (lev: number) => saysOf(learn(kept([trade({ pnl: 9, lev }), trade({ pnl: 8, lev }), trade({ pnl: -1, lev: 7 }), trade({ pnl: 1, lev: 7 })])).best.find(f => f.key === 'leverage-band')!)
  assert.deepEqual([band(2), band(12), band(20)], ['2 at 1–3×', '2 at 8–15×', '2 at 16× and up'])
})

/** Real trades of yours, an hour apart, as Pacifica's fills keep them. */
let fill = 1_000
let clock = Date.now() - 60 * 86_400_000
const real = (w: string, l: { side: 'long' | 'short'; made: number }[]) => {
  syncState(w)
  const put = db().prepare("INSERT INTO pac_fills (id, wallet, order_id, symbol, side, amount, price, entry, fee, pnl, cause, at) VALUES (?, ?, ?, 'SOL', ?, 2, ?, 70, 0.06, ?, 'normal', ?)")
  const line = db().prepare("INSERT INTO pac_orders (order_id, wallet, symbol, side, type, status, price, stop, amount, filled, reduce_only, parent, at, updated_at) VALUES (?, ?, 'SOL', ?, 'stop_loss_market', 'cancelled', NULL, ?, 2, 0, 1, NULL, ?, ?)")
  for (const { side, made } of l) {
    clock += 3_600_000
    fill += 2
    put.run(fill, w, fill, `open_${side}`, 70, -0.06, clock)
    put.run(fill + 1, w, fill + 1, `close_${side}`, 70 + ((side === 'long' ? 1 : -1) * made) / 2, made - 0.06, clock + 300_000)
    line.run(fill + 500_000, w, side === 'long' ? 'ask' : 'bid', side === 'long' ? 68.6 : 71.4, clock + 1_000, clock + 300_000)
  }
}
const some = (n: number, side: 'long' | 'short', made: number) => Array.from({ length: n }, (_, i) => ({ side, made: made + i / 100 }))

test('what it noticed, and what it answers without Claude: told once it’s more than luck', () => {
  const w = 'Reasons111111111111111111111111111111111111'
  ensureUser(w)
  const noticed = () => stepsOf(w).filter(s => s.job === 'notice').map(s => s.text)
  // It has read your trades once before: only what's new since is news.
  real(w, some(2, 'long', 3))
  relearn(w)
  // Three shorts lost and three longs made money: that could be luck, so it isn't news, and it makes no rule.
  real(w, [...some(3, 'short', -4), ...some(1, 'long', 3)])
  const few = relearn(w)
  const f = few.mistakes.find(m => m.key === 'side')!
  assert.ok(f && f.luck! > 0.05, JSON.stringify(few.mistakes))
  assert.deepEqual([few.strategy!.sides, noticed()], [['long', 'short'], []])
  assert.match(recordAnswer(w, 'What is my biggest mistake?').split('\n\n')[1], /^What cost you most: Your 3 shorts lost \$1\d\.\d\d\. Your 3 longs made \$8\.\d\d\. That could be luck\.$/)
  // Six against six: by now it's more than luck.
  real(w, [...some(3, 'short', -4), ...some(3, 'long', 3)])
  const more = relearn(w)
  assert.deepEqual(more.strategy!.sides, ['long'])
  assert.equal(noticed().length, 1)
  assert.match(noticed()[0], /^I noticed: Your shorts lost\. −\$2\d\.\d\d so far\.$/)
  assert.match(recordAnswer(w, 'What is my biggest mistake?').split('\n\n')[1], /^What cost you most: Your 6 shorts lost \$2\d\.\d\d\. Your 6 longs made \$1\d\.\d\d\. Luck would do that (1 time in \d+|less than 1 time in 1,000)\.$/)
  // Read again with nothing new, it says nothing again.
  relearn(w)
  assert.equal(noticed().length, 1)
  // Claude is told the same beside each finding, and only where luck can be asked.
  const { mistakes } = recordOf(w, kept([]), agentOf(w)!.learned!) as { mistakes: { title: string; luck?: string }[] }
  assert.match(mistakes.find(m => m.title === 'Your shorts lost')!.luck!, /^Luck would do that /)
  const open = learn(kept([trade({ pnl: -5, stop: null }), trade({ pnl: -5, stop: null }), trade({ pnl: 5 })]))
  const none = (recordOf(w, kept([]), open) as { mistakes: { title: string; luck?: string }[] }).mistakes.find(m => m.title === 'Trading without a stop loss')!
  assert.equal('luck' in none, false)
})

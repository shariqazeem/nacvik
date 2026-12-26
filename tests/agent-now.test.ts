import assert from 'node:assert/strict'
import { test } from 'node:test'
import { earnedOf, sizeOut } from '../lib/live/earned'
import { aboutLearning, aboutNew, aboutReady, aboutTrading, doingNow, each, firstOf, luckWords, sidesOf, sizeWhy, termsOf, wasReady } from '../components/screens/agent/now'
import { example } from '../lib/example'
import { PAST_TO_JUDGE, type Readiness } from '../lib/agent/readiness'

/** What the agent's page says in each state (components/screens/agent/now.ts). */

const at = example('learning').me.readiness!
const learning = (r: Partial<Readiness> = {}, o: Partial<Parameters<typeof aboutLearning>[0]> = {}) => aboutLearning({ r: { ...at, ...r }, given: false, pausedUntil: null, wasReady: null, ...o })
const luck = (pot: number, o = {}) => ({ luck: { ...at.luck, pot, ...o } })

test('before it has rules it says how many more trades it needs', () => {
  const o = { yours: 0, need: 5, held: false, reading: false, shown: false }
  assert.equal(aboutNew(o), 'It learns from your trades. After five it writes your rules and practises by them.')
  assert.equal(aboutNew({ ...o, yours: 2, need: 3 }), 'It practises the basics for now. 3 more trades and it writes your rules.')
  assert.equal(aboutNew({ ...o, yours: 4, need: 1 }), 'It practises the basics for now. 1 more trade and it writes your rules.')
  // Someone who took the lessons, or traded with practice money: it goes by that already, and says those aren't the five.
  assert.equal(aboutNew({ ...o, shown: true }), 'It practises what you showed it. After five real trades it writes your rules.')
  assert.equal(aboutNew({ ...o, shown: true, yours: 2, need: 3 }), 'It practises what you showed it. 3 more trades and it writes your rules.')
  assert.equal(aboutNew({ ...o, held: true }), 'It learns when your trade closes.')
  assert.equal(aboutNew({ ...o, held: true, reading: true }), 'It’s reading your past trades.')
})

test('learning: how it does against luck, and when it could use your money', () => {
  assert.deepEqual(learning(), { words: 'Its results could still be luck.', odds: '1 time in 6', sub: 'Luck does as well 1 time in 6. It can use your money at 1 in 20.' })
  // Under 1 in 2 there's no number to say about luck yet.
  assert.deepEqual(learning(luck(1.6)), { words: 'No better than luck yet.', sub: 'It can use your money once luck does as well only 1 time in 20.' })
  assert.deepEqual(learning({ ...luck(1), practice: { ...at.practice, n: 0 } }), { words: 'It practises this from now on.', sub: 'Practice money, live prices. It can use yours once its results beat luck.' })
  // Its share of Claude is used up: said before anything else, whatever its odds.
  assert.equal(learning({}, { pausedUntil: 1 }).sub, 'It practises again at 00:00 UTC. Today’s share of Claude is used up.')
  assert.equal(learning({}, { wasReady: Date.UTC(2026, 11, 22, 9) / 1000 }).sub, 'It was ready on 22 December.')
})

test('what it does right now comes first, and under it why it can’t use your money yet', () => {
  const doing = 'It waits for SOL to close over 62.41, 1.2% from here.'
  const past = { from: 0, to: 0, days: 30, trades: PAST_TO_JUDGE + 7, wins: 5, pnl: -4.1, worstDay: -2, curve: [], list: [] } as unknown as NonNullable<Readiness['past']>
  assert.deepEqual(learning({}, { doing }), { words: doing, sub: 'Luck does as well 1 time in 6. It can use your money at 1 in 20.', odds: '1 time in 6' })
  assert.equal(learning(luck(1.6), { doing }).sub, 'Its results don’t beat luck yet. Once they do, it can use your money.')
  assert.equal(learning({ ...luck(1), practice: { ...at.practice, n: 0 } }, { doing }).sub, 'It practises this from now on. It can use your money once its results beat luck.')
  assert.equal(learning({ past }, { doing }).sub, 'It can’t use your money yet: its rules lost $4.10 on the last 30 days.')
  assert.equal(learning(luck(20.7, { liquidated: 1 }), { doing }).sub, 'It can’t use your money yet: leverage closed out one of its practice trades.')
  assert.equal(learning({ ...luck(20.7), practice: { ...at.practice, n: 6 } }, { doing }).sub, 'It can use your money after 4 more practice trades at the soonest.')
  const not = (sv: string) => ({ ...luck(20.7), past: null, checks: at.checks.map(c => (c.key === 'past' ? { ...c, ok: false, sv } : c)) })
  assert.equal(learning(not('testing'), { doing }).sub, 'It can’t use your money yet: it’s trying its rules on the last 30 days.')
  assert.equal(learning(not('couldn’t test'), { doing }).sub, 'It can’t use your money yet: it couldn’t try its rules on the last 30 days.')
  assert.equal(learning({}, { doing, pausedUntil: 1 }).sub, 'It opens no more today: its share of Claude is used up.')
  assert.equal(learning({}, { doing: null }).words, 'Its results could still be luck.', 'nobody can say: then where it stands')
})

test('what it does right now: a trade it has open, what keeps it, or what it waits for', () => {
  const t = (symbol: string, side: 'long' | 'short', entry: number, pnl: number) => ({ symbol, side, entry, pnl })
  const o = { open: [], held: null, near: 'It waits for SOL to close over 62.41, 1.2% from here.' }
  assert.equal(doingNow(o), o.near)
  assert.equal(doingNow({ ...o, held: 'It waits an hour after a loss, until 14:20 UTC.' }), 'It waits an hour after a loss, until 14:20 UTC.')
  assert.equal(doingNow({ ...o, open: [t('SOL', 'long', 60.14, 0.42)] }), 'It bought SOL at 60.14, +$0.42 so far.')
  assert.equal(doingNow({ ...o, open: [t('SOL', 'short', 60.14, -0.4)] }), 'It shorted SOL at 60.14, −$0.40 so far.')
  assert.equal(doingNow({ ...o, open: [t('SOL', 'long', 60.14, 0.42), t('ETH', 'long', 3020, -0.12)] }), 'It’s in SOL and ETH, +$0.30 so far.')
  assert.equal(doingNow({ ...o, open: [t('SOL', 'long', 60.14, 1), t('ETH', 'long', 3020, 1), t('BTC', 'short', 88000, 1)] }), 'It has 3 practice trades open, +$3.00 so far.')
  assert.equal(doingNow({ open: [], held: null, near: null }), null)
})

test('past the line and still not ready: it says what holds it back, never that luck does', () => {
  const past = { from: 0, to: 0, days: 30, trades: PAST_TO_JUDGE + 7, wins: 5, pnl: -4.1, worstDay: -2, curve: [], list: [] } as unknown as NonNullable<Readiness['past']>
  assert.equal(learning({ ...luck(20.7), past }).words, 'Its rules lost $4.10 on the last 30 days.')
  assert.equal(learning(luck(20.7, { liquidated: 1 })).words, 'Leverage closed out one of its practice trades.')
  assert.equal(learning({ ...luck(20.7), practice: { ...at.practice, n: 6 } }).words, '4 more practice trades.')
  const not = (sv: string) => ({ ...luck(20.7), past: null, checks: at.checks.map(c => (c.key === 'past' ? { ...c, ok: false, sv } : c)) })
  assert.equal(learning(not('testing')).words, 'It’s trying its rules on the last 30 days.')
  assert.equal(learning(not('couldn’t test')).words, 'It couldn’t try its rules on the last 30 days.')
  // On its way there, a loss on past prices is already said, in place of its odds.
  assert.deepEqual(learning({ past }), { words: 'Its results could still be luck.', sub: 'Its rules lost $4.10 on the last 30 days.' })
})

test('ready: the odds are rounded down, so they never promise more than it has', () => {
  assert.deepEqual(aboutReady({ pot: 20.71 }), { words: 'Its results beat luck.', odds: '1 time in 20', sub: 'Luck does as well only 1 time in 20.' })
  assert.deepEqual([each({ won: 24, lost: 16, win: 1.62, loss: 1.23 }), each({ won: 3, lost: 0, win: 1, loss: 0 })], ['24 won $1.62 each, 16 lost $1.23 each', null])
  // The page finds them in the line they stand in.
  assert.ok(aboutReady({ pot: 1999.9 }).sub!.includes('1 time in 1,999'))
  assert.equal(luckWords(20.71), 'If every trade were a coin flip, at most 1 agent in 20 would get this far.')
})

test('it was ready once: only when it said so and stopped', () => {
  const said = { at: 10, kind: 'agent_says_ready' }
  const not = { at: 20, kind: 'agent_not_ready' }
  assert.equal(wasReady([]), null)
  assert.equal(wasReady([said]), null)
  assert.equal(wasReady([not, { at: 15, kind: 'agent_closed' }, said]), 10)
  assert.equal(wasReady([{ ...said, at: 30 }, not, said]), null)
})

test('trading: what it does now, and what it waits for', () => {
  const s = example('ready').me.agent.learned!.strategy
  const o = { open: [], ask: null, funded: true, stopped: false, strategy: s, asks: false }
  const sol = { symbol: 'SOL', side: 'short' as const, entry: 57.614 }
  assert.deepEqual(aboutTrading({ ...o, open: [sol] }), { words: 'It shorted SOL at 57.61.', sub: null })
  assert.equal(aboutTrading({ ...o, open: [{ ...sol, why: 'the 1-hour trend is down, and price bounced up to its average. The stop is 1.5% away.' }] }).sub, 'The 1-hour trend is down, and price bounced up to its average.')
  assert.equal(aboutTrading({ ...o, open: [{ ...sol, side: 'long' }] }).words, 'It bought SOL at 57.61.')
  assert.equal(aboutTrading({ ...o, open: [{ ...sol, stop: 58.47 }] }).words, 'It shorted SOL at 57.61, with its stop at 58.47.')
  assert.equal(aboutTrading({ ...o, open: [sol, sol] }).words, 'It has 2 trades open.')
  assert.equal(aboutTrading({ ...o, ask: { symbol: 'SOL', side: 'short', why: 'the 1-hour trend is down. It bounced.' } }).sub, 'The 1-hour trend is down.')
  assert.equal(aboutTrading({ ...o, funded: false }).words, 'There’s no USDC for it to trade with.')
  assert.deepEqual(aboutTrading({ ...o, stopped: true }), { words: 'Its day has ended at its loss limit.', sub: 'It trades again at 00:00 UTC.' })
  assert.match(aboutTrading(o).words, /\w.*\.$/)
  assert.deepEqual([aboutTrading(o).sub, aboutTrading({ ...o, asks: true }).sub], ['Nothing fits yet.', 'Nothing fits yet. It asks you when one does.'])
  // It knows what it waits for: that, and nothing about what isn't there.
  const near = 'It waits for SOL to close over 62.41, 1.2% from here.'
  assert.deepEqual(aboutTrading({ ...o, near }), { words: near, sub: null })
  assert.deepEqual(aboutTrading({ ...o, near, asks: true }), { words: near, sub: 'It asks you before it goes in.' })
  assert.equal(aboutTrading({ ...o, near, open: [sol] }).words, 'It shorted SOL at 57.61.')
})

test('what it may do with your money: its size, or what your own limit makes of it', () => {
  const m = { tradeUsd: 25, lev: 3, riskUsd: 10.6, dayUsd: 10 }
  assert.deepEqual(termsOf(m, true), ['$25 a trade to start', '3× at most', 'Its day ends at −$10'])
  assert.equal(termsOf({ ...m, tradeUsd: 50, dayUsd: 20 }, false)[0], '$50 a trade')
  // With $25 in the account, 2% of it is what a trade can lose, and the day ends at 5%.
  assert.deepEqual(termsOf({ ...m, riskUsd: 0.5, dayUsd: 1.25 }, true), ['Risks $0.50 a trade', '3× at most', 'Its day ends at −$1.25'])
  assert.equal(termsOf({ ...m, tradeUsd: null, riskUsd: null }, false)[0], 'Your size a trade')
  assert.equal(termsOf({ ...m, riskUsd: null }, true)[0], '$25 a trade to start')
})

test('where its size comes from, a tap away: your limit, what it earned, and what earns the next', () => {
  const m = { tradeUsd: 25, lev: 3, riskUsd: 10.6, dayUsd: 10 }
  const won = (n: number) => Array.from({ length: n }, (_, i) => ({ closedAt: 100 + i, pnl: 0.2 }))
  const size = (n: number) => sizeOut(earnedOf(won(n)))
  assert.match(sizeWhy(m, size(0))!, /^5 more real trades that close even or better together, fees in, and it’s \$50 a trade\.$/)
  assert.match(sizeWhy(m, size(2))!, /^3 more real trades .* it’s \$50 a trade\. 2 of 5 so far, \+\$0\.40\.$/)
  // It has just been given a bigger one: that first.
  assert.match(sizeWhy({ ...m, tradeUsd: 50 }, size(5))!, /^Up to \$50 a trade: .* 5 more real trades .* it’s \$100 a trade\.$/)
  // At the top there's nothing more to earn.
  assert.match(sizeWhy({ ...m, tradeUsd: null, riskUsd: null }, size(40))!, /^Up to your size: /)
  assert.match(sizeWhy({ ...m, riskUsd: 0.5 }, size(2))!, /^Your own limit comes first/)
})

test('which way they went, when that says something', () => {
  const t = (side: 'long' | 'short', pnl: number) => ({ side, pnl })
  assert.deepEqual(sidesOf([t('long', -1.1), t('long', -2.2), t('short', 0.1), t('short', 0.2)]), [{ words: '2 longs', pnl: -3.3 }, { words: '2 shorts', pnl: 0.3 }])
  assert.deepEqual(sidesOf([t('short', 1), t('short', -1)]), [{ words: 'all shorts', pnl: null }])
  assert.deepEqual(sidesOf([t('short', 1)]), [])
  assert.equal(firstOf('The trend is down. It bounced.'), 'The trend is down')
})

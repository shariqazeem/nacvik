import assert from 'node:assert/strict'
import { test } from 'node:test'
import { earnedOf, sizeOut } from '../lib/live/earned'
import { aboutLearning, aboutNew, aboutReady, aboutTrading, each, firstOf, luckWords, sidesOf, sizeWhy, termsOf, wasReady } from '../components/screens/agent/now'
import { example } from '../lib/example'
import { PAST_TO_JUDGE, type Readiness } from '../lib/agent/readiness'

/** What the agent's page says in each state (components/screens/agent/now.ts). */

const sum = { won: 24, lost: 16, win: 1.62, loss: 1.23 } as Parameters<typeof aboutReady>[0]['sum']
const at = example('learning').me.readiness!
const learning = (r: Partial<Readiness> = {}, o: Partial<Parameters<typeof aboutLearning>[0]> = {}) => aboutLearning({ r: { ...at, ...r }, sum, given: false, visitor: false, pausedUntil: null, wasReady: null, ...o })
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

test('learning: how often luck does as well, and under it the one thing worth knowing', () => {
  assert.deepEqual(learning(), { words: 'Luck does as well', odds: '1 time in 6', sub: '24 won $1.62 each, 16 lost $1.23 each', record: true })
  // Under 1 in 2 there's nothing to say about luck yet.
  assert.equal(learning(luck(1.6)).words, 'Luck still does as well.')
  assert.equal(learning({ ...luck(1), practice: { ...at.practice, n: 0 } }).words, 'It has your rules. It practises by them from now on.')
  assert.equal(learning({ ...luck(1), practice: { ...at.practice, n: 0 } }, { given: true }).words, 'It practises your words from now on.')
  assert.equal(learning({ ...luck(1), practice: { ...at.practice, n: 0 } }, { visitor: true }).words, 'It has your rules. With a wallet it practises by them.')
  // Its share of Claude is used up: said before anything else, whatever its odds.
  assert.equal(learning({}, { pausedUntil: 1 }).sub, 'It practises again at 00:00 UTC. Today’s share of Claude is used up.')
  assert.equal(learning({}, { wasReady: Date.UTC(2026, 11, 22, 9) / 1000 }).sub, 'It was ready on 22 December.')
})

test('past the line and still not ready: it says what holds it back, never that luck does', () => {
  const past = { from: 0, to: 0, days: 30, trades: PAST_TO_JUDGE + 7, wins: 5, pnl: -4.1, worstDay: -2, curve: [], list: [] } as unknown as NonNullable<Readiness['past']>
  assert.equal(learning({ ...luck(20.7), past }).words, 'Its rules lost $4.10 on the last 30 days.')
  assert.equal(learning(luck(20.7, { liquidated: 1 })).words, 'Leverage closed out one of its practice trades.')
  assert.equal(learning({ ...luck(20.7), practice: { ...at.practice, n: 6 } }).words, '4 more practice trades.')
  const not = (sv: string) => ({ ...luck(20.7), past: null, checks: at.checks.map(c => (c.key === 'past' ? { ...c, ok: false, sv } : c)) })
  assert.equal(learning(not('testing')).words, 'It’s trying its rules on the last 30 days.')
  assert.equal(learning(not('couldn’t test')).words, 'It couldn’t try its rules on the last 30 days.')
  // On its way there, a loss on past prices is already said, under its odds.
  assert.deepEqual([learning({ past }).odds, learning({ past }).sub], ['1 time in 6', 'Its rules lost $4.10 on the last 30 days.'])
})

test('ready: the odds are rounded down, so they never promise more than it has', () => {
  assert.equal(aboutReady({ pot: 20.71, sum }).odds, '1 time in 20')
  assert.equal(aboutReady({ pot: 1999.9, sum }).odds, '1 time in 1,999')
  assert.equal(luckWords(20.71), 'If every trade were a coin flip, at most 1 agent in 20 would get this far.')
  assert.equal(each({ won: 3, lost: 0, win: 1, loss: 0 }), null)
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

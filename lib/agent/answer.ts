import { lastTest } from '@/lib/live/livetestof'
import { TEST_TRADES, testScore } from '@/lib/live/livetest'
import { positionsOf } from '@/lib/practice/book'
import { coached } from './coach'
import { readinessFor } from './gates'
import { inheritedOf, withInherited } from './inherit'
import { givenOf, withTaught } from './taught'
import { lessonsOf } from '@/lib/live/realtrades'
import { learn, MIN_TRADES, type Finding } from './learn'
import { overlay, recordOf } from './mind'
import { asSentence } from './plain'
import { startingFor } from './start'
import { signed } from './steps'
import { agentOf } from './trader'

/**
 * Ask's answer when Claude can't be asked, because today's Claude limit for questions is reached or it isn't on: one
 * plain sentence that says so, then what your record says about what you asked, matched on a few plain words
 * (your strategy, what works, what costs you, the agent's own trades) or else your totals. Only findings
 * and numbers already in the record, in the same plain sentences the rest of the app uses.
 */

export const NO_CLAUDE = 'Today’s Claude limit for questions is reached, so until 00:00 UTC I’m answering from your record alone.'
/** The same with no Claude at all. */
export const CLAUDE_OFF = 'My AI isn’t on right now, so I’m answering from your record alone.'

/**
 * What Ask answers from: your record, and your agent as it stands now. The rules it trades by (from your trades, from
 * your own words, or passed on to you), how its practice and past prices hold up, and its live test, so "what's your
 * strategy" and "how is the test going" are answered from what it does, not only from what your trades say.
 */
export function askRecord(wallet: string) {
  // As it trades it now: your rules and your edit laid over it, and its sentences with them (./lines.ts).
  const own = agentOf(wallet)?.learned?.strategy ?? null
  const s = own && coached(wallet, own, 'practice').strategy
  const given = givenOf(wallet)
  const inh = inheritedOf(wallet)
  const rd = readinessFor(wallet)
  const t = lastTest(wallet)
  return {
    ...recordOf(wallet),
    yourAgentNow: {
      strategyFrom: !s ? null : given ? 'my own words' : inh?.keep === 'theirs' ? `${inh.name}, who passed it on to me` : 'my trades',
      ...(given ? { inMyWords: given.words } : {}),
      rules: s ? (s.lines?.length ? s.lines.map(l => l.text) : s.rules) : [],
      // Before it has a strategy of theirs it still practises, on these.
      ...(s ? {} : untilThen(wallet)),
      practice: { closed: rd.practice.n, needed: rd.practice.toReady, last: rd.practice.recent, oddsOfLuck: `1 in ${Math.max(1, Math.floor(rd.luck.pot))}`, oddsNeeded: `1 in ${rd.luck.odds}` },
      pastPrices: rd.past ? { days: rd.past.days, trades: rd.past.trades, wins: rd.past.wins, pnl: rd.past.pnl } : null,
      ready: rd.ready,
      next: rd.next,
      liveTest: t ? { running: t.endedAt == null, realTrades: t.trades, of: TEST_TRADES, open: t.open, won: t.wins, pnl: t.pnl, endedBecause: t.end } : 'none yet',
    },
  }
}

/** What it practises until there are enough trades of theirs to write rules from (lib/agent/start.ts). */
const untilThen = (wallet: string) => {
  const { s, lessons } = startingFor(wallet, [])
  return { practisingUntilThen: { from: lessons ? 'my answers in the first lessons' : 'the basics Learn teaches, the same for everyone', rules: s.rules, countsTowardReady: false }, tradesOfMineNeeded: Math.max(0, MIN_TRADES - lessonsOf(wallet).length) }
}

const finding = (lead: string, f: Finding) => `${lead}: ${f.title}. ${asSentence(f.detail)}`
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function recordAnswer(wallet: string, question: string, why = NO_CLAUDE): string {
  const q = question.toLowerCase()
  const closed = lessonsOf(wallet).slice(0, 60)
  const learned = withTaught(withInherited(overlay(learn(closed), wallet), wallet), wallet)
  const worst = learned.mistakes[0]
  const best = learned.best[0]
  const totals = learned.trades
    ? `You’ve closed ${plural(learned.trades, 'trade')}, ${learned.wins} up, ${signed(learned.pnl)} in all.`
    : 'You haven’t closed a trade yet, so your record has nothing to answer from.'

  const test = lastTest(wallet)
  let body: string
  if (test && /\blive test\b|\breal (?:money|trades?|usdc)\b/.test(q)) {
    body = test.endedAt == null ? `My live test is on: ${testScore(test)}, of ${TEST_TRADES} at most, in the smallest orders there are.` : `My last live test made ${testScore(test)}.`
  } else if (/strateg|rule|plan|setup/.test(q)) {
    const s = learned.strategy && coached(wallet, learned.strategy, 'practice').strategy
    if (!s) body = `I don’t have a strategy yet: I need ${plural(learned.needed, 'more closed trade')} of yours.`
    else {
      const rules = (s.lines?.length ? s.lines.map(l => l.text) : s.rules).slice(0, 4).map(asSentence)
      body = `${s.headline ? `My strategy: ${asSentence(s.headline)} ` : ''}${rules.join(' ')}`
    }
  } else if (/\b(you|your|agent)\b.*\b(trades?|did|made|doing|record)\b|\bdid you\b/.test(q) && !/\bmy\b/.test(q)) {
    const mine = positionsOf(wallet, 'agent', 'closed', 500)
    const pnl = mine.reduce((s, p) => s + (p.pnl ?? 0), 0)
    body = mine.length ? `I’ve closed ${plural(mine.length, 'practice trade')}, ${mine.filter(p => (p.pnl ?? 0) > 0).length} up, ${signed(pnl)} in all, in practice money.` : 'I haven’t closed a practice trade yet.'
  } else if (/worst|mistake|wrong|cost|los[se]|bad|habit|improve|better|fix|stop doing/.test(q)) {
    body = worst ? finding('What costs you most', worst) : `${totals} Nothing in it stands out as costing you yet.`
  } else if (/best|good|well|work|strength|right|edge/.test(q)) {
    body = best ? finding('What works best for you', best) : `${totals} Nothing in it stands out as working best yet.`
  } else {
    body = [totals, worst ? finding('What costs you most', worst) : best ? finding('What works best for you', best) : ''].filter(Boolean).join(' ')
  }
  return `${why}\n\n${body}`
}

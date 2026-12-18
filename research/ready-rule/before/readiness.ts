// The ready rule exactly as the app ran it until 18 Dec 2026 (lib/agent/readiness.ts at commit 43bc254), kept here so
// the test can always compare against it.
import { MIN_TRADES } from '../../../lib/agent/learn'

/**
 * When your agent is ready, in its own words and on evidence you can check. It learns from what you do (your
 * trades, the marks you draw, the changes you make to an order) and practises your strategy with practice money
 * on live prices, all the time. It tells you it's ready when every one of these holds, each a line with its number:
 *
 *   1. It learned your strategy: from at least MIN_TRADES of your closed trades (your Pacifica history counts).
 *   2. It practised it: at least PRACTICE_TO_READY of its practice trades closed on your strategy.
 *   3. Its practice holds up: its last PRACTICE_TO_READY of them are at $0 or better after fees, none liquidated.
 *   4. Past prices agree: its rules over the last days of its markets are at $0 or better after fees
 *      (lib/agent/backtest.ts). Too few trades there to judge doesn't hold it back, and the line says so.
 *
 * Then you can unlock it: it trades your balance on its own, inside your limits, and keeps learning. Pure on
 * purpose (no database, no network), so the server's gate for real money, every screen and the tests read the same
 * arithmetic. It never says it will make money: practice and past prices, not a promise.
 */

export { MIN_TRADES }
export const PRACTICE_TO_READY = 10
/** Fewer trades than this on past prices is too few to judge either way. */
export const PAST_TO_JUDGE = 5

export type ReadyKey = 'learned' | 'practised' | 'holds' | 'past'
/**
 * One check: `short` and `sv` are the row on screen (a name and a figure); `text`, `v` and `s` are its words, one tap
 * away (17 Dec, the clean round).
 */
export type ReadyCheck = { key: ReadyKey; ok: boolean; short: string; sv: string; text: string; v: string; s?: string }

/** One of its practice trades, closed: what it made after fees and how it ended. */
export type PracticeTrade = { pnl: number | null; reason?: string | null }

/** Its rules on past prices (lib/agent/backtest.ts): the trades they took and what they made after fees. */
export type PastResult = { days: number; trades: number; wins: number; pnl: number; worstDay: number | null; markets: string[]; from: number; to: number }

export type ReadinessIn = {
  /** It has a strategy: written from your trades, or someone's passed on to you. */
  strategy: boolean
  /** Your closed trades it learned from, and how many more it needs before it writes your strategy. */
  yours: number
  need: number
  /** The marks you've drawn on the chart, kept or gone: how you read a chart is part of what it learns. */
  marks: number
  /** Its closed practice trades on your strategy, newest first. */
  practice: PracticeTrade[]
  /** Its practice trades open now. */
  open?: number
  /** Its rules on past prices (lib/agent/past.ts); undefined leaves the line out, null while it's testing or when it couldn't. */
  past?: PastResult | null
  /** Why there's no result yet: it's testing now, or the last try couldn't run. */
  pastNote?: 'testing' | 'failed'
  /** When it trades by a strategy someone passed on to you: whose, and from how many of their trades. */
  from?: { name: string; trades: number } | null
}

export type Readiness = {
  ready: boolean
  checks: ReadyCheck[]
  /** How many of the checks hold. */
  done: number
  /** What it needs next, in its own words; null when it's ready. */
  next: string | null
  strategy: boolean
  yours: number
  need: number
  marks: number
  practice: { n: number; toReady: number; open: number; recent: { n: number; wins: number; pnl: number; liquidated: number } }
  past: PastResult | null
}

const usd = (n: number) => `${n < 0 ? '−' : '+'}$${Math.abs(n).toFixed(2)}`
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function readinessOf(i: ReadinessIn): Readiness {
  const n = i.practice.length
  const last = i.practice.slice(0, PRACTICE_TO_READY)
  const recent = {
    n: last.length,
    wins: last.filter(p => (p.pnl ?? 0) > 0).length,
    pnl: Math.round(last.reduce((s, p) => s + (p.pnl ?? 0), 0) * 100) / 100,
    liquidated: last.filter(p => p.reason === 'liquidated').length,
  }
  const learned = i.strategy
  const practised = learned && n >= PRACTICE_TO_READY
  const holds = practised && recent.pnl >= 0 && recent.liquidated === 0
  const past = i.past ?? null
  const pastJudged = past != null && past.trades >= PAST_TO_JUDGE
  const pastOk = i.past === undefined ? true : past == null ? false : !pastJudged || past.pnl >= 0

  const checks: ReadyCheck[] = [
    {
      key: 'learned',
      ok: learned,
      short: i.from ? `${i.from.name}’s strategy` : 'Your strategy',
      sv: i.from ? plural(i.from.trades, 'trade') : learned ? `${plural(i.yours, 'trade')}${i.marks ? ` · ${plural(i.marks, 'mark')}` : ''}` : `${Math.min(i.yours, MIN_TRADES)} of ${MIN_TRADES} trades`,
      text: i.from ? `Learned ${i.from.name}’s strategy` : 'Learned your strategy',
      v: i.from ? plural(i.from.trades, 'trade') : learned ? plural(i.yours, 'trade') : `${Math.min(i.yours, MIN_TRADES)} of ${MIN_TRADES} trades`,
      s: i.from ? 'passed on to you' : i.marks ? `and ${plural(i.marks, 'mark')} you drew` : learned ? 'yours, losses included' : 'your trades and the marks you draw',
    },
    {
      key: 'practised',
      ok: practised,
      short: 'Practice trades',
      sv: `${Math.min(n, PRACTICE_TO_READY)} of ${PRACTICE_TO_READY}`,
      text: `Practised it ${PRACTICE_TO_READY} times`,
      v: `${Math.min(n, PRACTICE_TO_READY)} of ${PRACTICE_TO_READY}`,
      s: i.open ? `practice money · ${i.open} open now` : 'practice money, live prices',
    },
    {
      key: 'holds',
      ok: holds,
      short: `Last ${PRACTICE_TO_READY} at $0 or better`,
      sv: recent.liquidated ? 'a liquidation' : recent.n ? `${usd(recent.pnl)}${recent.n < PRACTICE_TO_READY ? ' so far' : ''}` : 'none closed',
      text: 'Practice at $0 or better',
      v: recent.n ? `${usd(recent.pnl)}${recent.n < PRACTICE_TO_READY ? ' so far' : ''}` : 'none closed yet',
      s: recent.liquidated ? 'a liquidation in its last trades' : recent.n ? `last ${recent.n} · ${recent.wins} won · after fees` : `its last ${PRACTICE_TO_READY}, after fees`,
    },
  ]
  if (i.past !== undefined)
    checks.push({
      key: 'past',
      ok: learned && pastOk,
      short: `Past ${past?.days ?? 30} days`,
      sv: past != null ? (pastJudged ? usd(past.pnl) : plural(past.trades, 'trade')) : !learned ? 'not tested yet' : i.pastNote === 'failed' ? 'couldn’t test' : 'testing now',
      text: 'Past prices agree',
      v: past != null ? (pastJudged ? usd(past.pnl) : plural(past.trades, 'trade')) : !learned ? 'not tested yet' : i.pastNote === 'failed' ? 'couldn’t test' : 'testing now',
      s: past == null ? 'its rules on the last 30 days of prices' : pastJudged ? `${plural(past.trades, 'trade')} · ${past.wins} won · last ${past.days} days` : `too few in ${past.days} days to judge`,
    })

  const ready = checks.every(c => c.ok)
  let next: string | null = null
  if (!learned) next = i.yours ? `I write your strategy after ${plural(Math.max(1, i.need), 'more trade')} of yours.` : `I learn from your trades and the marks you draw. I write your strategy after your first ${MIN_TRADES} trades.`
  // Past prices already say no: said now, whatever else is open, so no one waits days for an answer the screen has.
  else if (past != null && pastJudged && !pastOk)
    next = `Not yet: on the last ${past.days} days of prices my rules made ${usd(past.pnl)} after fees. I keep practising and look for a change that holds up, and your next trades rewrite my rules.`
  else if (!practised) next = `I’m practising your strategy: ${plural(PRACTICE_TO_READY - n, 'more practice trade')}, then I’ll tell you if I’m ready.`
  else if (!holds) next = recent.liquidated ? 'Not yet: one of my last practice trades was liquidated. I keep practising.' : `Not yet: my last ${PRACTICE_TO_READY} practice trades are ${usd(recent.pnl)} after fees. I keep practising.`
  else if (!pastOk)
    next =
      past != null
        ? `Not yet: on the last ${past.days} days of prices my rules made ${usd(past.pnl)} after fees. I keep practising, and your next trades rewrite them.`
        : i.pastNote === 'failed'
          ? 'Not yet: I couldn’t test my rules on past prices. I’ll try again.'
          : 'Almost: I’m testing my rules on the last 30 days of prices.'

  return {
    ready,
    checks,
    done: checks.filter(c => c.ok).length,
    next,
    strategy: i.strategy,
    yours: i.yours,
    need: learned ? 0 : Math.max(1, i.need),
    marks: i.marks,
    practice: { n, toReady: PRACTICE_TO_READY, open: i.open ?? 0, recent },
    past,
  }
}

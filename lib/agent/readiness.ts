import { MIN_TRADES } from './least'

/**
 * When your agent is ready, in its own words and on evidence you can check. It learns from what you do (your
 * trades, the marks you draw, the changes you make to an order) and practises your strategy with practice money
 * on live prices, all the time. It tells you it's ready when every one of these holds, each a line with its number:
 *
 *   1. It learned your strategy: from at least MIN_TRADES of your closed trades (your Pacifica history counts).
 *   2. It practised it: at least PRACTICE_TO_READY of its practice trades closed on your strategy.
 *   3. Its practice beats luck: its bet against luck (below) has reached LUCK_ODDS, none of its last LIQ_WINDOW
 *      practice trades liquidated.
 *   4. Past prices agree: its rules over the last days of its markets are at $0 or better after fees
 *      (lib/agent/backtest.ts). Too few trades there to judge doesn't hold it back, and the line says so.
 *
 * The bet against luck (3). Until 18 Dec, 3 was "its last 10 at $0 or better", checked again after every trade. Tested
 * on a year of Pacifica's prices with strategies that have no edge at all, that told most of them they were ready
 * (research/ready-rule). Now it bets: a pot starts at 1, and on every practice trade it bets a share of the pot that
 * the trade makes money, the result counted in units of what the trade risked at entry (a loss beyond twice that
 * counts as twice; a liquidation fails 3 on its own). Five shares at once, 2.5% to 40%, averaged. With no edge after
 * fees the pot is expected never to grow, so luck alone takes it to LUCK_ODDS at most 1 time in LUCK_ODDS, however long
 * it practises and however often it's checked (Ville's inequality); with a real edge it grows. "1 in 6" on screen is the
 * pot: luck alone gets this far at most 1 time in 6.
 *
 * Trades that overlap (22 Dec, when its practice went to any pair). Pairs move together, so five longs open at once
 * can be one lucky morning counted five times: betting the whole pot on each let luck through 9 to 16 times in 100 on
 * a strategy that only goes one way (research/ready-rule). So a trade bets a share of what isn't riding on another:
 * when it opens, the most every open trade could still lose is set aside first, and an open trade counts as lost until
 * it closes. The pot shown is what would be left then. One trade at a time, it is the same bet as before.
 *
 * Then you can unlock it: it trades your balance on its own, inside your limits, and keeps learning. Pure on
 * purpose (no database, no network), so the server's gate for real money, every screen and the tests read the same
 * arithmetic. It never says it will make money: practice and past prices, not a promise.
 */

export { MIN_TRADES }
export const PRACTICE_TO_READY = 10
/** Ready when luck alone would take its practice this far at most 1 time in this many. */
export const LUCK_ODDS = 20
/** A liquidation in this many of its latest practice trades holds it back on its own. */
export const LIQ_WINDOW = 30
/** The shares of the pot it bets on each trade, all at once, averaged. */
const SHARES = [0.025, 0.05, 0.1, 0.2, 0.4]
/** Rules that change once it trades real money: practice trades the new ones have to hold up in first (lib/agent/proven.ts). */
export const PROVE_TRADES = 5
/** Fewer trades than this on past prices is too few to judge either way. */
export const PAST_TO_JUDGE = 5

export type ReadyKey = 'learned' | 'practised' | 'holds' | 'past'
/**
 * One check: `short` and `sv` are the row on screen (a name and a figure); `text`, `v` and `s` are its words, one tap
 * away (17 Dec, the clean round).
 */
export type ReadyCheck = { key: ReadyKey; ok: boolean; short: string; sv: string; text: string; v: string; s?: string }

/**
 * One of its practice trades, closed: what it made after fees, how it ended, and what it risked when it went in (the
 * loss if its stop filled, fees in; riskAtEntry). A trade without a risk isn't bet on.
 */
export type PracticeTrade = {
  pnl: number | null
  reason?: string | null
  risk?: number | null
  /** When it went in and closed, in seconds: which trades were open together. Left out, they're one after another. */
  at?: number | null
  closed?: number | null
  /** The trade's id, so a step of the climb can open it. */
  id?: number
}

/**
 * One step of its climb to LUCK_ODDS, for the picture: the pot of everything closed so far, right after this trade
 * closed, so a win goes up and a loss goes down. The rule counts what is still open as lost; until the pot is there
 * even so, a step stays just under the mark.
 */
export type LuckStep = { id: number | null; pot: number }

/** What a trade risked when it went in: the loss if its stop filled, with the taker fee both ways. */
export const riskAtEntry = (size: number, stopPct: number, feeOpen: number, fee = 0.0004) => size * (stopPct + fee * (1 - stopPct)) + feeOpen

/** A trade's result in units of what it risked, a loss beyond twice that counted as twice; null when it has no risk. */
export function inRisk(t: PracticeTrade): number | null {
  if (t.pnl == null || !t.risk || !(t.risk > 0)) return null
  return Math.max(-WORST, t.pnl / t.risk)
}

/** The most a trade can lose, in units of what it risked. */
const WORST = 2

/**
 * Its bet against luck over these trades (newest first, as they're read) and the ones open now (when each went in, in
 * seconds): the pot, from 1, with everything still riding counted as lost, how many closed trades it bet on, and its
 * climb, a step for each of them.
 */
export function luckOf(practice: PracticeTrade[], open: number[] = []): { pot: number; counted: number; steps: LuckStep[] } {
  type Bet = { x: number; at: number | null; closed: number | null; id: number | null }
  const bets = practice.map(t => ({ x: inRisk(t), at: t.at ?? null, closed: t.closed ?? null, id: t.id ?? null })).filter((b): b is Bet => b.x != null).reverse()
  const timed = bets.every(b => b.at != null && b.closed != null)
  // In the order things happened; a close and an open in the same second, the close first.
  const events = bets.flatMap((b, i) => [{ t: timed ? b.at! : 2 * i, opens: 1, i }, { t: timed ? Math.max(b.at! + 1, b.closed!) : 2 * i + 1, opens: 0, i }])
  open.forEach((at, k) => events.push({ t: timed ? at : 2 * bets.length + k, opens: 1, i: bets.length + k }))
  events.sort((a, b) => a.t - b.t || a.opens - b.opens)
  const pot = SHARES.map(() => 1)
  const riding = SHARES.map(() => 0)
  const stake: number[][] = []
  const steps: LuckStep[] = []
  const now = () => pot.reduce((s, p, j) => s + p - riding[j], 0) / SHARES.length
  const closedSoFar = () => pot.reduce((s, p) => s + p, 0) / SHARES.length
  for (const e of events) {
    for (let j = 0; j < SHARES.length; j++) {
      if (e.opens) {
        const bet = SHARES[j] * (pot[j] - riding[j])
        ;(stake[e.i] ??= [])[j] = bet
        riding[j] += WORST * bet
      } else {
        const bet = stake[e.i][j]
        pot[j] += bet * bets[e.i].x
        riding[j] -= WORST * bet
      }
    }
    if (!e.opens) steps.push({ id: bets[e.i].id, pot: now() >= LUCK_ODDS ? closedSoFar() : Math.min(closedSoFar(), LUCK_ODDS - 0.01) })
  }
  return { pot: now(), counted: bets.length, steps }
}

/** The pot as odds people read: "1 in 6". */
export const oddsWords = (pot: number) => `1 in ${pot >= 1000 ? '1,000+' : Math.floor(pot)}`

/** Its rules on past prices (lib/agent/backtest.ts): the trades they took and what they made after fees. */
export type PastResult = { days: number; trades: number; wins: number; pnl: number; worstDay: number | null; markets: string[]; from: number; to: number }

export type ReadinessIn = {
  /** It has a strategy: written from your trades, someone's passed on to you, or given in your own words. */
  strategy: boolean
  /** The one it trades by is the one you gave it in words (lib/agent/taught.ts). */
  given?: boolean
  /** Your closed trades it learned from, and how many more it needs before it writes your strategy. */
  yours: number
  need: number
  /** The marks you've drawn on the chart, kept or gone: how you read a chart is part of what it learns. */
  marks: number
  /** Its closed practice trades on your strategy, newest first. */
  practice: PracticeTrade[]
  /** Its practice trades open now, and when each went in (seconds): its bet against luck counts them as lost until they close. */
  open?: number
  opens?: number[]
  /** Its rules on past prices (lib/agent/past.ts); undefined leaves the line out, null while it's testing or when it couldn't. */
  past?: PastResult | null
  /** Why there's no result yet: it's testing now, or the last try couldn't run. */
  pastNote?: 'testing' | 'failed'
  /** When it trades by a strategy someone passed on to you: whose, and from how many of their trades. */
  from?: { name: string; trades: number; words?: boolean } | null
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
  /** Its bet against luck: the pot (1 to start), the pot it needs, and how many practice trades it bet on. */
  luck: { pot: number; odds: number; counted: number; liquidated: boolean }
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
  const bet = luckOf(i.practice, i.opens)
  const liquidated = i.practice.slice(0, LIQ_WINDOW).some(p => p.reason === 'liquidated')
  const luck = { pot: Math.round(bet.pot * 100) / 100, odds: LUCK_ODDS, counted: bet.counted, liquidated }
  const beats = bet.pot >= LUCK_ODDS
  const holds = practised && beats && !liquidated
  const luckV = liquidated ? 'a liquidation' : bet.pot >= 2 ? oddsWords(bet.pot) : 'not yet'
  const past = i.past ?? null
  const pastJudged = past != null && past.trades >= PAST_TO_JUDGE
  const pastOk = i.past === undefined ? true : past == null ? false : !pastJudged || past.pnl >= 0

  const checks: ReadyCheck[] = [
    {
      key: 'learned',
      ok: learned,
      short: i.from ? `${i.from.name}’s strategy` : 'Your strategy',
      sv: i.given ? 'in your words' : i.from ? (i.from.words ? 'in their words' : plural(i.from.trades, 'trade')) : learned ? `${plural(i.yours, 'trade')}${i.marks ? ` · ${plural(i.marks, 'mark')}` : ''}` : `${Math.min(i.yours, MIN_TRADES)} of ${MIN_TRADES} trades`,
      text: i.from ? `Learned ${i.from.name}’s strategy` : 'Learned your strategy',
      v: i.given ? 'in your words' : i.from ? (i.from.words ? 'in their words' : plural(i.from.trades, 'trade')) : learned ? plural(i.yours, 'trade') : `${Math.min(i.yours, MIN_TRADES)} of ${MIN_TRADES} trades`,
      s: i.given ? 'you gave it; practice and past prices test it' : i.from ? 'passed on to you' : i.marks ? `and ${plural(i.marks, 'mark')} you drew` : learned ? 'yours, losses included' : 'your trades and the marks you draw',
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
      short: 'Beats luck',
      sv: luckV,
      text: 'Practice beats luck',
      v: luckV,
      s: liquidated
        ? `a liquidation in its last ${LIQ_WINDOW} practice trades`
        : bet.pot >= 2
          ? `luck alone gets this far at most ${oddsWords(bet.pot).replace('1 in', '1 time in')} · ready at 1 in ${LUCK_ODDS}${i.opens?.length ? ' · open trades count as lost until they close' : ''}`
          : `ready when luck alone gets this far at most 1 time in ${LUCK_ODDS}`,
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
  // What changes its rules: your next trades, or your words when you gave it the strategy.
  const rewrite = i.given ? ', and you can change your words any time' : ', and your next trades rewrite my rules'
  let next: string | null = null
  if (!learned) next = i.yours ? `I write your strategy after ${plural(Math.max(1, i.need), 'more trade')} of yours, or give me one in your own words.` : `I learn from your trades and the marks you draw. I write your strategy after your first ${MIN_TRADES} trades, or give me one in your own words.`
  // Past prices already say no: said now, whatever else is open, so no one waits days for an answer the screen has.
  else if (past != null && pastJudged && !pastOk)
    next = `Not yet: on the last ${past.days} days of prices my rules made ${usd(past.pnl)} after fees. I keep practising and look for a change that holds up${rewrite}.`
  else if (!practised) next = `I’m practising your strategy: ${plural(PRACTICE_TO_READY - n, 'more practice trade')}, then I’ll tell you if I’m ready.`
  else if (!holds)
    next = liquidated
      ? `Not yet: one of my last ${LIQ_WINDOW} practice trades was liquidated. I keep practising.`
      : bet.pot >= 2
        ? `Not yet: luck alone could take my practice this far 1 time in ${Math.floor(bet.pot)}. I’m ready at 1 in ${LUCK_ODDS}. I keep practising.`
        : `Not yet: my practice hasn’t beaten luck. I’m ready when luck alone would get this far at most 1 time in ${LUCK_ODDS}. I keep practising.`
  else if (!pastOk)
    next =
      past != null
        ? `Not yet: on the last ${past.days} days of prices my rules made ${usd(past.pnl)} after fees. I keep practising${rewrite}.`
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
    luck,
    past,
  }
}

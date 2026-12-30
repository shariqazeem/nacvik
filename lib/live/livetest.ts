/**
 * A live test: your agent trades your own USDC before it says it's ready, because you started it, and only this much.
 * Each order is the smallest its market takes, one trade is open at a time, and it ends after 10 trades, after 7 days,
 * when another trade could take it past −$2, or when you stop it. Your own limits and day stop hold as always. It
 * unlocks nothing: its practice goes on beside it, and that is still what says it's ready.
 *
 * Pure on purpose (no database, no network): the server, the engine, the screens and the tests read the same rules.
 */

export const TEST_TRADES = 10
export const TEST_DAYS = 7
export const TEST_LOSS_USD = 2

/** Why it ended: its own three limits, you, or something you did that ends it. */
export type TestEnd = 'trades' | 'days' | 'loss' | 'you' | 'unlocked' | 'key' | 'strategy'

export type LiveTest = {
  id: number
  /** Unix seconds. */
  startedAt: number
  /** No new trade after this. */
  until: number
  endedAt: number | null
  end: TestEnd | null
  /** Trades it placed (one the exchange never filled isn't one), how many are open, and how the closed ones went, fees in. */
  trades: number
  open: number
  closed: number
  wins: number
  pnl: number
  /** What it was waiting on at its last look, a moment ago; null when it was looking for a trade as usual. */
  note?: TestNote | null
}

/** Why a running test isn't trading right now, in your agent's words. `limits`: a limit of yours is what holds it. */
export type TestNote = { text: string; limits?: boolean }

/** What its first order would be, sized and checked by the server the way it would place it (lib/live/real.ts, testPlan). */
export type TestPlan = {
  symbol: string
  /** Kept to the pairs its strategy names; otherwise it goes where its practice goes. */
  only: boolean
  marginUsd: number
  leverage: number
  /** The most that order loses at its stop, slippage and fees in. */
  worstUsd: number
  /** The chart sets its stop, so how much differs from trade to trade: `worstUsd` is the furthest one's. */
  upTo?: true
  /** Its day ends here, inside your own day stop. */
  dayStopUsd: number
}

const cents = (n: number) => Math.round(n * 100) / 100

/** A running test that has nothing left to do: every trade it may place has closed, or its time is up with nothing open. */
export function testOver(t: LiveTest, nowSec: number): TestEnd | null {
  if (t.endedAt != null || t.open > 0) return null
  if (t.trades >= TEST_TRADES) return 'trades'
  if (nowSec >= t.until) return 'days'
  return cents(t.pnl) <= -TEST_LOSS_USD ? 'loss' : null
}

/** Whether it may open one more now. */
export const testMayOpen = (t: LiveTest, nowSec: number) => t.endedAt == null && t.open === 0 && t.trades < TEST_TRADES && nowSec < t.until && cents(t.pnl) > -TEST_LOSS_USD

/** One more trade that could lose `worstUsd` would take it past −$2. */
export const testPastLoss = (t: Pick<LiveTest, 'pnl'>, worstUsd: number) => cents(t.pnl - worstUsd) < -TEST_LOSS_USD

const signed = (n: number) => `${n < -0.004 ? '−' : '+'}$${Math.abs(n).toFixed(2)}`

/** "4 trades, 1 won, −$0.31", or "no trades". */
export function testScore(t: Pick<LiveTest, 'trades' | 'open' | 'closed' | 'wins' | 'pnl'>): string {
  if (!t.trades) return 'no trades'
  const n = `${t.trades} trade${t.trades === 1 ? '' : 's'}`
  if (!t.closed) return `${n}, still open`
  return `${n}, ${t.wins} won, ${signed(t.pnl)}${t.open ? `, ${t.open} still open` : ''}`
}

/** How it ended, in your agent's words. */
export function testEndWords(t: LiveTest): string {
  const score = testScore(t)
  const said: Record<TestEnd, string> = {
    trades: `My live test is over: ${score}.`,
    days: `My live test is over after ${TEST_DAYS} days: ${score}.`,
    loss: `My live test is over: another trade could take it past −$${TEST_LOSS_USD}. It made ${score}.`,
    you: `You stopped my live test: ${score}.`,
    unlocked: `You unlocked me, so my live test is over: ${score}.`,
    key: `You took my key back, so my live test is over: ${score}.`,
    strategy: `My strategy changed, so my live test is over: ${score}.`,
  }
  return `${said[t.end ?? 'you']}${t.open && t.end !== 'key' ? ' What’s open keeps its stop and take profit.' : ''}`
}

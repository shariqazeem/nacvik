/**
 * Earned size: how big your agent's real trades may be, earned on its own record. Pure on purpose (no
 * database, no network), so the server, the screens and the tests read the same arithmetic.
 *
 * - It starts at $25 a trade, 3×, with its own day stop at −$10.
 * - Every 5 of its real trades that close even or better, fees in, it earns the next size:
 *   $25 → $50 → $100 → $250 → $500 → $1,000 → your size (only your limits).
 * - 5 that close down, together, step it back one size. So does a liquidation, at once.
 * - Its day stop grows with it (two fifths of a trade), and never past yours.
 * - Your limits always come first: what one trade may lose at its stop, your leverage, your day stop, and
 *   your free USDC. Its leverage stays 3× at most at every size.
 *
 * "Its real trades" are the ones it placed on your account: each one you said yes to, or one it placed on its
 * own. Calls (no money) never count here: size is earned with real money only.
 */

export const SIZE_STEPS = [25, 50, 100, 250, 500, 1_000] as const
export const DAY_STEPS = [10, 20, 40, 100, 200, 400] as const
export const TRADES_PER_SIZE = 5
/** The level past the last step: no size of its own, only your limits. */
export const TOP = SIZE_STEPS.length

export type EarnedTrade = { closedAt: number; pnl: number; reason?: string | null }

export type Earned = {
  /** 0 is $25 a trade; TOP is your size. */
  level: number
  /** Its most per trade, as margin; null at the top, where only your limits apply. */
  perTradeUsd: number | null
  /** Its own day stop; null at the top, where yours is the only one. */
  dayStopUsd: number | null
  /** Its closed real trades since its size last changed, toward the next step (0–4). */
  run: number
  /** Their result together, fees in. */
  runPnl: number
  /** The next size: dollars a trade, 'yours' for your size, null at the top. */
  next: number | 'yours' | null
  /** The last change, and why: a run of 5 (up or down), or a liquidation. */
  last: null | { dir: 'up' | 'down'; at: number; pnl: number; why: 'run' | 'liquidated' }
  /** All its closed real trades. */
  trades: number
}

const cents = (n: number) => Math.round(n * 100) / 100

export function sizeAt(level: number): { perTradeUsd: number | null; dayStopUsd: number | null } {
  const l = Math.max(0, Math.min(TOP, Math.floor(level)))
  return l >= TOP ? { perTradeUsd: null, dayStopUsd: null } : { perTradeUsd: SIZE_STEPS[l], dayStopUsd: DAY_STEPS[l] }
}

/** Its size from its closed real trades, replayed in the order they closed. */
export function earnedOf(trades: EarnedTrade[]): Earned {
  const closed = trades.filter(t => Number.isFinite(t.closedAt) && Number.isFinite(t.pnl)).sort((a, b) => a.closedAt - b.closedAt)
  let level = 0
  let run = 0
  let runPnl = 0
  let last: Earned['last'] = null
  for (const t of closed) {
    if (t.reason === 'liquidated') {
      // A liquidation is a step down at once, whatever the run says.
      if (level > 0) level -= 1
      last = { dir: 'down', at: t.closedAt, pnl: cents(t.pnl), why: 'liquidated' }
      run = 0
      runPnl = 0
      continue
    }
    run += 1
    runPnl += t.pnl
    if (run < TRADES_PER_SIZE) continue
    const pnl = cents(runPnl)
    if (pnl >= 0) {
      if (level < TOP) {
        level += 1
        last = { dir: 'up', at: t.closedAt, pnl, why: 'run' }
      }
    } else if (level > 0) {
      level -= 1
      last = { dir: 'down', at: t.closedAt, pnl, why: 'run' }
    }
    run = 0
    runPnl = 0
  }
  const { perTradeUsd, dayStopUsd } = sizeAt(level)
  const next = level >= TOP ? null : level === TOP - 1 ? 'yours' : SIZE_STEPS[level + 1]
  return { level, perTradeUsd, dayStopUsd, run, runPnl: cents(runPnl), next, last, trades: closed.length }
}

const dollars = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`
const signedUsd = (n: number) => `${n < 0 ? '−' : '+'}$${Math.abs(n).toFixed(2)}`

/** Its size in a few words: "$25 a trade" or "your size". */
export const sizeWords = (e: Pick<Earned, 'perTradeUsd'>) => (e.perTradeUsd == null ? 'your size' : `${dollars(e.perTradeUsd)} a trade`)

/** What earns the next size, in words, with where it stands; null at the top. */
export function nextWords(e: Earned): string | null {
  if (e.next == null) return null
  const to = e.next === 'yours' ? 'your size' : `${dollars(e.next)} a trade`
  const left = TRADES_PER_SIZE - e.run
  const so = e.run > 0 ? ` ${e.run} of ${TRADES_PER_SIZE} so far, ${signedUsd(e.runPnl)}.` : ''
  return `${left} more real ${left === 1 ? 'trade' : 'trades'} that close even or better together, fees in, and it’s ${to}.${so}`
}

/** Its size for the screens: the numbers, and what earns the next one in words. */
export type SizeView = {
  level: number
  perTradeUsd: number | null
  dayStopUsd: number | null
  run: number
  runPnl: number
  next: number | 'yours' | null
  trades: number
  words: { size: string; next: string | null; last: string | null }
}

export function sizeOut(e: Earned = earnedOf([])): SizeView {
  return { level: e.level, perTradeUsd: e.perTradeUsd, dayStopUsd: e.dayStopUsd, run: e.run, runPnl: e.runPnl, next: e.next, trades: e.trades, words: { size: sizeWords(e), next: nextWords(e), last: lastWords(e) } }
}

/** The last change, in words; null before the first. */
export function lastWords(e: Earned): string | null {
  if (!e.last) return null
  if (e.last.why === 'liquidated') return `Back to ${sizeWords(e)}: a trade was liquidated.`
  return e.last.dir === 'up' ? `Earned ${sizeWords(e)}: its last ${TRADES_PER_SIZE} real trades closed ${signedUsd(e.last.pnl)}, fees in.` : `Back to ${sizeWords(e)}: its last ${TRADES_PER_SIZE} real trades closed ${signedUsd(e.last.pnl)}.`
}

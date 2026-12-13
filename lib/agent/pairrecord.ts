/**
 * The pure rules of its practice by pair (lib/agent/pairs.ts reads and writes them): which pairs it looks at in
 * turn, when a pair is left for a week after a loss, and when a pair is earned for real money. No imports, so the
 * screens use them too.
 */

export type Pair = { id: string; symbol: string; maxLeverage: number }

/** A pair is busy enough to practise on when this much traded in the last 24 hours (USD). */
export const BUSY_USD = 1_000_000
export const BUSY_MAX = 8
/** Pairs looked at each minute, in turn. */
export const PER_LOOK = 3
/** Practice trades a day on pairs beyond yours, once it has your strategy. */
export const ELSEWHERE_PER_DAY = 2
/** A pair rests when a loss leaves its last trades there (at least 3 of the last 5) below $0, for a week. */
export const REST_FROM = 3
export const REST_LAST = 5
export const REST_DAYS = 7
/** A pair is earned for real money after this many practice trades there, at $0 or better after fees. */
export const EARN_TRADES = 5

/** `recent` is the result of its last trades there (up to 5), `recentTrades` how many. */
export type PairRecord = { symbol: string; trades: number; wins: number; pnl: number; recent: number; recentTrades: number; last: number; resting: boolean; until: number | null; earned: boolean }

/** The k items it looks at on this look, in turn through the list. Pure. */
export function inTurn<T>(list: T[], look: number, k: number): T[] {
  const n = list.length
  if (!n || k <= 0) return []
  if (k >= n) return [...list]
  const out: T[] = []
  for (let i = 0; i < k; i++) out.push(list[(((look * k + i) % n) + n) % n])
  return out
}

/** One pair's record from its closed practice trades there, newest first. Pure. */
export function pairRecord(symbol: string, closed: { pnl: number | null; closedAt: number }[], at: number): PairRecord {
  const pnl = closed.reduce((s, t) => s + (t.pnl ?? 0), 0)
  const recent = closed.slice(0, REST_LAST)
  const recentPnl = recent.reduce((s, t) => s + (t.pnl ?? 0), 0)
  const lost = recent.length >= REST_FROM && (recent[0].pnl ?? 0) < 0 && recentPnl < 0
  const until = lost ? recent[0].closedAt + REST_DAYS * 86_400 : null
  const resting = until != null && at < until
  return {
    symbol,
    trades: closed.length,
    wins: closed.filter(t => (t.pnl ?? 0) > 0).length,
    pnl: Math.round(pnl * 100) / 100,
    recent: Math.round(recentPnl * 100) / 100,
    recentTrades: recent.length,
    last: closed[0]?.closedAt ?? 0,
    resting,
    until: resting ? until : null,
    earned: !resting && closed.length >= EARN_TRADES && pnl >= 0,
  }
}

/** The pairs it practises on this look: yours first, then the busiest in turn, without the ones resting. Pure. */
export function practicePairs(own: Pair[], busy: Pair[], recs: PairRecord[], look: number, k = PER_LOOK): { pair: Pair; yours: boolean }[] {
  const mine = new Set(own.map(p => p.symbol))
  const resting = new Set(recs.filter(r => r.resting).map(r => r.symbol))
  const turn = inTurn(busy, look, k).filter(p => !mine.has(p.symbol) && !resting.has(p.symbol))
  return [...own.map(pair => ({ pair, yours: true })), ...turn.map(pair => ({ pair, yours: false }))]
}

/** Pairs beyond yours where its practice of your strategy holds up: where it may also trade for real once unlocked. Pure. */
export function earnedPairs(own: Pair[], busy: Pair[], recs: PairRecord[]): Pair[] {
  const mine = new Set(own.map(p => p.symbol))
  const earned = new Set(recs.filter(r => r.earned).map(r => r.symbol))
  return busy.filter(p => !mine.has(p.symbol) && earned.has(p.symbol))
}

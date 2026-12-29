import type { RealAtPrice, RealView } from './real'

/** The server's clock, and how soon your account is read again. */

/** How far the server's clock is ahead of this one (ms): a day ends at 00:00 UTC there, whatever it says here. */
let ahead = 0
/** A moment by this clock, as the server's has it. */
export const atServer = (ms: number) => ms + ahead
export const serverNow = () => atServer(Date.now())
/** Its answers say what time it is there, to the second. */
export function clockFrom(date: string | null) {
  const there = Date.parse(date ?? '')
  if (Math.abs(there - serverNow()) > 1_500) ahead = there - Date.now()
}

/** The exchange's list can leave out a position this long after it took the order (ms), as in lib/live/real.ts. */
export const LANDS = 45_000
/** An order at a price that has filled so recently that its trade may not be on your account yet. */
export const isLanding = (o: Pick<RealAtPrice, 'is' | 'endedAt'>, now = serverNow()) => (o.is === 'filled' || o.is === 'part') && o.endedAt != null && now - o.endedAt * 1000 < LANDS

/**
 * How soon your account is asked for again (ms): every 3 seconds while a trade is open, an order is being placed or waits at
 * a price, or one's trade is about to show (the server reads them from Pacifica's live stream), else every 10; at once when a
 * new day begins.
 */
export function asksEvery(r: Pick<RealView, 'state' | 'day' | 'positions' | 'atPrice' | 'placing'> | undefined, today: number, now = serverNow()): number {
  if (r?.state !== 'open') return 60_000
  if (r.day != null && r.day !== today) return 1_000
  return r.positions.length || r.placing?.length || r.atPrice.some(o => o.endedAt == null || isLanding(o, now)) ? 3_000 : 10_000
}

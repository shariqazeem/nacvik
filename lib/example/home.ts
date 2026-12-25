import { TF_MS, type Tf } from '../markets/types'

/** The market the home stands on: most of the example's own trades are there. */
export const HOME_MARKET = { id: 'pac-SOL', symbol: 'SOL' }
/** When the example's first trade went in (./data.json). */
export const FIRST_TRADE = Date.UTC(2026, 10, 3, 19, 30)
/** The most candles the server gives at once (lib/markets/served.ts). */
const MOST = 500

/**
 * What the home's chart shows: from a little before the example's first trade to now, so every one of its trades is there
 * when the ring winds itself. In 4-hour candles while they reach far enough back, and in days after that.
 */
export function homeLook(now = Date.now()): { tf: Tf; since: number } {
  const reach = now - (MOST - 12) * TF_MS['4h']
  const since = FIRST_TRADE - 0.14 * (now - FIRST_TRADE)
  return reach < FIRST_TRADE - 4 * TF_MS['1d'] ? { tf: '4h', since: Math.max(since, reach) } : { tf: '1d', since }
}

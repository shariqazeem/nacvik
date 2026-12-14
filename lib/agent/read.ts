import { candlesFor } from '@/lib/markets/universe'
import type { YourLevel } from './marks'
import { readCandles, type MarketRead } from './market-read'

export * from './market-read'

/** Reads a market now, at your zones' width when you draw zones (lib/agent/style.ts). Null when its candles can't be had. */
export async function readMarket(id: string, price: number, yours: YourLevel[] = [], zoneHalf: number | null = null): Promise<MarketRead | null> {
  try {
    const [m15, h1] = await Promise.all([candlesFor(id, '15m', 120), candlesFor(id, '1h', 160)])
    if (!m15.length || !h1.length) return null
    const read = readCandles(m15, h1, price, 15, yours, zoneHalf)
    // Candles that stop early (a gap, a lagging feed) would let an old moment decide now: the read keeps its trend
    // and levels for the screens, and has no moment to act on.
    return stale(m15, Date.now()) ? { ...read, bouncedSupport: false, rejectedResistance: false, heldPullbackUp: false, heldPullbackDown: false } : read
  } catch {
    return null
  }
}

/** The newest 15-minute candle is more than two frames old: the feed is behind. Candle times in ms (or seconds). */
export function stale(m15: { ts: number }[], nowMs: number, frameMs = 15 * 60_000): boolean {
  const last = m15[m15.length - 1]
  if (!last) return true
  const ts = last.ts < 1e12 ? last.ts * 1000 : last.ts
  return nowMs - ts > 2 * frameMs
}

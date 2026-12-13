import { candlesFor } from '@/lib/markets/universe'
import type { YourLevel } from './marks'
import { readCandles, type MarketRead } from './market-read'

export * from './market-read'

/** Reads a market now, at your zones' width when you draw zones (lib/agent/style.ts). Null when its candles can't be had. */
export async function readMarket(id: string, price: number, yours: YourLevel[] = [], zoneHalf: number | null = null): Promise<MarketRead | null> {
  try {
    const [m15, h1] = await Promise.all([candlesFor(id, '15m', 120), candlesFor(id, '1h', 160)])
    if (!m15.length || !h1.length) return null
    return readCandles(m15, h1, price, 15, yours, zoneHalf)
  } catch {
    return null
  }
}

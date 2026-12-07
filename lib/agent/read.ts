import { candlesFor } from '@/lib/markets/universe'
import { readCandles, type MarketRead } from './market-read'

export * from './market-read'

/** Reads a market now. Null when its candles can't be had. */
export async function readMarket(id: string, price: number): Promise<MarketRead | null> {
  try {
    const [m15, h1] = await Promise.all([candlesFor(id, '15m', 120), candlesFor(id, '1h', 160)])
    if (!m15.length || !h1.length) return null
    return readCandles(m15, h1, price)
  } catch {
    return null
  }
}

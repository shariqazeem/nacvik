import { jupCandles, jupPrices, jupToken, type JupToken } from './jupiter'
import { pacCandles, pacCandlesNow, pacCategory, pacMarkets, pacName, pacPrices, type PacMarket, type PacPrice } from './pacifica'
import type { Candle, Market, Tf } from './types'

/**
 * Every market in one shape: Pacifica's perps, and the Solana tokens of old practice trades (lib/markets/types.ts).
 * Market ids say which is which: `pac-SOL`, `sol-<mint>`.
 */

export const pacId = (symbol: string) => `pac-${symbol}`
export const solId = (mint: string) => `sol-${mint}`

/** The most leverage a practice trade could use on a Solana token, from how deep its liquidity is. */
function tokenMaxLeverage(liquidity: number | null | undefined): number {
  const l = liquidity ?? 0
  if (l >= 20_000_000) return 10
  if (l >= 5_000_000) return 5
  if (l >= 1_000_000) return 3
  if (l >= 25_000) return 2
  return 0
}

function perpMarket(m: PacMarket, p: PacPrice | undefined): Market {
  return {
    id: pacId(m.symbol),
    kind: 'perp',
    symbol: m.symbol,
    name: pacName(m.symbol),
    category: pacCategory(m.symbol),
    maxLeverage: m.maxLeverage,
    price: p?.mark ?? null,
    change24h: p && p.yesterday > 0 ? p.mark / p.yesterday - 1 : null,
    volume24h: p?.volume24h ?? null,
    funding: p?.funding ?? m.funding,
    minOrder: m.minOrder,
    tick: m.tick,
    lot: m.lot,
  }
}

function tokenMarket(t: JupToken): Market {
  return {
    id: solId(t.mint),
    kind: 'token',
    symbol: t.symbol,
    name: t.name,
    category: 'crypto',
    maxLeverage: tokenMaxLeverage(t.liquidity),
    price: t.price,
    change24h: t.change24h,
    volume24h: t.volume24h,
    liquidity: t.liquidity,
  }
}

/** Every Pacifica perp with its live price, busiest first. */
export async function listPerps(): Promise<Market[]> {
  const [list, prices] = await Promise.all([pacMarkets(), pacPrices(5_000).catch(() => new Map<string, PacPrice>())])
  return list.map(m => perpMarket(m, prices.get(m.symbol))).sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0))
}

/** One market by id, with its current price. */
export async function getMarket(id: string): Promise<Market | null> {
  if (id.startsWith('pac-')) {
    const symbol = id.slice(4)
    const [list, prices] = await Promise.all([pacMarkets(), pacPrices(3_000).catch(() => new Map<string, PacPrice>())])
      const m = list.find(x => x.symbol === symbol)
    return m ? perpMarket(m, prices.get(symbol)) : null
  }
  if (id.startsWith('sol-')) {
    const mint = id.slice(4)
    const t = await jupToken(mint).catch(() => null)
    if (!t) return null
    const p = (await jupPrices([mint], 3_000)).get(mint)
    return tokenMarket({ ...t, price: p?.price ?? t.price, change24h: p?.change24h ?? t.change24h, liquidity: p?.liquidity ?? t.liquidity })
  }
  return null
}

/** Live prices for many markets at once, at most a few seconds old. */
export async function pricesFor(ids: string[], maxAgeMs = 3_000): Promise<Map<string, { price: number; change24h: number | null; funding: number | null }>> {
  const out = new Map<string, { price: number; change24h: number | null; funding: number | null }>()
  const perps = ids.filter(i => i.startsWith('pac-'))
  const mints = ids.filter(i => i.startsWith('sol-')).map(i => i.slice(4))
  if (perps.length) {
    const prices = await pacPrices(maxAgeMs).catch(() => new Map<string, PacPrice>())
    for (const id of perps) {
      const p = prices.get(id.slice(4))
      if (p && p.mark > 0) out.set(id, { price: p.mark, change24h: p.yesterday > 0 ? p.mark / p.yesterday - 1 : null, funding: p.funding })
    }
  }
  if (mints.length) {
    const prices = await jupPrices(mints, maxAgeMs)
    for (const m of mints) {
      const p = prices.get(m)
      if (p) out.set(solId(m), { price: p.price, change24h: p.change24h, funding: null })
    }
  }
  return out
}

/** A market's candles as they stand, asking nobody; null when they have to be read first. */
export const candlesNow = (id: string, tf: Tf, limit = 200): Candle[] | null => (id.startsWith('pac-') ? pacCandlesNow(id.slice(4), tf, limit) : null)

/** A market's candles, oldest first. */
export async function candlesFor(id: string, tf: Tf, limit = 200): Promise<Candle[]> {
  if (id.startsWith('pac-')) return pacCandles(id.slice(4), tf, limit)
  if (id.startsWith('sol-')) return jupCandles(id.slice(4), tf, limit)
  return []
}

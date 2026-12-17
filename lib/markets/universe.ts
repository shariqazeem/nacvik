import { jupCandles, jupPrices, jupSearch, jupToken, jupTrending, type JupToken } from './jupiter'
import { pacCandles, pacCategory, pacMarkets, pacName, pacPrices, type PacMarket, type PacPrice } from './pacifica'
import type { Candle, Market, Tf } from './types'

/**
 * Everything you can trade, in one shape: Pacifica's perps (live-ready) and any Solana token
 * (practice, priced from Jupiter). Market ids say which is which: `pac-SOL`, `sol-<mint>`.
 */

export const pacId = (symbol: string) => `pac-${symbol}`
export const solId = (mint: string) => `sol-${mint}`

/** A token thinner than this can't be practised safely: one trade would move its price. */
export const MIN_LIQUIDITY = 25_000

/** The most leverage a practice trade may use on a Solana token, from how deep its liquidity is. */
export function tokenMaxLeverage(liquidity: number | null | undefined): number {
  const l = liquidity ?? 0
  if (l >= 20_000_000) return 10
  if (l >= 5_000_000) return 5
  if (l >= 1_000_000) return 3
  if (l >= MIN_LIQUIDITY) return 2
  return 0
}

// Pacifica serves an icon for every market it lists, stocks, gold, oil and currencies included: the same files its
// own app shows. A pair (SOL-USDC) wears its base's icon. If one ever fails to load, the market's letters hold its place.
export const pacIcon = (symbol: string) => `https://app.pacifica.fi/imgs/tokens/${encodeURIComponent(symbol.split('-')[0])}.svg`

function perpMarket(m: PacMarket, p: PacPrice | undefined): Market {
  return {
    id: pacId(m.symbol),
    kind: 'perp',
    symbol: m.symbol,
    name: pacName(m.symbol),
    icon: pacIcon(m.symbol),
    category: pacCategory(m.symbol),
    maxLeverage: m.maxLeverage,
    pacSymbol: m.symbol,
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
    icon: t.icon,
    category: 'crypto',
    maxLeverage: tokenMaxLeverage(t.liquidity),
    mint: t.mint,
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

/** What's trending on Solana right now, deep enough to practise. */
export async function trendingTokens(): Promise<Market[]> {
  const list = await jupTrending().catch(() => [])
  return list.filter(t => (t.liquidity ?? 0) >= MIN_LIQUIDITY).map(tokenMarket)
}

const looksLikeMint = (q: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q)

/** Perps whose symbol or name matches, then Solana tokens deep enough to practise. A pasted mint always shows. */
export async function searchMarkets(q: string): Promise<Market[]> {
  const query = q.trim()
  if (!query) return []
  const needle = query.toLowerCase()
  const [perps, tokens] = await Promise.all([listPerps().catch(() => []), jupSearch(query).catch(() => [])])
  const perpHits = perps.filter(m => m.symbol.toLowerCase().includes(needle) || m.name.toLowerCase().includes(needle))
  const tokenHits = tokens.filter(t => (t.liquidity ?? 0) >= MIN_LIQUIDITY || (looksLikeMint(query) && t.mint === query)).slice(0, 30).map(tokenMarket)
  return [...perpHits, ...tokenHits]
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

/** One market's price right now (a fresh read, for filling an order). */
export async function livePrice(id: string): Promise<number | null> {
  return (await pricesFor([id], 1_000)).get(id)?.price ?? null
}

/** A market's candles, oldest first; up to `maxAgeMs` old when the caller says older is fine (Pacifica's markets). */
export async function candlesFor(id: string, tf: Tf, limit = 200, maxAgeMs?: number): Promise<Candle[]> {
  if (id.startsWith('pac-')) return pacCandles(id.slice(4), tf, limit, maxAgeMs)
  if (id.startsWith('sol-')) return jupCandles(id.slice(4), tf, limit)
  return []
}

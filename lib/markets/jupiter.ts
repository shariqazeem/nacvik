import type { Candle, Tf } from './types'

/**
 * Any Solana token, through Jupiter: search by name, symbol or mint, live USD prices, and candles.
 * Reads are cached briefly so many screens share one request.
 */

const LITE = 'https://lite-api.jup.ag'
const DATA = 'https://datapi.jup.ag'

export type JupToken = {
  mint: string
  symbol: string
  name: string
  icon: string | null
  decimals: number
  price: number | null
  change24h: number | null
  liquidity: number | null
  mcap: number | null
  holders: number | null
  verified: boolean
  volume24h: number | null
}

type RawToken = {
  id: string
  symbol: string
  name: string
  icon?: string | null
  decimals: number
  usdPrice?: number | null
  liquidity?: number | null
  mcap?: number | null
  holderCount?: number | null
  isVerified?: boolean
  stats24h?: { priceChange?: number; buyVolume?: number; sellVolume?: number } | null
}

async function get<T>(url: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(10_000), cache: 'no-store', headers: { accept: 'application/json' } })
    // The free API allows bursts; on a 429 wait a moment and try again.
    if (r.status === 429 && attempt < 2) {
      await new Promise(res => setTimeout(res, 1200 * (attempt + 1)))
      continue
    }
    if (!r.ok) throw new Error(`Jupiter answered ${r.status}`)
    return (await r.json()) as T
  }
}

const toToken = (t: RawToken): JupToken => ({
  mint: t.id,
  symbol: t.symbol,
  name: t.name,
  icon: t.icon ?? null,
  decimals: t.decimals,
  price: t.usdPrice ?? null,
  change24h: t.stats24h?.priceChange != null ? t.stats24h.priceChange / 100 : null,
  liquidity: t.liquidity ?? null,
  mcap: t.mcap ?? null,
  holders: t.holderCount ?? null,
  verified: Boolean(t.isVerified),
  volume24h: t.stats24h ? (t.stats24h.buyVolume ?? 0) + (t.stats24h.sellVolume ?? 0) : null,
})

const searchCache = new Map<string, { at: number; list: JupToken[] }>()

/** Tokens matching a name, symbol or mint, the most liquid first (cached for a minute). */
export async function jupSearch(query: string): Promise<JupToken[]> {
  const q = query.trim()
  if (!q) return []
  const hit = searchCache.get(q.toLowerCase())
  if (hit && Date.now() - hit.at < 60_000) return hit.list
  const rows = await get<RawToken[]>(`${LITE}/tokens/v2/search?query=${encodeURIComponent(q)}`)
  const list = rows.map(toToken).sort((a, b) => (b.liquidity ?? 0) - (a.liquidity ?? 0))
  searchCache.set(q.toLowerCase(), { at: Date.now(), list })
  return list
}

let trendingCache: { at: number; list: JupToken[] } | null = null

/** What Solana is trading right now (cached for 5 minutes). */
export async function jupTrending(): Promise<JupToken[]> {
  if (trendingCache && Date.now() - trendingCache.at < 300_000) return trendingCache.list
  const rows = await get<RawToken[]>(`${LITE}/tokens/v2/toptrending/24h?limit=40`)
  const list = rows.map(toToken)
  trendingCache = { at: Date.now(), list }
  return list
}

const tokenCache = new Map<string, { at: number; token: JupToken | null }>()

/** One token by its mint (cached for 10 minutes; its price comes from `jupPrices`). */
export async function jupToken(mint: string): Promise<JupToken | null> {
  const hit = tokenCache.get(mint)
  if (hit && Date.now() - hit.at < 600_000) return hit.token
  const rows = await get<RawToken[]>(`${LITE}/tokens/v2/search?query=${encodeURIComponent(mint)}`)
  const token = rows.map(toToken).find(t => t.mint === mint) ?? null
  tokenCache.set(mint, { at: Date.now(), token })
  return token
}

type PriceRow = { usdPrice: number; priceChange24h?: number | null; liquidity?: number | null }
const priceCache = new Map<string, { at: number; price: number; change24h: number | null; liquidity: number | null }>()

/** Live USD prices for up to any number of mints, fetched 50 at a time, at most `maxAgeMs` old. */
export async function jupPrices(mints: string[], maxAgeMs = 3_000): Promise<Map<string, { price: number; change24h: number | null; liquidity: number | null }>> {
  const out = new Map<string, { price: number; change24h: number | null; liquidity: number | null }>()
  const need: string[] = []
  for (const m of new Set(mints)) {
    const hit = priceCache.get(m)
    if (hit && Date.now() - hit.at < maxAgeMs) out.set(m, hit)
    else need.push(m)
  }
  for (let i = 0; i < need.length; i += 50) {
    const batch = need.slice(i, i + 50)
    try {
      const rows = await get<Record<string, PriceRow | null>>(`${LITE}/price/v3?ids=${batch.join(',')}`)
      for (const m of batch) {
        const r = rows[m]
        if (!r || !(r.usdPrice > 0)) continue
        const v = { at: Date.now(), price: r.usdPrice, change24h: r.priceChange24h != null ? r.priceChange24h / 100 : null, liquidity: r.liquidity ?? null }
        priceCache.set(m, v)
        out.set(m, v)
      }
    } catch {
      // Keep the last price we had for these rather than none.
      for (const m of batch) {
        const old = priceCache.get(m)
        if (old) out.set(m, old)
      }
    }
  }
  return out
}

const TF_JUP: Record<Tf, string> = { '5m': '5_MINUTE', '15m': '15_MINUTE', '1h': '1_HOUR', '4h': '4_HOUR', '1d': '1_DAY' }
const candleCache = new Map<string, { at: number; candles: Candle[] }>()

/** The last `limit` candles of a token in USD, oldest first (cached for 20 seconds). */
export async function jupCandles(mint: string, tf: Tf, limit = 200): Promise<Candle[]> {
  const key = `${mint}:${tf}:${limit}`
  const hit = candleCache.get(key)
  // Short frames refresh faster; hourly and daily candles barely change within a minute.
  if (hit && Date.now() - hit.at < (tf === '5m' || tf === '15m' ? 20_000 : 60_000)) return hit.candles
  const body = await get<{ candles?: { time: number; open: number; high: number; low: number; close: number; volume: number }[] }>(
    `${DATA}/v2/charts/${mint}?interval=${TF_JUP[tf]}&to=${Date.now()}&candles=${limit}&type=price&quote=usd`,
  )
  const candles = (body.candles ?? [])
    .map(k => ({ ts: k.time * 1000, o: k.open, h: k.high, l: k.low, c: k.close, v: k.volume }))
    .filter(k => k.c > 0)
    .sort((a, b) => a.ts - b.ts)
  candleCache.set(key, { at: Date.now(), candles })
  return candles
}

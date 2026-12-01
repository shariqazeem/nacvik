import type { Candle } from '@/lib/markets/types'

/**
 * CoinGecko API (pro, server-side only: the key never reaches the browser). Hard Days come from its
 * hourly history back to 2018; live orders get a second price from it before they go out.
 */

const BASE = 'https://pro-api.coingecko.com/api/v3'

function key(): string {
  const k = process.env.COINGECKO_API_KEY
  if (!k) throw new Error('COINGECKO_API_KEY is not set')
  return k
}

async function get<T>(path: string, params: Record<string, string | number>): Promise<T> {
  const url = `${BASE}${path}?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(url, { headers: { 'x-cg-pro-api-key': key(), accept: 'application/json' }, cache: 'no-store' })
    if (r.status === 429) {
      await new Promise(res => setTimeout(res, 1500 * (attempt + 1)))
      continue
    }
    if (!r.ok) throw new Error(`CoinGecko ${path} answered ${r.status}`)
    return (await r.json()) as T
  }
  throw new Error(`CoinGecko ${path}: rate limited`)
}

/** Hourly candles for a coin between two unix seconds, fetched in 31-day pieces, oldest first. */
export async function hourly(coinId: string, from: number, to: number): Promise<Candle[]> {
  const out = new Map<number, Candle>()
  const span = 31 * 86_400
  for (let a = from; a < to; a += span) {
    const b = Math.min(to, a + span)
    const rows = await get<[number, number, number, number, number][]>(`/coins/${coinId}/ohlc/range`, { vs_currency: 'usd', from: a, to: b, interval: 'hourly' })
    for (const [ts, o, h, l, c] of rows) out.set(ts, { ts, o, h, l, c, v: 0 })
  }
  return [...out.values()].sort((x, y) => x.ts - y.ts)
}

/** Spot prices in USD for CoinGecko ids. */
export async function simplePrice(ids: string[]): Promise<Record<string, number>> {
  const r = await get<Record<string, { usd?: number }>>('/simple/price', { ids: ids.join(','), vs_currencies: 'usd' })
  return Object.fromEntries(Object.entries(r).flatMap(([id, v]) => (v.usd != null ? [[id, v.usd]] : [])))
}

export type Mover = { id: string; symbol: string; name: string; change: number; rank: number }

/** The biggest 24-hour movers among the top 1,000 coins, up or down, biggest first. */
export async function topMovers(): Promise<Mover[]> {
  type Row = { id: string; symbol: string; name: string; usd_24h_change: number; market_cap_rank: number }
  const r = await get<{ top_gainers?: Row[]; top_losers?: Row[] }>('/coins/top_gainers_losers', { vs_currency: 'usd', duration: '24h', top_coins: 1000 })
  return [...(r.top_gainers ?? []), ...(r.top_losers ?? [])]
    .filter(c => Number.isFinite(c.usd_24h_change))
    .map(c => ({ id: c.id, symbol: c.symbol, name: c.name, change: c.usd_24h_change / 100, rank: c.market_cap_rank }))
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
}

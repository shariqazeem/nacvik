import type { NextRequest } from 'next/server'
import { json } from '@/lib/api'
import { COINGECKO_ID, dailyCloses } from '@/lib/coingecko'
import { movesOf, type Moves } from '@/lib/markets/moves'

export const dynamic = 'force-dynamic'

type Out = ({ symbol: string; id: string; from: number; to: number } & Moves) | { symbol: string; none: true } | { symbol: string; error: true }

/** A year of daily closes changes once a day: each coin is read at most every 12 hours. */
const cache = new Map<string, { at: number; v: Out }>()
const KEEP_MS = 12 * 3_600_000

/**
 * How a market moves: a normal day, a rough day (1 in 20) and the worst day each way, from a year of
 * CoinGecko's daily closes. Markets CoinGecko has no coin for (stocks, metals, oil) answer `none`.
 */
export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get('symbol') ?? ''
  const id = COINGECKO_ID[symbol]
  if (!id) return json({ symbol, none: true } satisfies Out)
  const hit = cache.get(id)
  if (hit && Date.now() - hit.at < KEEP_MS) return json({ ...hit.v, symbol })
  try {
    const closes = await dailyCloses(id, 365)
    const m = movesOf(closes.map(p => p[1]))
    const v: Out = m ? { symbol, id, from: closes[0][0], to: closes[closes.length - 1][0], ...m } : { symbol, none: true }
    cache.set(id, { at: Date.now(), v })
    return json(v)
  } catch {
    // CoinGecko didn't answer: an older read is still true enough for a year of history.
    if (hit) return json({ ...hit.v, symbol })
    return json({ symbol, error: true } satisfies Out)
  }
}

import type { NextRequest } from 'next/server'
import { json } from '@/lib/api'
import { COINGECKO_ID, dailyCloses } from '@/lib/coingecko'
import { movesOf, type Moves } from '@/lib/markets/moves'

export const dynamic = 'force-dynamic'

type Out = ({ symbol: string; id: string; from: number; to: number } & Moves) | { symbol: string; none: true } | { symbol: string; error: true }

/**
 * How a market moves: a normal day, a rough day (1 in 20) and the worst day each way, from a year of
 * CoinGecko's daily closes. Markets CoinGecko has no coin for (stocks, metals, oil) answer `none`.
 */
export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get('symbol') ?? ''
  const id = COINGECKO_ID[symbol]
  if (!id) return json({ symbol, none: true } satisfies Out)
  const closes = await dailyCloses(id)
  if (!closes) return json({ symbol, error: true } satisfies Out)
  const m = movesOf(closes.map(p => p[1]))
  return json((m ? { symbol, id, from: closes[0][0], to: closes[closes.length - 1][0], ...m } : { symbol, none: true }) satisfies Out)
}

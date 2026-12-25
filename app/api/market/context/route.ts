import type { NextRequest } from 'next/server'
import { json } from '@/lib/api'
import { marketContext, spotPrice } from '@/lib/coingecko'

export const dynamic = 'force-dynamic'

/**
 * A market's place in the wider market, from CoinGecko: rank, size, volume across exchanges, the week, and its price for
 * one unit of the market (a thousand coins on a "k" one). By its name as the exchange writes it: kBONK, not KBONK.
 */
export async function GET(req: NextRequest) {
  const symbol = req.nextUrl.searchParams.get('symbol') ?? ''
  const ctx = await marketContext(symbol)
  return json({ context: ctx && { ...ctx, price: await spotPrice(symbol, true) } })
}

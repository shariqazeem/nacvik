import type { NextRequest } from 'next/server'
import { json } from '@/lib/api'
import { marketContext, simplePrice } from '@/lib/coingecko'

export const dynamic = 'force-dynamic'

/** A market's place in the wider market, from CoinGecko: rank, size, volume across exchanges, the week, and its own price. */
export async function GET(req: NextRequest) {
  const symbol = (req.nextUrl.searchParams.get('symbol') ?? '').toUpperCase().slice(0, 16)
  const ctx = symbol ? await marketContext(symbol) : null
  if (!ctx) return json({ context: null })
  const price = await simplePrice([ctx.id])
    .then(p => p[ctx.id] ?? null)
    .catch(() => null)
  return json({ context: { ...ctx, price } })
}

import type { NextRequest } from 'next/server'
import { json } from '@/lib/api'
import { pricesFor } from '@/lib/markets/universe'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const ids = (req.nextUrl.searchParams.get('ids') ?? '').split(',').filter(Boolean).slice(0, 100)
  const prices = await pricesFor(ids, 2_000)
  return json({ prices: Object.fromEntries(prices) })
}

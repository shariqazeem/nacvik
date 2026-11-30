import type { NextRequest } from 'next/server'
import { fail, json } from '@/lib/api'
import { getMarket } from '@/lib/markets/universe'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id') ?? ''
  const market = await getMarket(id).catch(() => null)
  if (!market) return fail('No such market.', 404)
  return json({ market })
}

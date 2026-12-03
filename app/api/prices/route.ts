import type { NextRequest } from 'next/server'
import { json } from '@/lib/api'
import { pricesServed } from '@/lib/markets/served'

export const dynamic = 'force-dynamic'

/**
 * Live prices for `ids` (comma-separated market ids, up to 100): what's known, an empty map when nothing is,
 * always a 200. Through the last good answer like the other market routes: when Pacifica is slow the last
 * prices are served (`stale`, with `asOf` in Unix seconds).
 */
export async function GET(req: NextRequest) {
  const ids = (req.nextUrl.searchParams.get('ids') ?? '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 100)
  const r = await pricesServed(ids)
  return json({ prices: r.value, stale: r.stale, asOf: Math.floor(r.at / 1000) })
}

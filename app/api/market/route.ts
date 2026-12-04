import type { NextRequest } from 'next/server'
import { fail, json } from '@/lib/api'
import { MARKET_ID, marketServed } from '@/lib/markets/served'

export const dynamic = 'force-dynamic'

/**
 * One market with its price. 404 only for a market that doesn't exist; when Pacifica is slow the last good
 * answer is served (`stale`, with `asOf` in Unix seconds); with none yet, a failed load gets one more quick
 * try, and only then a 503, never a 404.
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id') ?? ''
  if (!MARKET_ID.test(id)) return fail('No such market.', 404)
  try {
    const r = await marketServed(id)
    if (!r.value) return fail('No such market.', 404)
    return json({ market: r.value, stale: r.stale, asOf: Math.floor(r.at / 1000) })
  } catch {
    return fail('Market data is slow to answer right now. Try again in a moment.', 503)
  }
}

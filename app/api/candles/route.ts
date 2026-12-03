import type { NextRequest } from 'next/server'
import { fail, json } from '@/lib/api'
import { candlesServed, MARKET_ID } from '@/lib/markets/served'
import { TFS, type Tf } from '@/lib/markets/types'

export const dynamic = 'force-dynamic'

/**
 * A market's candles. When Pacifica is slow the last good candles are served (`stale`, with `asOf` in Unix
 * seconds) while fresh ones load; with none yet, a failed load gets one more quick try, and only then a 503.
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id') ?? ''
  const tf = (req.nextUrl.searchParams.get('tf') ?? '1h') as Tf
  if (!TFS.includes(tf)) return fail('Unknown timeframe.')
  // Not a market id: no candles, as before (nothing is asked or kept).
  if (!MARKET_ID.test(id)) return json({ candles: [], stale: false, asOf: Math.floor(Date.now() / 1000) })
  const limit = req.nextUrl.searchParams.get('all') === '1' ? 500 : 200
  try {
    const r = await candlesServed(id, tf, limit)
    return json({ candles: r.value, stale: r.stale, asOf: Math.floor(r.at / 1000) })
  } catch {
    return fail('No candles right now. Try again in a moment.', 503)
  }
}

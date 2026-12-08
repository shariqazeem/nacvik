import type { NextRequest } from 'next/server'
import { fail, json } from '@/lib/api'
import { candlesServed, MARKET_ID } from '@/lib/markets/served'
import { FRAME_MS, TFS, type Frame, type Tf } from '@/lib/markets/types'
import { pacCandlesBetween } from '@/lib/markets/pacifica'

export const dynamic = 'force-dynamic'

/**
 * A market's candles. When Pacifica is slow the last good candles are served (`stale`, with `asOf` in Unix
 * seconds) while fresh ones load; with none yet, a failed load gets one more quick try, and only then a 503.
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id') ?? ''
  const tf = (req.nextUrl.searchParams.get('tf') ?? '1h') as Frame
  // One-minute candles only between two moments: a replay of a short trade.
  if (!TFS.includes(tf as Tf) && !(tf === '1m' && req.nextUrl.searchParams.has('from'))) return fail('Unknown timeframe.')
  // Not a market id: no candles, as before (nothing is asked or kept).
  if (!MARKET_ID.test(id)) return json({ candles: [], stale: false, asOf: Math.floor(Date.now() / 1000) })
  // A replay asks for the candles between two moments (ms): an old trade, with some chart before and after it.
  const from = Number(req.nextUrl.searchParams.get('from'))
  const to = Number(req.nextUrl.searchParams.get('to'))
  if (req.nextUrl.searchParams.has('from')) {
    const now = Date.now()
    if (!id.startsWith('pac-') || !Number.isFinite(from) || !Number.isFinite(to) || to <= from || from < now - 180 * 86_400_000 || (to - from) / FRAME_MS[tf] > 600)
      return fail('Ask for at most 600 candles from the last six months.')
    try {
      const candles = await pacCandlesBetween(id.slice(4), tf, from, Math.min(to, now))
      return json({ candles, stale: false, asOf: Math.floor(now / 1000) })
    } catch {
      return fail('No candles right now. Try again in a moment.', 503)
    }
  }
  const limit = req.nextUrl.searchParams.get('all') === '1' ? 500 : 200
  try {
    const r = await candlesServed(id, tf as Tf, limit)
    return json({ candles: r.value, stale: r.stale, asOf: Math.floor(r.at / 1000) })
  } catch {
    return fail('No candles right now. Try again in a moment.', 503)
  }
}

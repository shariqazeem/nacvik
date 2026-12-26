import type { NextRequest } from 'next/server'
import { clientIp, fail, json, perHour } from '@/lib/api'
import { costOf, mayCall } from '@/lib/markets/pacbudget'
import { candlesKept, candlesServed, listed, MARKET_ID } from '@/lib/markets/served'
import { TF_MS, TFS, type Tf } from '@/lib/markets/types'
import { replayCandles, replayKept } from '@/lib/markets/pacifica'

export const dynamic = 'force-dynamic'

/**
 * Candles nobody has here yet come out of a small window everyone shares, orders too. So past so many an hour one address
 * gets them only while there's plenty of it left: a whole room can be behind one. Those that are kept already are free.
 */
const share = perHour(150)
const mayRead = (req: NextRequest) => share(clientIp(req)) || mayCall('background', costOf('/kline/'))
const ENOUGH = 'That’s a lot of charts for one hour. Look again in a few minutes.'

/**
 * A market's candles. When Pacifica is slow the last good candles are served (`stale`, with `asOf` in Unix
 * seconds) while fresh ones load; with none yet, a failed load gets one more quick try, and only then a 503.
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id') ?? ''
  const tf = (req.nextUrl.searchParams.get('tf') ?? '1h') as Tf
  if (!TFS.includes(tf)) return fail('Unknown timeframe.')
  // Not a market, or none the exchange has: no candles, and nothing is asked or kept.
  if (!MARKET_ID.test(id) || (id.startsWith('pac-') && !(await listed(id.slice(4))))) return json({ candles: [], stale: false, asOf: Math.floor(Date.now() / 1000) })
  // A replay asks for the candles between two moments (ms): an old trade, with some chart before and after it.
  const from = Number(req.nextUrl.searchParams.get('from'))
  const to = Number(req.nextUrl.searchParams.get('to'))
  if (req.nextUrl.searchParams.has('from')) {
    const now = Date.now()
    if (!id.startsWith('pac-') || !Number.isFinite(from) || !Number.isFinite(to) || to <= from || from < now - 180 * 86_400_000 || (to - from) / TF_MS[tf] > 600)
      return fail('Ask for at most 600 candles from the last six months.')
    const [symbol, end] = [id.slice(4), Math.min(to, now)]
    if (!replayKept(symbol, tf, from, end) && !mayRead(req)) return fail(ENOUGH, 429)
    try {
      const candles = await replayCandles(symbol, tf, from, end)
      return json({ candles, stale: false, asOf: Math.floor(now / 1000) })
    } catch {
      return fail('No candles right now. Try again in a moment.', 503)
    }
  }
  const limit = req.nextUrl.searchParams.get('all') === '1' ? 500 : 200
  if (!candlesKept(id, tf, limit) && !mayRead(req)) return fail(ENOUGH, 429)
  try {
    const r = await candlesServed(id, tf, limit)
    return json({ candles: r.value, stale: r.stale, asOf: Math.floor(r.at / 1000) })
  } catch {
    return fail('No candles right now. Try again in a moment.', 503)
  }
}

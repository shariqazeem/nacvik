import { NextResponse, type NextRequest } from 'next/server'
import { clientIp, fail, json, perHour } from '@/lib/api'
import { stretch } from '@/lib/markets/days'
import { daysHere, lastDays } from '@/lib/markets/history'
import { costOf, mayCall } from '@/lib/markets/pacbudget'
import { listed, MARKET_ID } from '@/lib/markets/served'

export const dynamic = 'force-dynamic'

/** As with candles (app/api/candles): what nobody has here yet comes out of a window everyone shares. */
const share = perHour(60)

/**
 * A market's last thirty whole days, hour by hour (lib/markets/days.ts), for the chart to draw into the trade you're setting
 * up. They're over, so they're the same for everyone until midnight in UTC, and a browser keeps them for an hour.
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id') ?? ''
  const symbol = id.slice(4)
  if (!MARKET_ID.test(id) || !id.startsWith('pac-') || !(await listed(symbol))) return json({ days: [] })
  try {
    const now = Date.now()
    let days = daysHere(symbol, now)
    if (!days) {
      if (!share(clientIp(req)) && !mayCall('background', costOf('/kline/'))) return fail('That’s a lot of markets for one hour. Look again in a few minutes.', 429)
      days = await lastDays(symbol, { now, kind: 'view' })
    }
    const left = Math.ceil((stretch(now)[1] + 86_400_000 - now) / 1000)
    return NextResponse.json({ days }, { headers: { 'cache-control': `public, max-age=${Math.min(3_600, left)}` } })
  } catch {
    return fail('No days right now. Try again in a moment.', 503)
  }
}

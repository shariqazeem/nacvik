import type { NextRequest } from 'next/server'
import { clientIp, fail, json, perHour, signedIn } from '@/lib/api'
import { tradedNow } from '@/lib/agent/past'
import { ownOn } from '@/lib/agent/read'
import { costOf, mayCall, withPriority } from '@/lib/markets/pacbudget'
import { getMarket } from '@/lib/markets/universe'

export const dynamic = 'force-dynamic'

/** A market nobody has looked at in this quarter of an hour costs a page of the exchange's window: past so many an hour, only while there's plenty of it left. */
const share = perHour(150)

/** How the conditions you gave your agent stand on a market now: ?m=<market>. Null without any, or when its candles can't be had. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Connect your Solana wallet first.', 401)
  const own = tradedNow(wallet)?.own
  const m = req.nextUrl.searchParams.get('m') ?? ''
  if (!own || !(await getMarket(m).catch(() => null))) return json({ own: null })
  if (!share(clientIp(req)) && !mayCall('background', costOf('/kline/'))) return json({ own: null })
  // It's a line beside your order, so its candles wait for room: orders and charts come first.
  return json({ own: await withPriority('background', () => ownOn(m, own)).catch(() => null) })
}

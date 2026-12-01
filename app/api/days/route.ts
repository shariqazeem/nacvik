import type { NextRequest } from 'next/server'
import { json, signedIn } from '@/lib/api'
import { catalog, daysHome } from '@/lib/days/days'
import { answer } from '@/lib/days/route'

export const dynamic = 'force-dynamic'

/** Your Hard Days: the one in progress, today's, and how many you've played. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return json({ record: [], playing: null, daily: { ready: catalog().length > 0, run: null, done: false, pnl: null, kept: null }, played: 0, total: catalog().length })
  return answer(() => daysHome(wallet))
}

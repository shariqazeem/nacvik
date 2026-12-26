import { NextResponse, type NextRequest } from 'next/server'
import { clientIp, fail, perHour } from '@/lib/api'
import { chartBy, type ChartKey } from '@/lib/agent/chartsetup'
import { setupNow, setupsNow } from '@/lib/agent/readymade'

export const dynamic = 'force-dynamic'

/** A try is ours alone: past prices, most of them kept already, run on this server. */
const tries = perHour(60)

/**
 * The setups your agent comes with, and what each would have done on the last 30 days, after fees (lib/agent/readymade.ts).
 * The same for everyone, so a browser keeps it for a minute. `run` is null while one is being tried.
 * `?one=ema9x21-1h-SOL`: one from an indicator on a chart (lib/agent/chartsetup.ts) instead, tried now when nobody has
 * lately. `reading`: it waits for prices from further back, so ask again.
 */
export async function GET(req: NextRequest) {
  try {
    const one = req.nextUrl.searchParams.get('one')
    if (one != null) {
      const setup = chartBy(one) && (await setupNow(one as ChartKey, () => tries(clientIp(req))))
      if (!setup) return fail('There’s no setup by that name.', 404)
      if (setup === 'later') return fail('That’s a lot of setups for one hour. Try again in a while.', 429)
      return NextResponse.json({ setup }, { headers: { 'cache-control': setup.run ? 'public, max-age=60' : 'no-store' } })
    }
    const setups = setupsNow()
    return NextResponse.json({ setups }, { headers: { 'cache-control': setups.every(s => s.run) ? 'public, max-age=60' : 'no-store' } })
  } catch (e) {
    console.error('setups', e instanceof Error ? e.message : e)
    return fail('The setups didn’t load. Try again.', 500)
  }
}

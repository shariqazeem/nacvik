import { fail, json } from '@/lib/api'
import { marketsServed } from '@/lib/markets/served'

export const dynamic = 'force-dynamic'

/**
 * Every perp with its live price, busiest first. When Pacifica is slow the last good answer is served (`stale`, with
 * `asOf` in Unix seconds) while a fresh one loads; with none yet, a failed load gets one more quick try, and only then
 * a 503.
 */
export async function GET() {
  try {
    const r = await marketsServed()
    return json({ ...r.value, stale: r.stale, asOf: Math.floor(r.at / 1000) })
  } catch {
    return fail('Markets are slow to load right now. Try again in a moment.', 503)
  }
}

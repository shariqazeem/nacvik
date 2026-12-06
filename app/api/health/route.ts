import { json } from '@/lib/api'
import { db } from '@/lib/db'
import { budgetNow } from '@/lib/markets/pacbudget'
import { streamPrices, streamStatus } from '@/lib/markets/pacstream'

export const dynamic = 'force-dynamic'

/** Up, how many practice positions are open, Pacifica's live stream, and the rate-limit window as Pacifica last reported it. */
export async function GET() {
  const open = (db().prepare("SELECT COUNT(*) AS n FROM positions WHERE status = 'open'").get() as { n: number }).n
  streamPrices()
  const b = budgetNow()
  return json({ ok: true, open, stream: streamStatus(), pacifica: { creditsLeft: b.left, refreshInMs: b.refreshInMs } })
}

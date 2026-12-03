import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { relearn } from '@/lib/agent/trader'
import { wouldYou, type WouldInput } from '@/lib/agent/would'

export const dynamic = 'force-dynamic'

/** "Would you have taken it?" on one of your agent's trades: { positionId } (practice) or { orderId } (real), and { would }. */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const raw = (await req.json().catch(() => null)) as unknown
  const b: WouldInput = raw && typeof raw === 'object' ? (raw as WouldInput) : {}
  try {
    wouldYou(wallet, b)
    // Two new answers and Claude rewrites your strategy in the background (lib/agent/mind.ts).
    relearn(wallet)
    return json({ ok: true })
  } catch (e) {
    // wouldYou's own errors are plain sentences; anything else stays in the log.
    if (e instanceof Error && e.constructor === Error) return fail(e.message)
    console.error('would', e instanceof Error ? e.message : e)
    return fail('That answer didn’t save. Try again.', 500)
  }
}

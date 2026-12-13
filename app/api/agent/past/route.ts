import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { pastStateOf, testPastSoon } from '@/lib/agent/past'

export const dynamic = 'force-dynamic'

/**
 * Its rules on past prices: GET gives the last test of the rules it trades now (its result, its curve and its
 * newest trades), or that it's testing, couldn't, or has no strategy yet. A test that's due starts here too, so
 * the screen doesn't wait for the engine's next look.
 */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  try {
    testPastSoon(wallet)
    const p = pastStateOf(wallet)
    if (p.state !== 'ok') return json(p)
    return json({ ...p, run: { ...p.run, list: p.run.list.slice(0, 12) } })
  } catch (e) {
    console.error('past', e instanceof Error ? e.message : e)
    return fail('Its test on past prices didn’t load. Try again.', 500)
  }
}

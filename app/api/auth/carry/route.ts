import type { NextRequest } from 'next/server'
import { fail, json, perHour } from '@/lib/api'
import { isGuest, newCarryToken, sessionWallet } from '@/lib/session'

export const dynamic = 'force-dynamic'

const allowed = perHour(30)

/**
 * A one-time pass (10 minutes) that carries this guest's practice to another browser, such as Phantom's or
 * Solflare's on a phone: the new browser sends it to POST /api/auth/guest as `{ carry }`. Guests only; a
 * wallet signs in on its own. The pass is never logged.
 */
export async function POST(req: NextRequest) {
  const cur = sessionWallet(req)
  if (!cur) return fail('Start practising first.', 401)
  if (!isGuest(cur)) return fail('You’re signed in with your wallet: connect it in the other browser too.', 403)
  if (!allowed(cur)) return fail('That’s a lot of links for one hour. Try again in a while.', 429)
  return json({ token: newCarryToken(cur) })
}

import type { NextRequest } from 'next/server'
import { clientIp, fail, json, perHour } from '@/lib/api'
import { adoptGuest } from '@/lib/practice/guest'
import { ensureUser } from '@/lib/practice/book'
import { COOKIE, cookieOptions, isGuest, newGuestToken, sessionTokenFor, sessionWallet, spendCarryToken } from '@/lib/session'

export const dynamic = 'force-dynamic'

// A few guest sessions per address an hour is plenty for real people and stops a script filling the DB.
const allowed = perHour(20)

/**
 * Start practising with no wallet: $1,000 practice USDC and an agent that learns, right away. With
 * `{ carry }` (a pass from POST /api/auth/carry in another browser), this browser takes over that guest's
 * practice instead, and the pass is spent; signed in with a wallet here, the practice moves into the wallet
 * when the wallet has no record of its own. A bad or used pass is a 400, and the screen starts a fresh guest.
 */
export async function POST(req: NextRequest) {
  const cur = sessionWallet(req)
  const b = (await req.json().catch(() => ({}))) as { carry?: unknown }
  if (typeof b.carry === 'string' && b.carry) {
    const carried = spendCarryToken(b.carry.trim().slice(0, 200))
    if (!carried) return fail('That practice link has expired or was already used.', 400)
    if (cur && !isGuest(cur)) return json({ wallet: cur, guest: false, carried: adoptGuest(carried, cur) })
    ensureUser(carried)
    const res = json({ wallet: carried, guest: true, carried: true })
    res.cookies.set(COOKIE, sessionTokenFor(carried), cookieOptions)
    return res
  }
  if (cur) return json({ wallet: cur, guest: isGuest(cur) })
  if (!allowed(clientIp(req))) return fail('Too many new practice accounts from here. Try again in a while, or connect a wallet.', 429)
  const { id, token } = newGuestToken()
  ensureUser(id)
  const res = json({ wallet: id, guest: true })
  res.cookies.set(COOKIE, token, cookieOptions)
  return res
}

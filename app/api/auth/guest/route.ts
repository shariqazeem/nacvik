import type { NextRequest } from 'next/server'
import { clientIp, fail, json, perHour } from '@/lib/api'
import { ensureUser } from '@/lib/practice/book'
import { COOKIE, cookieOptions, isGuest, newGuestToken, sessionWallet } from '@/lib/session'

export const dynamic = 'force-dynamic'

// A few guest sessions per address an hour is plenty for real people and stops a script filling the DB.
const allowed = perHour(20)

/** Start practising with no wallet: $1,000 practice USDC and an agent that learns, right away. */
export async function POST(req: NextRequest) {
  const cur = sessionWallet(req)
  if (cur) return json({ wallet: cur, guest: isGuest(cur) })
  if (!allowed(clientIp(req))) return fail('Too many new practice accounts from here. Try again in a while, or connect a wallet.', 429)
  const { id, token } = newGuestToken()
  ensureUser(id)
  const res = json({ wallet: id, guest: true })
  res.cookies.set(COOKIE, token, cookieOptions)
  return res
}

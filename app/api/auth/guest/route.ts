import type { NextRequest } from 'next/server'
import { fail, json } from '@/lib/api'
import { ensureUser } from '@/lib/practice/book'
import { COOKIE, cookieOptions, isGuest, newGuestToken, sessionWallet } from '@/lib/session'

export const dynamic = 'force-dynamic'

// A few guest sessions per address an hour is plenty for real people and stops a script filling the DB.
const recent = new Map<string, number[]>()
function allowed(ip: string): boolean {
  const t = Date.now()
  const hits = (recent.get(ip) ?? []).filter(x => t - x < 3_600_000)
  if (hits.length >= 20) return false
  hits.push(t)
  recent.set(ip, hits)
  if (recent.size > 5_000) recent.clear()
  return true
}

/** Start practising with no wallet: $1,000 practice USDC and an agent that learns, right away. */
export async function POST(req: NextRequest) {
  const cur = sessionWallet(req)
  if (cur) return json({ wallet: cur, guest: isGuest(cur) })
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || req.headers.get('x-real-ip') || 'local'
  if (!allowed(ip)) return fail('Too many new practice accounts from here. Try again in a while, or connect a wallet.', 429)
  const { id, token } = newGuestToken()
  ensureUser(id)
  const res = json({ wallet: id, guest: true })
  res.cookies.set(COOKIE, token, cookieOptions)
  return res
}

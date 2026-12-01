import type { NextRequest } from 'next/server'
import { fail, json } from '@/lib/api'
import { ensureUser } from '@/lib/practice/book'
import { relearn } from '@/lib/agent/trader'
import { adoptGuest } from '@/lib/practice/guest'
import { COOKIE, cookieOptions, isWallet, sessionWallet, verifyChallenge } from '@/lib/session'

export const dynamic = 'force-dynamic'

/** Checks the signed message and starts a session. First sign-in makes your practice accounts, or keeps a guest's. */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { wallet?: string; nonce?: string; signature?: string }
  if (!body.wallet || !isWallet(body.wallet) || !body.nonce || !body.signature) return fail('Missing the wallet, nonce or signature.')
  try {
    const token = verifyChallenge(body.wallet, body.nonce, body.signature)
    ensureUser(body.wallet)
    // Practised as a guest first? Those trades and that agent come along.
    const adopted = adoptGuest(sessionWallet(req), body.wallet)
    relearn(body.wallet)
    const res = json({ wallet: body.wallet, adopted })
    res.cookies.set(COOKIE, token, cookieOptions)
    return res
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Couldn’t sign in.', 401)
  }
}

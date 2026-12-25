import type { NextRequest } from 'next/server'
import { clientIp, fail, json, mayReadNow } from '@/lib/api'
import { ensureUser } from '@/lib/practice/book'
import { relearn } from '@/lib/agent/trader'
import { importHistory } from '@/lib/live/learnreal'
import { COOKIE, cookieOptions, isWallet, verifyChallenge } from '@/lib/session'

export const dynamic = 'force-dynamic'

/**
 * Checks the signed message and starts a session. Then your agent starts reading: your Pacifica history by
 * this address (every trade you've made there, on Nacvik or not), so it can learn how you trade from day one.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { wallet?: string; nonce?: string; signature?: string }
  if (!body.wallet || !isWallet(body.wallet) || !body.nonce || !body.signature) return fail('Missing the wallet, nonce or signature.')
  try {
    const token = verifyChallenge(body.wallet, body.nonce, body.signature)
    // Your agent's row (what it learned, its mode, its calls).
    ensureUser(body.wallet)
    relearn(body.wallet)
    // Runs on after this answers; the agent page shows it reading.
    if (mayReadNow(clientIp(req))) void importHistory(body.wallet)
    const res = json({ wallet: body.wallet })
    res.cookies.set(COOKIE, token, cookieOptions)
    return res
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Couldn’t sign in.', 401)
  }
}

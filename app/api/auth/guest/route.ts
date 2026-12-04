import type { NextRequest } from 'next/server'
import { fail, json } from '@/lib/api'
import { isGuest, sessionWallet } from '@/lib/session'

export const dynamic = 'force-dynamic'

/**
 * Practice sessions without a wallet are gone: Nacvik trades real money, and your agent learns from your
 * real trades. An old practice session still reads as itself (it trades nothing); a new one isn't made.
 */
export async function POST(req: NextRequest) {
  const cur = sessionWallet(req)
  if (cur) return json({ wallet: cur, guest: isGuest(cur) })
  return fail('Connect your Solana wallet to start. Your agent learns from your trades on Pacifica.', 410)
}

import type { NextRequest } from 'next/server'
import { fail, json } from '@/lib/api'
import { isWallet, newChallenge, signInHost } from '@/lib/session'

export const dynamic = 'force-dynamic'

/** A one-time message for a wallet to sign in with. */
export async function GET(req: NextRequest) {
  const wallet = req.nextUrl.searchParams.get('wallet') ?? ''
  if (!isWallet(wallet)) return fail('That isn’t a Solana wallet address.')
  return json(newChallenge(wallet, signInHost(req.headers.get('host'))))
}

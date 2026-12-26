import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { watchingNow } from '@/lib/agent/watching'
import { isGuest } from '@/lib/session'

export const dynamic = 'force-dynamic'

/** What your agent waits for right now: { near, held } (lib/agent/watching.ts). Both null before it has a strategy. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Connect your Solana wallet first.', 401)
  return json(isGuest(wallet) ? { near: null, held: null } : await watchingNow(wallet).catch(() => ({ near: null, held: null })))
}

import type { NextRequest } from 'next/server'
import { fail, signedIn } from '@/lib/api'

export const dynamic = 'force-dynamic'

/**
 * There is nothing to switch on here any more: your agent practises on its own as soon as it has a strategy
 * from your trades. Real money is unlocked in /api/real (mode: off, ask or auto) once it says it's ready.
 */
export async function POST(req: NextRequest) {
  if (!signedIn(req)) return fail('Connect your Solana wallet first.', 401)
  return fail('Your agent practises on its own once it has a strategy. For real money, unlock it on the Agent page when it says it’s ready.', 410)
}

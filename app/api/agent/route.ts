import type { NextRequest } from 'next/server'
import { fail, signedIn } from '@/lib/api'

export const dynamic = 'force-dynamic'

/**
 * There is nothing to switch on here any more: your agent makes its calls on its own as soon as it has a
 * strategy from your trades. Real money is switched in /api/real (mode: off, ask or auto).
 */
export async function POST(req: NextRequest) {
  if (!signedIn(req)) return fail('Connect your Solana wallet first.', 401)
  return fail('Your agent makes its calls on its own once it has a strategy. For real money, choose who trades on the handover page.', 410)
}

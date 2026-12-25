import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { isGuest } from '@/lib/session'
import { climbFor } from '@/lib/agent/gates'
import { pathsOf } from '@/lib/agent/paths'

export const dynamic = 'force-dynamic'

/**
 * What your agent is made of, for its ring and its climb: your closed trades, its practice and its own real trades as they
 * went, by trade id (lib/agent/path.ts), and its odds against luck after each practice trade that counts (lib/agent/gates.ts).
 */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Connect your Solana wallet first.', 401)
  return json(isGuest(wallet) ? { you: {}, agent: {}, real: {}, climb: null } : { ...pathsOf(wallet), climb: climbFor(wallet) })
}

import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { proposalsFor } from '@/lib/agent/inbox'

export const dynamic = 'force-dynamic'

/** What your agent asks right now, practice and real, newest first. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  try {
    return json({ proposals: proposalsFor(wallet) })
  } catch (e) {
    console.error('proposals', e instanceof Error ? e.message : e)
    return fail('Your agent’s proposals didn’t load. Try again.', 500)
  }
}

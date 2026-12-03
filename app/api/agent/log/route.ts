import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { lookFor, stepsOf } from '@/lib/agent/steps'

export const dynamic = 'force-dynamic'

/** Everything your agent did and why, practice and real, newest first; and when it looks next. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const q = req.nextUrl.searchParams
  const since = Number(q.get('since'))
  const limit = Number(q.get('limit'))
  const account = q.get('account')
  try {
    const steps = stepsOf(wallet, {
      since: Number.isFinite(since) && since > 0 ? since : null,
      limit: Number.isFinite(limit) && limit > 0 ? limit : 100,
      account: account === 'practice' || account === 'real' ? account : undefined,
    })
    return json({ steps, ...lookFor(wallet) })
  } catch (e) {
    console.error('agent log', e instanceof Error ? e.message : e)
    return fail('Your agent’s log didn’t load. Try again.', 500)
  }
}

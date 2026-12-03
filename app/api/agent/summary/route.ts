import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { summaryFor } from '@/lib/agent/summary'

export const dynamic = 'force-dynamic'

/** Since you left: GET ?since= (Unix seconds, your last visit; at most a week back, a day by default). */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const raw = req.nextUrl.searchParams.get('since')
  const since = raw != null && raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : NaN
  try {
    return json(await summaryFor(wallet, since))
  } catch (e) {
    console.error('summary', e instanceof Error ? e.message : e)
    return fail('Your agent’s summary didn’t load. Try again.', 500)
  }
}

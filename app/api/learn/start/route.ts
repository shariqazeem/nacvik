import type { NextRequest } from 'next/server'
import { fail, json, perHour, signedIn } from '@/lib/api'
import { saveStart, startOf } from '@/lib/agent/start'
import { cleanState } from '@/lib/course/start'

export const dynamic = 'force-dynamic'

const writes = perHour(600)

/** Your Start here: the step you're on and your answers, or null before you begin (or before you connect). */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet || wallet.startsWith('guest_')) return json({ start: null })
  return json({ start: startOf(wallet) })
}

/** Keeps `{ step, answers, skipped }`: answers merge with the ones you gave before. Your agent practises what they write. */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet || wallet.startsWith('guest_')) return fail('Connect a wallet first.', 401)
  if (!writes(wallet)) return fail('That’s a lot of answers for one hour. Try again in a while.', 429)
  const b = await req.json().catch(() => ({}))
  return json({ start: saveStart(wallet, cleanState(b)) })
}

import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { takenOf } from '@/lib/agent/change'
import { answerChange, editDrift, editNow, pastStateOf, testPastSoon } from '@/lib/agent/past'

export const dynamic = 'force-dynamic'

/**
 * Its rules on past prices. GET: the last test of the rules it trades now (its result, its curve, its newest trades,
 * and when they didn't hold up, the one change it found), or that it's testing, couldn't, or has no strategy yet;
 * the change you took, if any, and what it trades by now (where the editor starts). A test that's due starts here too, so the screen doesn't wait for the engine.
 * POST { answer: 'take' | 'keep' | 'back' }: your answer to the change it found, or back to your rules.
 */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  try {
    testPastSoon(wallet)
    const p = pastStateOf(wallet)
    const taken = takenOf(wallet)
    const now = editNow(wallet)
    const drift = editDrift(wallet)
    if (p.state !== 'ok') return json({ ...p, taken, now, drift })
    return json({ ...p, run: { ...p.run, list: p.run.list.slice(0, 60) }, taken, now, drift })
  } catch (e) {
    console.error('past', e instanceof Error ? e.message : e)
    return fail('Its test on past prices didn’t load. Try again.', 500)
  }
}

export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const body = (await req.json().catch(() => null)) as { answer?: unknown } | null
  const answer = body?.answer
  if (answer !== 'take' && answer !== 'keep' && answer !== 'back') return fail('Answer take, keep or back.', 400)
  try {
    return json({ ok: true, said: answerChange(wallet, answer) })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 409)
  }
}

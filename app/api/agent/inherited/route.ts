import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { inheritedOf, inheritedSnapshot } from '@/lib/agent/inherit'
import { relearn } from '@/lib/agent/trader'
import { testPastSoon } from '@/lib/agent/past'
import { carriedBy, chooseInherited, followsOf, laterTradesOf } from '@/lib/agent/pass'

export const dynamic = 'force-dynamic'

/**
 * Where your agent's skill came from, and its teacher's trades to learn from (newest first): the ones the link
 * carried, and, while the teacher shares them, the ones they closed since. Null when it is all yours.
 */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const s = inheritedSnapshot(wallet)
  const follows = s ? followsOf(wallet) : false
  return json({ inherited: inheritedOf(wallet), lessons: s ? carriedBy(s) : [], later: follows ? laterTradesOf(wallet) : [], follows, best: s?.best ?? [], mistakes: s?.mistakes ?? [] })
}

/** `{ keep: 'theirs' | 'mine' }` chooses whose strategy it trades by; `{ drop: true }` lets the inherited skill go. */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const b = (await req.json().catch(() => ({}))) as { keep?: unknown; drop?: unknown }
  try {
    if (b.drop === true) chooseInherited(wallet, 'drop')
    else if (b.keep === 'theirs' || b.keep === 'mine') chooseInherited(wallet, b.keep)
    else return fail('Say keep theirs, keep mine, or drop.')
    relearn(wallet)
    testPastSoon(wallet)
    return json({ inherited: inheritedOf(wallet) })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'That didn’t change. Try again.')
  }
}

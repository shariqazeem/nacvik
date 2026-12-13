import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { dropInherited, inheritedOf, inheritedSnapshot, setKeep } from '@/lib/agent/inherit'
import { relearn } from '@/lib/agent/trader'
import { learn } from '@/lib/agent/learn'
import { lessonsOf } from '@/lib/live/realtrades'
import { followsOf, laterTradesOf } from '@/lib/agent/pass'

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
  return json({ inherited: inheritedOf(wallet), lessons: s?.trades ?? [], later: follows ? laterTradesOf(wallet) : [], follows, best: s?.best ?? [], mistakes: s?.mistakes ?? [] })
}

/** `{ keep: 'theirs' | 'mine' }` chooses whose strategy it trades by; `{ drop: true }` lets the inherited skill go. */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const b = (await req.json().catch(() => ({}))) as { keep?: unknown; drop?: unknown }
  try {
    if (b.drop === true) dropInherited(wallet)
    else if (b.keep === 'theirs' || b.keep === 'mine') {
      if (b.keep === 'mine') {
        const own = learn(lessonsOf(wallet))
        if (!own.strategy) return fail(`Your agent writes your own strategy after ${own.needed} more of your trades. Until then it trades by the skill passed on to you.`)
      }
      setKeep(wallet, b.keep)
    }
    else return fail('Say keep theirs, keep mine, or drop.')
    relearn(wallet)
    return json({ inherited: inheritedOf(wallet) })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'That didn’t change. Try again.')
  }
}

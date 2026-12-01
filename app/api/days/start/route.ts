import type { NextRequest } from 'next/server'
import { fail, signedIn } from '@/lib/api'
import { startPlay, type Mode } from '@/lib/days/days'
import type { DayKind } from '@/lib/graduation/five'
import { answer } from '@/lib/days/route'

export const dynamic = 'force-dynamic'

const MODES: Mode[] = ['free', 'daily', 'exam']
const KINDS: DayKind[] = ['crash', 'pump', 'quiet']

/** Starts a Hard Day (or picks up the one you left) and shows it blind, at the open. */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Start practising first.', 401)
  const b = (await req.json().catch(() => ({}))) as { mode?: string; kind?: string }
  const mode = MODES.includes(b.mode as Mode) ? (b.mode as Mode) : 'free'
  const kind = KINDS.includes(b.kind as DayKind) ? (b.kind as DayKind) : null
  return answer(() => startPlay(wallet, mode, kind))
}

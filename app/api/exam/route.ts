import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { examOf, startExam } from '@/lib/days/days'
import { answer } from '@/lib/days/route'

export const dynamic = 'force-dynamic'

/** Your Five: the days, both runs, and the verdicts. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return json({ exam: null })
  return answer(() => ({ exam: examOf(wallet) }))
}

/** Sits the Five: five blind days you haven't seen, and your agent sits the same five. */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Start practising first.', 401)
  return answer(() => ({ exam: startExam(wallet) }))
}

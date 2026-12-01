import type { NextRequest } from 'next/server'
import { json, signedIn } from '@/lib/api'
import { curves, examOf } from '@/lib/days/days'
import { CURVE } from '@/lib/graduation/curve'
import { answer } from '@/lib/days/route'

export const dynamic = 'force-dynamic'

/** Both graduation curves: yours and your agent's, every step with the trade that moved it. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return json({ you: null, agent: null, rules: CURVE, exam: null })
  return answer(() => ({ ...curves(wallet), rules: CURVE, exam: examOf(wallet) }))
}

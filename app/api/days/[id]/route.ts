import type { NextRequest } from 'next/server'
import { fail, signedIn } from '@/lib/api'
import { runView } from '@/lib/days/days'
import { answer } from '@/lib/days/route'

export const dynamic = 'force-dynamic'

/** One of your days: where you are in it, or its result and reveal once it's over. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Start practising first.', 401)
  const id = Number((await ctx.params).id)
  if (!Number.isInteger(id) || id <= 0) return fail('Which day?')
  return answer(() => runView(wallet, id))
}

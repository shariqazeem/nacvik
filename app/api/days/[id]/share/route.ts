import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { shareToken } from '@/lib/days/share'

export const dynamic = 'force-dynamic'

/** A public link to one of your finished days, with its card. */
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Start practising first.', 401)
  const id = Number((await ctx.params).id)
  if (!Number.isInteger(id) || id <= 0) return fail('Which day?')
  try {
    const token = shareToken(wallet, id)
    return json({ token, path: `/s/${token}` })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Couldn’t share that day.')
  }
}

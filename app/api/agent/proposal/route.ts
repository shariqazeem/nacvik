import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { answer } from '@/lib/agent/inbox'
import { relearn } from '@/lib/agent/trader'
import type { Account, Answer } from '@/lib/client/agent'
import { PacificaError } from '@/lib/live/pacifica'
import { MarketDataError } from '@/lib/markets/pacifica'
import { TradeError } from '@/lib/practice/book'

export const dynamic = 'force-dynamic'

/** Your answer to one proposal, practice or real: place, skip, smaller, less-leverage or wait-trend. */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const b = (await req.json().catch(() => ({}))) as { id?: unknown; account?: unknown; answer?: unknown }
  try {
    const out = await answer(wallet, b.account as Account, Number(b.id), b.answer as Answer)
    // A skip or a correction is something it learns from: two new answers and Claude rewrites your strategy (lib/agent/mind.ts).
    if (b.answer !== 'place') relearn(wallet)
    return json(out)
  } catch (e) {
    if (e instanceof PacificaError) return fail(`The exchange had a problem: ${e.reason}`, 502)
    if (e instanceof MarketDataError) return fail('The exchange didn’t answer. Try again in a moment.', 503)
    if (e instanceof TradeError || (e instanceof Error && e.constructor === Error)) return fail(e.message)
    console.error('proposal answer', e instanceof Error ? e.message : e)
    return fail('Something went wrong on our side.', 500)
  }
}

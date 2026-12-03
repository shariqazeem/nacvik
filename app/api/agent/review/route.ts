import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { now } from '@/lib/db'
import { mergeContext, positionById } from '@/lib/practice/book'
import { relearn } from '@/lib/agent/trader'

export const dynamic = 'force-dynamic'

const REASONS = ['leverage', 'no-trend', 'after-loss', 'chased', 'size', 'other'] as const

/**
 * "Would you have taken it?" Your verdict on one of your agent's trades. A no takes that trade out of
 * its graduation curve and is what changes its rules next (two new answers and Claude rewrites your
 * strategy, lib/agent/mind.ts); it never rewrites the trade's result.
 */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const b = (await req.json().catch(() => ({}))) as { id?: number; verdict?: string; reason?: string }
  const p = b.id != null ? positionById(Number(b.id)) : undefined
  if (!p || p.wallet !== wallet || p.who !== 'agent') return fail('No such trade.', 404)
  if (b.verdict !== 'yes' && b.verdict !== 'no') return fail('Say yes or no.')
  const reason = REASONS.includes(b.reason as (typeof REASONS)[number]) ? b.reason : null
  mergeContext(p.id, { review: { verdict: b.verdict, reason, at: now() } })
  relearn(wallet)
  return json({ ok: true })
}

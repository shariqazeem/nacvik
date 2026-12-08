import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { isGuest } from '@/lib/session'
import { RULE_KEYS, type RuleKey } from '@/lib/course/rules'
import { lastWait, record } from '@/lib/course/evidence'

export const dynamic = 'force-dynamic'

/**
 * You waited at the ticket: the check showed what this kind of trade has cost you, and you closed the ticket
 * instead of holding. It counts as keeping the rule, once every two minutes at most for each rule.
 */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const b = (await req.json().catch(() => ({}))) as { key?: unknown; context?: unknown }
  if (typeof b.key !== 'string' || !RULE_KEYS.includes(b.key as RuleKey)) return fail('Say which rule.')
  if (isGuest(wallet)) return json({ ok: true, counted: false })
  const last = lastWait(wallet, b.key)
  const t = Math.floor(Date.now() / 1000)
  if (last != null && t - last < 120) return json({ ok: true, counted: false })
  let context: unknown = null
  try {
    const raw = JSON.stringify(b.context ?? null)
    context = raw.length <= 2_000 ? JSON.parse(raw) : null
  } catch {
    context = null
  }
  record(wallet, 'hint_waited', { skill: b.key, context, at: t })
  return json({ ok: true, counted: true })
}

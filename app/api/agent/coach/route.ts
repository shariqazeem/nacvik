import type { NextRequest } from 'next/server'
import { RULE_KEYS, type RuleKey } from '@/lib/course/rules'
import { fail, json, signedIn } from '@/lib/api'
import { isGuest } from '@/lib/session'
import { makeRule, rulesFor, setRule, waitsFor } from '@/lib/agent/coach'
import { agentOf } from '@/lib/agent/trader'

export const dynamic = 'force-dynamic'

/**
 * The playbook's rules: from your trades, from your corrections and from the debriefs of trades you closed,
 * each with its source and how often you kept it; and how many times you waited at the ticket because of each.
 */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const a = agentOf(wallet)
  const rules = rulesFor(wallet, a?.learned?.strategy ?? null, a?.updated_at ?? 0)
  return json({ rules, waits: waitsFor(wallet, rules) })
}

/**
 * Two things change a rule, and each answers with what that did to its practice count (lib/agent/since.ts):
 * - `{ key, active }` switches one on or off (the stop stays on);
 * - `{ make: tradeId }` writes the lesson of that trade's debrief into the playbook, "from trade N".
 * - `{ make: tradeId, key, value }` writes the move you chose in that trade's What if instead.
 */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const b = (await req.json().catch(() => ({}))) as { key?: unknown; active?: unknown; make?: unknown; value?: unknown }
  try {
    if (b.make != null) {
      if (isGuest(wallet)) return fail('Rules come from your own real trades. Connect your wallet first.')
      const id = Number(b.make)
      if (!Number.isSafeInteger(id) || id <= 0) return fail('Say which trade.')
      const a = agentOf(wallet)
      // From What if: the move you chose, as one of the playbook's own rules.
      const pick = typeof b.key === 'string' ? (RULE_KEYS as readonly string[]).includes(b.key) ? { key: b.key as RuleKey, value: typeof b.value === 'number' && Number.isFinite(b.value) ? b.value : null } : 'bad' : undefined
      if (pick === 'bad') return fail('That isn’t a rule the playbook keeps.')
      return json({ rule: makeRule(wallet, id, a?.learned?.strategy ?? null, a?.updated_at ?? 0, pick) })
    }
    if (typeof b.key !== 'string' || typeof b.active !== 'boolean') return fail('Say which rule, and on or off.')
    return json({ ok: true, count: setRule(wallet, b.key, b.active) })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'That rule didn’t change.')
  }
}

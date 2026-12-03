import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { rulesFor, setRule } from '@/lib/agent/coach'
import { agentOf } from '@/lib/agent/trader'

export const dynamic = 'force-dynamic'

/** The Playbook's rules: from your trades and from your corrections, each with its source. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const a = agentOf(wallet)
  return json({ rules: rulesFor(wallet, a?.learned?.strategy ?? null, a?.updated_at ?? 0) })
}

/** Switches one rule on or off. The stop stays on. */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const b = (await req.json().catch(() => ({}))) as { key?: unknown; active?: unknown }
  if (typeof b.key !== 'string' || typeof b.active !== 'boolean') return fail('Say which rule, and on or off.')
  try {
    setRule(wallet, b.key, b.active)
    return json({ ok: true })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'That rule didn’t change.')
  }
}

import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { agentTick, setAgentStatus } from '@/lib/agent/trader'

export const dynamic = 'force-dynamic'

/** Your practice agent: start (it trades on its own), ask (it asks you first), or pause. */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const b = (await req.json().catch(() => ({}))) as { action?: string }
  try {
    if (b.action === 'start' || b.action === 'ask') {
      setAgentStatus(wallet, b.action === 'start' ? 'trading' : 'asking')
      // A first look right away, so it doesn't sit idle until the engine's next minute. Its last check shares a
      // write transaction with the trade or proposal, so it can't double up with the engine's own look.
      void agentTick(wallet).catch(() => 0)
      return json({ ok: true })
    }
    if (b.action === 'pause') {
      setAgentStatus(wallet, 'paused')
      return json({ ok: true })
    }
    return fail('Unknown action.')
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'Couldn’t change your agent.')
  }
}

import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { agentTick, setAgentStatus } from '@/lib/agent/trader'

export const dynamic = 'force-dynamic'

/** Start or pause your agent's practice trading. */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const b = (await req.json().catch(() => ({}))) as { action?: string }
  try {
    if (b.action === 'start') {
      setAgentStatus(wallet, 'trading')
      // A first look right away, so it doesn't sit idle until the engine's next minute.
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

import { ImageResponse } from 'next/og'
import { example } from '@/lib/example'
import { exampleRing } from '@/lib/example/ring'
import { agentCard, cardOf } from '@/lib/og/agent'
import { OG_SIZE, ogFonts } from '@/lib/og/card'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** An agent's card with the example's trades on it, to look at: ?name=, and ?is=new, learning, test, ready or trading. */
export function GET(req: Request) {
  if (process.env.NODE_ENV === 'production') return new Response(null, { status: 404 })
  const q = new URL(req.url).searchParams
  const is = q.get('is') ?? 'ready'
  const { me, paths } = example(is === 'trading' ? 'trading' : is === 'ready' ? 'ready' : 'learning')
  const { steps, pot, need } = paths.climb!
  const fresh = is === 'new'
  const card = cardOf({
    name: q.get('name') ?? 'night-owl',
    agent: { mode: is === 'trading' ? 'auto' : 'off', ready: me.readiness!.ready },
    test: is === 'test' ? { running: true, startedAt: 0, trades: 3, open: 1, closed: 2, wins: 1, pnl: -0.42 } : null,
    real: { agent: me.agent.real },
    ring: { you: fresh ? exampleRing.you.slice(0, 3) : exampleRing.you, agent: fresh ? [] : exampleRing.agent.slice(0, me.agent.closed.length), real: is === 'trading' ? exampleRing.real : [] },
    strategy: fresh ? null : ({} as never),
    climb: fresh ? { steps: [], pot: 1, need } : { steps: steps.map(s => s.pot), pot, need },
  })
  return new ImageResponse(agentCard(card), { ...OG_SIZE, fonts: ogFonts() })
}

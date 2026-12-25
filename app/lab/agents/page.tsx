import { notFound } from 'next/navigation'
import { AgentsLab } from './AgentsLab'
import { madeOf } from '../r/made'
import type { PublicAgent, PublicAgentCard, Strand } from '@/lib/client/agent'

/**
 * For looking at the list of public agents while it's built: `?n=` of them, made from the example. `?one=`: this one alone
 * (../r/made.ts), called `name`, and with `late` the whole of it isn't here yet. It answers 404 when it's live.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ n?: string; one?: string; name?: string; late?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const { n, one, name = 'sol-trend', late } = await searchParams
  const few = (l: Strand[], k: number) => l.slice(-k).map(s => ({ ...s, path: s.path.filter((_, i) => i % 2 === 0 || i === s.path.length - 1) }))
  const card = (a: PublicAgent, name: string, days: number, you: number, its: number, real: number): PublicAgentCard => ({
    name, url: a.url, publicSince: Math.floor(Date.now() / 1000 - days * 86400), headline: null,
    calls: { trades: its, wins: Math.round(its * 0.6), pnl: a.calls.pnl * (its / Math.max(1, a.calls.trades)) }, real: { agent: real ? a.real.agent : { trades: 0, wins: 0, pnl: 0 }, you: a.real.you },
    ready: a.agent.ready, mode: a.agent.mode, climb: a.climb, ring: { you: few(a.ring.you, you), agent: few(a.ring.agent, its), real: few(a.ring.real, real) },
  })
  if (one) {
    const a = { ...madeOf(one), name, url: `https://nacvik.xyz/r/${name}` }
    return <AgentsLab agents={[card(a, name, 1, a.ring.you.length, a.ring.agent.length, a.ring.real.length)]} one={late == null ? a : null} />
  }
  const [trading, ready, learning, none] = ['example', 'ready', 'learning', 'none'].map(madeOf)
  const all = [
    card(trading, 'sol-trend', 1, 8, 24, 8), card(learning, 'late-shift', 2, 12, 9, 0), card(ready, 'quiet-short', 4, 14, 26, 0), card(none, 'first-week', 5, 2, 0, 0), card(learning, 'range-and-wait', 9, 6, 30, 0),
    card(trading, 'k7', 12, 3, 30, 7), card(learning, 'zec-only', 15, 14, 14, 0), card(ready, 'two-percent-stop', 21, 9, 31, 0), card(learning, 'btc-dips', 24, 5, 5, 0),
  ]
  return <AgentsLab agents={all.slice(0, n == null ? all.length : Number(n))} />
}

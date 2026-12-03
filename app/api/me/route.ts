import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { db } from '@/lib/db'
import { agentOf } from '@/lib/agent/trader'
import { pricesFor } from '@/lib/markets/universe'
import { START_BALANCE } from '@/lib/practice/math'
import { equityOf, positionsOf } from '@/lib/practice/book'
import { view } from '@/lib/views'
import { realPath } from '@/lib/path'
import { claudeOn } from '@/lib/agent/claude'
import { claudeBackAt } from '@/lib/agent/budget'
import { publicOf } from '@/lib/agent/public'

export const dynamic = 'force-dynamic'

/** Everything about you and your agent: balances, positions marked live, what it learned, recent events. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const open = [...positionsOf(wallet, 'you', 'open'), ...positionsOf(wallet, 'agent', 'open')]
  const prices = await pricesFor([...new Set(open.map(p => p.market_id))], 2_000)
  const side = (who: 'you' | 'agent') => {
    const eq = equityOf(wallet, who, prices)
    const closed = positionsOf(wallet, who, 'closed', 100)
    return {
      ...eq,
      start: START_BALANCE,
      open: positionsOf(wallet, who, 'open').map(p => view(p, prices)),
      closed: closed.map(p => view(p, prices)),
      stats: { trades: closed.length, wins: closed.filter(p => (p.pnl ?? 0) > 0).length, pnl: closed.reduce((s, p) => s + (p.pnl ?? 0), 0) },
    }
  }
  const agent = agentOf(wallet)
  const events = db().prepare('SELECT at, kind, text FROM events WHERE wallet = ? ORDER BY id DESC LIMIT 30').all(wallet)
  return json({
    wallet,
    you: side('you'),
    agent: {
      ...side('agent'),
      status: agent?.status ?? 'learning',
      // Practice: off, asking you first, or trading on its own.
      mode: agent?.status === 'trading' ? 'auto' : agent?.status === 'asking' ? 'ask' : 'off',
      learned: agent?.learned ?? null,
      startedAt: agent?.started_at ?? null,
      version: agent?.version ?? 0,
    },
    events,
    path: realPath(positionsOf(wallet, 'you', 'closed', 500)),
    ai: claudeOn(),
    // While practice's share of today's Claude budget is spent: when Claude is back (the next 00:00 UTC, Unix
    // seconds). Until then no practice agent trades or asks, and Ask answers from the record. Agents trading
    // real money keep the rest of the day (lib/agent/budget.ts).
    aiPausedUntil: claudeOn() ? claudeBackAt() : null,
    // Your agent in public (opt-in): null until you choose.
    public: publicOf(wallet),
  })
}

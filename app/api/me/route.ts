import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { db } from '@/lib/db'
import { isGuest } from '@/lib/session'
import { agentOf } from '@/lib/agent/trader'
import { asItTrades, standsOn } from '@/lib/agent/coach'
import { readinessFor } from '@/lib/agent/gates'
import { pricesFor } from '@/lib/markets/universe'
import { closedStats, positionsOf } from '@/lib/practice/book'
import { view } from '@/lib/views'
import { claudeOn } from '@/lib/agent/claude'
import { claudeBackAt } from '@/lib/agent/budget'
import { publicOf } from '@/lib/agent/public'
import { itsTrades, lessonsOf, realTrades } from '@/lib/live/realtrades'
import { historyState } from '@/lib/live/learnreal'
import { pairRecords } from '@/lib/agent/pairs'
import { styleFor } from '@/lib/agent/marks'

export const dynamic = 'force-dynamic'

const stats = (closed: { pnl: number | null }[]) => ({ trades: closed.length, wins: closed.filter(p => (p.pnl ?? 0) > 0).length, pnl: closed.reduce((s, p) => s + (p.pnl ?? 0), 0) })

/**
 * You and your agent, beside each other:
 * - `you`: your closed real trades on Pacifica (placed here or on Pacifica's own app), newest first, as your
 *   agent learns them. Your money and open positions are in /api/real.
 * - `agent`: its practice trades, made with practice money on live prices and sized like its real ones, open
 *   and closed; its own real trades on your account (`real`); and what it learned from you.
 * - `readiness`: whether it's ready to trade your balance, line by line (lib/agent/readiness.ts).
 * - `history`: how far it has read your Pacifica history.
 */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Connect your Solana wallet first.', 401)
  const guest = isGuest(wallet)
  const empty = new Map<string, { price: number }>()
  const trades = guest ? [] : realTrades(wallet)
  const yours = guest ? [] : lessonsOf(wallet, trades)
  const itsReal = trades.filter(t => t.who === 'agent' && t.closedAt != null)
  const callsOpen = positionsOf(wallet, 'agent', 'open')
  const prices = await pricesFor([...new Set(callsOpen.map(p => p.market_id))], 2_000)
  const callsClosed = positionsOf(wallet, 'agent', 'closed', 100)
  const agent = agentOf(wallet)
  const events = db().prepare('SELECT at, kind, text FROM events WHERE wallet = ? ORDER BY id DESC LIMIT 30').all(wallet)
  return json({
    wallet,
    guest,
    // The newest hundred are shown; what they came to is about all of them.
    you: { open: [], closed: yours.slice(0, 100).map(p => view(p, empty)), stats: stats(yours) },
    agent: {
      open: callsOpen.map(p => view(p, prices)),
      closed: callsClosed.map(p => view(p, prices)),
      stats: closedStats(wallet, 'agent'),
      real: {
        trades: itsReal.length,
        wins: itsReal.filter(t => (t.pnl ?? 0) > 0).length,
        pnl: itsReal.reduce((s, t) => s + (t.pnl ?? 0), 0),
        // The newest ten, for the handover's evidence: what each one was and how it ended.
        list: [...itsReal]
          .sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0))
          .slice(0, 10)
          .map(t => ({ key: t.key, symbol: t.symbol, side: t.side, pnl: t.pnl, reason: t.reason, stop: t.stop != null, widened: t.widened, closedAt: t.closedAt ?? 0 })),
        // All of them, up to a hundred, in the shape its practice has: with what its rules saw.
        closed: itsTrades(wallet, trades).slice(0, 100).map(p => view(p, empty)),
      },
      status: agent?.status ?? 'learning',
      learned: guest ? (agent?.learned ?? null) : asItTrades(wallet, agent?.learned ?? null),
      startedAt: agent?.started_at ?? null,
      version: agent?.version ?? 0,
      // Its practice by pair: the basics before your strategy, then your strategy (lib/agent/pairs.ts).
      pairs: guest ? [] : pairRecords(wallet, { basics: !agent?.learned?.strategy }),
      // How you analyse, from your marks: its levels are drawn the same way (lib/agent/style.ts).
      style: guest ? null : styleFor(wallet),
      // The rules its practice counts for, so a page can say what changing them does to it (lib/agent/edit.ts, countAfter).
      counts: guest ? null : standsOn(wallet),
    },
    readiness: guest ? null : readinessFor(wallet),
    events,
    history: guest ? null : historyState(wallet),
    ai: claudeOn(),
    // While the calls' share of today's Claude budget is spent: when Claude is back (the next 00:00 UTC, Unix
    // seconds). Real money keeps the rest of the day (lib/agent/budget.ts).
    aiPausedUntil: claudeOn() ? claudeBackAt('practice', wallet) : null,
    // Your agent in public (opt-in): null until you choose.
    public: publicOf(wallet),
  })
}

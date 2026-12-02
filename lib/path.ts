import type { TradeContext } from '@/lib/agent/read'
import { cleanCheck, type RuleKey, type TradeFacts } from '@/lib/graduation/rules'
import type { Position } from '@/lib/practice/book'

/**
 * The road to real money: a few clean practice trades. Clean means the habits that keep a real account
 * alive: a stop set before you open, 5% or less of the balance at risk at that stop, 5× or less, no stop
 * moved further away, no chasing a move that already ran, no bigger trade straight after a loss. Profit
 * doesn't count either way. Once you have five, real money opens with small limits.
 */

export const REAL_PATH = { clean: 5 }

type Ctx = Partial<TradeContext> & { widened?: boolean }

/** A practice trade's facts, from what was recorded when it opened. Trades without a record don't count. */
export function factsOf(p: Position): TradeFacts | null {
  let ctx: Ctx | null = null
  try {
    ctx = p.context ? (JSON.parse(p.context) as Ctx) : null
  } catch {
    ctx = null
  }
  if (!ctx || ctx.riskPct == null) return null
  return {
    stopPct: ctx.stopPct ?? null,
    riskPct: ctx.riskPct,
    leverage: p.leverage,
    widened: Boolean(ctx.widened),
    chased: ctx.chased ?? null,
    lastResult: ctx.lastResult ?? null,
    sinceLastMin: ctx.sinceLastMin ?? null,
    sizeVsLast: ctx.sizeVsLast ?? null,
    liquidated: p.reason === 'liquidated',
  }
}

export type PathStep = { id: number; at: number; label: string; clean: boolean; broken: RuleKey[]; pnl: number }
export type RealPath = { clean: number; needed: number; ready: boolean; recent: PathStep[] }

/** Where you are on the road to real money, from your closed practice trades. */
export function realPath(closed: Position[]): RealPath {
  const steps: PathStep[] = []
  for (const p of closed) {
    const f = factsOf(p)
    if (!f) continue
    const { clean, broken } = cleanCheck(f)
    steps.push({ id: p.id, at: p.closed_at ?? p.opened_at, label: `${p.side === 'long' ? 'Long' : 'Short'} ${p.symbol} ${p.leverage}×`, clean, broken, pnl: p.pnl ?? 0 })
  }
  const clean = steps.filter(s => s.clean).length
  return { clean, needed: REAL_PATH.clean, ready: clean >= REAL_PATH.clean, recent: steps.sort((a, b) => b.at - a.at).slice(0, 8) }
}

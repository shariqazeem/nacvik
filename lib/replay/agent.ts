import type { Candle } from '@/lib/markets/types'
import { decide } from '@/lib/agent/decide'
import type { Strategy } from '@/lib/agent/learn'
import { readCandles } from '@/lib/agent/read'
import { aggregate, closeAt, markPnl, openAt, stepTrade, type ReplayTrade } from './engine'

/**
 * Your agent sits a Hard Day: at the close of every candle it reads the market exactly as it does live
 * (the same `readCandles`, the same `decide`), from candles up to that moment only, never ahead. It
 * trades its own practice balance inside its strategy's limits: one position at a time, its leverage,
 * stop and take profit, its wait after a loss and its trades-a-day cap.
 */

export type AgentTrade = ReplayTrade & { why: string }
export type AgentRun = { trades: AgentTrade[]; balance: number; equity: number[]; reads: number }

/**
 * The market as anyone could read it at the close of candle i, from candles up to then only: the fine
 * candles plus the current price as the forming one, and hourly candles once they've fully closed. Your
 * agent decides on it, and your own Hard Day trades are read with it too, so it learns from both alike.
 */
export function readAt(candles: Candle[], i: number, hoursPerCandle: number) {
  const per = Math.max(1, Math.round(1 / hoursPerCandle))
  const price = candles[i].c
  const m15 = [...candles.slice(Math.max(0, i - 160), i + 1), { ts: candles[i].ts + hoursPerCandle * 3_600_000, o: price, h: price, l: price, c: price, v: 0 }]
  const closedHours = Math.floor((i + 1) / per) * per
  const h1 = aggregate(candles.slice(Math.max(0, closedHours - 160 * per), closedHours), per)
  return readCandles(m15, h1, price, hoursPerCandle * 60)
}

export function runAgentOnDay(candles: Candle[], start: number, s: Strategy, opts: { balance: number; maxLeverage: number; hoursPerCandle?: number }): AgentRun {
  const hpc = opts.hoursPerCandle ?? 0.25
  const trades: AgentTrade[] = []
  const equity: number[] = []
  let balance = opts.balance
  let open: AgentTrade | null = null
  let lastLossAt: number | null = null
  let opened = 0
  let reads = 0
  for (let i = start; i < candles.length; i++) {
    if (open && i > open.openAt) {
      const next = stepTrade(open, candles, i, hpc) as AgentTrade
      open = { ...next, why: open.why }
      if (open.closedAt != null) {
        balance += open.pnl ?? 0
        if ((open.pnl ?? 0) < 0) lastLossAt = i
        trades.push(open)
        open = null
      }
    }
    const coolingDown = lastLossAt != null && (i - lastLossAt) * hpc * 60 < s.cooldownMin
    if (!open && opened < s.maxPerDay && !coolingDown) {
      const read = readAt(candles, i, hpc)
      reads++
      const call = decide(s, read)
      if (call) {
        const margin = Math.min(balance * 0.98, balance * s.marginPct)
        if (margin >= 1) {
          const lev = Math.max(1, Math.min(s.leverage, opts.maxLeverage))
          open = { ...openAt(candles, i, { side: call.side, margin, leverage: lev, stopPct: s.stopPct, targetPct: s.targetPct }, opts.maxLeverage), why: call.why }
          opened++
        }
      }
    }
    equity.push(balance + (open ? markPnl(open, candles, i) : 0))
  }
  if (open) {
    const done = closeAt(open, candles, candles.length - 1, 'end') as AgentTrade
    balance += done.pnl ?? 0
    trades.push({ ...done, why: open.why })
    equity[equity.length - 1] = balance
  }
  return { trades, balance, equity, reads }
}

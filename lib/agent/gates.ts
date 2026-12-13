import { inheritedOf } from './inherit'
import { db } from '@/lib/db'
import { realTrades, type RealTrade } from '@/lib/live/realtrades'
import { awaiting, counts, JUDGED_FROM, type JudgeCall } from './judge'
import { agentOf } from './trader'

/**
 * How your agent earns your money, one step at a time, on evidence you can check:
 * 1. It learns: a strategy written from your real trades (your Pacifica history included).
 * 2. It makes calls: trades with no money on live prices, sized like its real ones. Calls start on their
 *    own as soon as it has a strategy. You judge each one before you see its result (lib/agent/judge.ts).
 * 3. It asks first: after CALLS_TO_ASK of its calls have closed and been judged, it may bring you real
 *    trades. Nothing is placed until you say yes.
 * 4. It trades on its own: after REAL_TO_AUTO real trades you said yes to have closed.
 * The server holds these on every change (lib/live/real.ts setAgentMode). Taking it back is always open.
 */

export const CALLS_TO_ASK = 5
export const REAL_TO_AUTO = 3

export type Gates = {
  /** It has a strategy from your trades. */
  strategy: boolean
  /** More of your closed real trades it needs before it writes one. */
  need: number
  /** Its calls that count: closed and judged (or closed before judging began), and how many open the next step. */
  calls: number
  callsToAsk: number
  /** Its calls waiting for your judgement: open, or closed since judging began, and not judged yet. */
  toJudge: number
  /** When judging began, Unix seconds: calls closed before it count without a judgement. */
  judgedFrom: number
  /** Its closed real trades on your account (each one you said yes to, or one it placed on its own). */
  approved: number
  approvedToAuto: number
  canAsk: boolean
  canAuto: boolean
}

export function gatesOf(wallet: string, trades: RealTrade[] = realTrades(wallet)): Gates {
  const a = agentOf(wallet)
  const strategy = Boolean(a?.learned?.strategy)
  // A skill passed on to you earns every step again: only the calls and real trades since you took it count.
  const inh = inheritedOf(wallet)
  const from = inh && inh.keep === 'theirs' ? inh.since : 0
  const rows = (db().prepare("SELECT status, opened_at, closed_at, pnl, context FROM positions WHERE wallet = ? AND who = 'agent'").all(wallet) as (JudgeCall & { opened_at: number })[]).filter(r => r.opened_at >= from)
  const calls = rows.filter(r => counts(r)).length
  const toJudge = rows.filter(r => awaiting(r)).length
  const approved = trades.filter(t => t.who === 'agent' && t.closedAt != null && t.openedAt >= from * 1000).length
  const canAsk = strategy && calls >= CALLS_TO_ASK
  return {
    strategy,
    need: strategy ? 0 : Math.max(1, a?.learned?.needed ?? 5),
    calls,
    callsToAsk: CALLS_TO_ASK,
    toJudge,
    judgedFrom: JUDGED_FROM,
    approved,
    approvedToAuto: REAL_TO_AUTO,
    canAsk,
    canAuto: canAsk && approved >= REAL_TO_AUTO,
  }
}

/** Why a step isn't open yet, in plain words; null when it is. */
export function gateReason(g: Gates, mode: 'ask' | 'auto'): string | null {
  if (!g.strategy) return `Your agent writes your strategy after ${g.need} more of your trades.`
  if (g.calls < g.callsToAsk) return `Your agent asks first after ${g.callsToAsk} calls you judged. ${g.calls} so far${g.toJudge ? `, and ${g.toJudge} waiting for your judgement` : ''}.`
  if (mode === 'auto' && g.approved < g.approvedToAuto) return `Your agent trades on its own after ${g.approvedToAuto} real trades you said yes to have closed. ${g.approved} so far.`
  return null
}

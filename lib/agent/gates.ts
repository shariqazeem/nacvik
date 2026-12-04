import { db } from '@/lib/db'
import { realTrades, type RealTrade } from '@/lib/live/realtrades'
import { agentOf } from './trader'

/**
 * How your agent earns your money, one step at a time, on evidence you can check:
 * 1. It learns: a strategy written from your real trades (your Pacifica history included).
 * 2. It makes calls: trades with no money on live prices, sized like its real ones. Calls start on their
 *    own as soon as it has a strategy.
 * 3. It asks first: after its first CALLS_TO_ASK calls have closed, it may bring you real trades. Nothing
 *    is placed until you say yes.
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
  /** Its closed calls, and how many open the next step. */
  calls: number
  callsToAsk: number
  /** Its closed real trades on your account (each one you said yes to, or one it placed on its own). */
  approved: number
  approvedToAuto: number
  canAsk: boolean
  canAuto: boolean
}

export function gatesOf(wallet: string, trades: RealTrade[] = realTrades(wallet)): Gates {
  const a = agentOf(wallet)
  const strategy = Boolean(a?.learned?.strategy)
  const calls = (db().prepare("SELECT COUNT(*) AS n FROM positions WHERE wallet = ? AND who = 'agent' AND status = 'closed'").get(wallet) as { n: number }).n
  const approved = trades.filter(t => t.who === 'agent' && t.closedAt != null).length
  const canAsk = strategy && calls >= CALLS_TO_ASK
  return {
    strategy,
    need: strategy ? 0 : Math.max(1, a?.learned?.needed ?? 5),
    calls,
    callsToAsk: CALLS_TO_ASK,
    approved,
    approvedToAuto: REAL_TO_AUTO,
    canAsk,
    canAuto: canAsk && approved >= REAL_TO_AUTO,
  }
}

/** Why a step isn't open yet, in plain words; null when it is. */
export function gateReason(g: Gates, mode: 'ask' | 'auto'): string | null {
  if (!g.strategy) return `Your agent writes your strategy after ${g.need} more of your trades.`
  if (g.calls < g.callsToAsk) return `Your agent asks first after ${g.callsToAsk} calls. It has made ${g.calls} so far.`
  if (mode === 'auto' && g.approved < g.approvedToAuto) return `Your agent trades on its own after ${g.approvedToAuto} real trades you said yes to have closed. ${g.approved} so far.`
  return null
}

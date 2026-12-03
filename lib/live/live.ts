import { db } from '@/lib/db'
import { REAL_LIMITS, modeOf, type RealLimits } from './limits'
import { pacAccount, pacPositions } from './pacifica'
import { closePosition, completeBind, liveTick, placeOrder, prepareBind, realView, setAgentMode, takeKeyBack } from './real'
import { accountRow, ensure, isBound } from './store'

/**
 * Going live, as the first version of the app called it: the old /api/live surface, kept working on top of
 * real money (lib/live/real.ts). One set of limits now, the same everywhere: up to $25 a trade, 3× at
 * most, a stop on every order, and trading stops for the day at −$10. The agent's modes are off, ask
 * and auto; the old 'on' is auto, and 'off' and 'paused' are off.
 */

export type LiveStatus = 'off' | 'on' | 'paused'
export type Limits = RealLimits
export const DEFAULT_LIMITS: Limits = REAL_LIMITS

export { closePosition, completeBind, liveTick, placeOrder, prepareBind, realView, setAgentMode, takeKeyBack }

/** The old "Go live" panel's view: the Pacifica account, the key, the limits in the old words, recent orders. */
export async function liveView(wallet: string) {
  ensure()
  const r = accountRow(wallet)
  const [account, positions] = await Promise.all([pacAccount(wallet).catch(() => null), pacPositions(wallet).catch(() => [])])
  const orders = db().prepare('SELECT * FROM live_orders WHERE wallet = ? ORDER BY id DESC LIMIT 20').all(wallet)
  const mode = modeOf(r?.status)
  return {
    pacifica: account ? { equity: Number(account.account_equity), balance: Number(account.balance), available: Number(account.available_to_spend), takerFee: Number(account.taker_fee) } : null,
    positions,
    agentWallet: isBound(r) ? r.agent_wallet : null,
    bound: isBound(r),
    status: (mode === 'auto' ? 'on' : mode === 'ask' ? 'paused' : 'off') as LiveStatus,
    mode,
    // "Up to $25 a trade, at up to 3×": the amount in the sentence, so a trade is at most $75.
    limits: { maxLeverage: REAL_LIMITS.maxLeverage, maxPositionUsd: REAL_LIMITS.perTradeUsd, dailyLossUsd: REAL_LIMITS.dailyLossUsd },
    orders,
  }
}

/** Limits are one set for everyone now; nothing to change. */
export function setLimits(_wallet: string, _l: Record<string, unknown>) {}

/** The old start and pause: on its own, or off. */
export function setLive(wallet: string, status: 'on' | 'paused') {
  setAgentMode(wallet, status === 'on' ? 'auto' : 'off')
}

import { earnedOf, type Earned } from './earned'
import { realTrades } from './realtrades'

/**
 * Your agent's earned size on your account, from its closed real trades (lib/live/earned.ts), read at most
 * once a minute: a size changes only when five of its trades have closed. If its trades can't be read, it
 * trades at the size it starts with, never a bigger one.
 */
const kept = new Map<string, { at: number; e: Earned }>()

export function earnedFor(wallet: string, maxAgeMs = 60_000): Earned {
  const hit = kept.get(wallet)
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.e
  let e: Earned
  try {
    e = earnedOf(
      realTrades(wallet)
        .filter(t => t.who === 'agent' && t.closedAt != null)
        .map(t => ({ closedAt: t.closedAt as number, pnl: t.pnl, reason: t.reason })),
    )
  } catch {
    e = earnedOf([])
  }
  kept.set(wallet, { at: Date.now(), e })
  if (kept.size > 5_000) kept.clear()
  return e
}

/** Read it fresh next time (after a close, and in tests). */
export function forgetEarned(wallet?: string) {
  if (wallet) kept.delete(wallet)
  else kept.clear()
}

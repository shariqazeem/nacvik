import type { RealPosition } from '@/lib/client/real'
import type { PositionView } from '@/lib/views'
import type { Closed } from './store'

/** Which of your trades are over, between two readings of your account, and which fill is whose. Pure. */

/**
 * The ones of yours in `was` that no reading shows any more. One that's still there is still open, whoever it's called now:
 * your agent's trade can pass for yours until its order has its number.
 */
export const goneOf = (was: RealPosition[], now: RealPosition[]): RealPosition[] => was.filter(p => !now.some(x => x.symbol === p.symbol && (x.side === p.side || (x.who ?? 'you') === 'you')))

/**
 * A trade as its fill has it, once that's been read: the first of its kind that closed after this one opened, or, when
 * nobody said when that was, after it was last seen open. When the page noticed it says little: it may have slept for an
 * hour, and another one like it may have come and gone since.
 */
export function fillOf(c: Pick<Closed, 'symbol' | 'side' | 'at' | 'openedAt' | 'seen'>, closed: PositionView[]): PositionView | null {
  const after = c.openedAt ?? (c.seen ?? c.at) - 60
  let first: PositionView | null = null
  for (const p of closed) if (p.symbol === c.symbol && p.side === c.side && p.closed_at != null && p.closed_at > after && (!first || p.closed_at < first.closed_at!)) first = p
  return first
}

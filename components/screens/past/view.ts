import type { PositionView } from '@/lib/views'

/** A closed trade that comes as its numbers alone: somebody else's, from a public page or with an agent they passed on. */
export type Told = Pick<PositionView, 'symbol' | 'side' | 'leverage' | 'margin' | 'entry' | 'stop' | 'target' | 'reason'> & {
  who: 'you' | 'agent'
  exit: number
  pnl: number
  /** Unix seconds. */
  at: number
  closedAt: number
  /** Why they went in, in a sentence. */
  why: string | null
}

/** The same, as the record one trade is played back from (Past.tsx). When it went in is its number. */
export function viewOf(t: Told): PositionView {
  const { entry, exit, pnl, margin, leverage } = t
  const size = margin * leverage
  const d = t.side === 'long' ? 1 : -1
  return {
    id: t.at, wallet: '', who: t.who, market_id: `pac-${t.symbol}`, symbol: t.symbol, kind: 'perp', side: t.side, leverage, max_leverage: Math.max(leverage, 10),
    margin, size, qty: size / entry, entry, liq: entry * (1 - d / Math.max(1, leverage)), stop: t.stop, target: t.target,
    // What it paid in all isn't said apart: it's what the result is short of the move.
    fee_open: 0, funding: 0, funded_at: t.at, liquidity: null, fee_close: Math.max(0, (size * d * (exit - entry)) / entry - pnl),
    status: 'closed', opened_at: t.at, closed_at: t.closedAt, exit, pnl, reason: t.reason, hi: Math.max(entry, exit), lo: Math.min(entry, exit),
    context: null, note: null, mark: null, upnl: null, why: t.why,
  }
}

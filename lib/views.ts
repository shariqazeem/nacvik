import type { Note } from './agent/learn'
import { shownTarget } from './agent/own'
import type { TradeContext } from './agent/read'
import { unrealised, type Position } from './practice/book'

/** A position as the app shows it: live mark, unrealised profit, and the agent's note and reason. */
export type PositionView = Omit<Position, 'context' | 'note'> & {
  mark: number | null
  upnl: number | null
  note: Note | null
  why: string | null
  context: TradeContext | null
}

export function view(p: Position, prices: Map<string, { price: number }>): PositionView {
  const mark = p.status === 'open' ? (prices.get(p.market_id)?.price ?? null) : null
  let context: (TradeContext & { why?: string }) | null = null
  let note: Note | null = null
  try {
    context = p.context ? JSON.parse(p.context) : null
  } catch {}
  try {
    note = p.note ? JSON.parse(p.note) : null
  } catch {}
  return { ...p, target: shownTarget(context?.leave, p.entry, p.target), mark, upnl: mark != null ? unrealised(p, mark) : null, note, why: context?.why ?? null, context }
}

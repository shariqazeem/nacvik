import type { PositionView } from '@/lib/views'
import { usd } from './format'

/**
 * What's new when you come back, most important first: a trade with your money in it that ended, yours or your agent's;
 * then what your agent practised. One you closed yourself is no news. Pure, so the words are tested (tests/news.test.ts).
 */
export type News =
  | { kind: 'closed'; by: 'you' | 'agent'; trade: PositionView; /** How many others closed since. */ more: number; words: string }
  | { kind: 'practised'; n: number; pnl: number; words: string }

const ended = { stop: 'closed at its stop', target: 'closed at its target', rule: 'closed by its rule', liquidated: 'was liquidated', manual: 'closed' } as const

/** `since`: when you left. `seen`: what closed up to here you've seen. Both in Unix seconds. */
export function newsOf(b: { yours: PositionView[]; real: PositionView[]; practice: PositionView[] }, since: number, seen = 0): News | null {
  const after = (l: PositionView[], t: number) => l.filter(p => (p.closed_at ?? 0) > t)
  const from = Math.max(since, seen)
  const over = [...after(b.yours, from).filter(p => p.reason !== 'manual').map(trade => ({ by: 'you' as const, trade })), ...after(b.real, from).map(trade => ({ by: 'agent' as const, trade }))].sort((x, y) => y.trade.closed_at! - x.trade.closed_at!)
  if (over.length) {
    const [{ by, trade }] = over
    const more = over.length - 1
    return { kind: 'closed', by, trade, more, words: `${by === 'you' ? 'Your' : 'Its'} ${trade.symbol} ${trade.side} ${ended[trade.reason ?? 'manual']}, ${usd(trade.pnl ?? 0, { sign: true })}${more ? `, and ${more} more` : ''}` }
  }
  const done = after(b.practice, since)
  if (!done.length) return null
  const pnl = Math.round(done.reduce((s, p) => s + (p.pnl ?? 0), 0) * 100) / 100
  return { kind: 'practised', n: done.length, pnl, words: `${done.length} practice trade${done.length === 1 ? '' : 's'} since you left, ${usd(pnl, { sign: true })}` }
}

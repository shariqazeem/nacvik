import { db, now } from '@/lib/db'
import { mergeContext, positionById } from '@/lib/practice/book'
import { ensure as ensureLive, type OrderRow } from '@/lib/live/store'
import { record } from '@/lib/course/evidence'
import { step, type Account } from './steps'

/**
 * "Would you have taken it?": your yes or no on one of your agent's trades, practice or real, so coming back
 * teaches it. The answer is kept with the trade (a practice trade's record, a real order's row), shown in the
 * log, and read by Claude the next time it writes your strategy and when you ask it something. Answering
 * again changes the answer; the same answer again is nothing new.
 */

export type WouldInput = { positionId?: unknown; orderId?: unknown; would?: unknown }

const said = (would: boolean, side: string, symbol: string) =>
  would ? `You said you’d have taken my ${symbol} ${side}.` : `You said you wouldn’t have taken my ${symbol} ${side}. I’ll read that the next time I write your strategy.`

/** What you said to a practice trade before, from its record. */
function reviewOf(context: string | null): string | null {
  try {
    return (JSON.parse(context ?? '{}') as { review?: { verdict?: string } }).review?.verdict ?? null
  } catch {
    return null
  }
}

/** Records your answer. Errors are plain sentences. */
export function wouldYou(wallet: string, b: WouldInput): { account: Account; id: number } {
  if (typeof b.would !== 'boolean') throw new Error('Say yes or no.')
  const would = b.would
  const t = now()
  const positionId = b.positionId == null ? null : Number(b.positionId)
  const orderId = b.orderId == null ? null : Number(b.orderId)
  if ((positionId == null) === (orderId == null)) throw new Error('Say which trade: one of your agent’s practice trades or real orders.')

  if (positionId != null) {
    const p = Number.isInteger(positionId) && positionId > 0 ? positionById(positionId) : undefined
    if (!p || p.wallet !== wallet || p.who !== 'agent') throw new Error('That trade isn’t here.')
    if (reviewOf(p.context) === (would ? 'yes' : 'no')) return { account: 'practice', id: p.id }
    // Kept on the trade, where Claude reads it with your record and the gate counts it (lib/agent/judge.ts).
    mergeContext(p.id, { review: { verdict: would ? 'yes' : 'no', reason: null, at: t } })
    // A judged call is evidence too: your answer, and whether the call had closed when you gave it.
    record(wallet, 'call_judged', { skill: would ? 'yes' : 'no', ref: p.id, dollars: p.status === 'closed' ? p.pnl : null, context: { status: p.status }, at: t })
    step(wallet, 'practice', 'learn', said(would, p.side, p.symbol), { key: `would:p:${p.id}`, at: t, ref: { positionId: p.id, symbol: p.symbol } })
    return { account: 'practice', id: p.id }
  }

  ensureLive()
  const o = Number.isInteger(orderId) && (orderId as number) > 0 ? (db().prepare('SELECT * FROM live_orders WHERE id = ? AND wallet = ?').get(orderId, wallet) as OrderRow | undefined) : undefined
  if (!o || o.who !== 'agent' || o.reduce_only || o.order_id == null) throw new Error('That trade isn’t here.')
  if (o.would === (would ? 1 : 0)) return { account: 'real', id: o.id }
  db().prepare('UPDATE live_orders SET would = ?, would_at = ? WHERE id = ?').run(would ? 1 : 0, t, o.id)
  step(wallet, 'real', 'learn', said(would, o.side, o.symbol), { key: `would:o:${o.id}`, at: t, ref: { orderId: o.id, symbol: o.symbol } })
  return { account: 'real', id: o.id }
}

/** Your answers on its recent trades, newest first, for what Claude reads. */
export function verdictsOf(wallet: string, limit = 10): { account: Account; symbol: string; side: string; pnl: number | null; how: string | null; wouldHaveTaken: boolean; at: number }[] {
  ensureLive()
  const practice = (
    db()
      .prepare("SELECT symbol, side, pnl, reason, context FROM positions WHERE wallet = ? AND who = 'agent' AND context LIKE '%\"review\"%' ORDER BY id DESC LIMIT ?")
      .all(wallet, limit) as { symbol: string; side: string; pnl: number | null; reason: string | null; context: string }[]
  ).flatMap(r => {
    try {
      const review = (JSON.parse(r.context) as { review?: { verdict?: string; at?: number } }).review
      if (review?.verdict !== 'yes' && review?.verdict !== 'no') return []
      return [{ account: 'practice' as const, symbol: r.symbol, side: r.side, pnl: r.pnl, how: r.reason, wouldHaveTaken: review.verdict === 'yes', at: Number(review.at ?? 0) }]
    } catch {
      return []
    }
  })
  const real = (
    db().prepare("SELECT symbol, side, pnl, close_reason, would, would_at FROM live_orders WHERE wallet = ? AND who = 'agent' AND would IS NOT NULL ORDER BY would_at DESC LIMIT ?").all(wallet, limit) as {
      symbol: string
      side: string
      pnl: number | null
      close_reason: string | null
      would: number
      would_at: number
    }[]
  ).map(r => ({ account: 'real' as const, symbol: r.symbol, side: r.side, pnl: r.pnl, how: r.close_reason, wouldHaveTaken: r.would === 1, at: r.would_at }))
  return [...practice, ...real].sort((a, b) => b.at - a.at).slice(0, limit)
}

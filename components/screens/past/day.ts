import type { RingIn } from '@/components/stage'
import type { FirstTrade } from '@/lib/course/first'
import { doneIn, strandOf } from '../after/done'
import type { Trade } from './trades'
import { viewOf } from './view'

/**
 * The trades of a practice day (../trade/useDay.ts), to play one back: they were made with practice money on real prices,
 * and they're kept in this browser, so there's no list of them on any page and no rule comes from them. Pure.
 */

/** Its address, on this browser only: d and the second it opened. */
export const dayId = (openedAt: number) => `d${Math.round(openedAt / 1000)}`
export const isDay = (id: string) => /^d\d+$/.test(id)

const nameIn = (t: FirstTrade) => `y ${doneIn(t).key}`
/** The ring they'd have: a strand for each one they closed, under the name it flew in with. */
export const dayRing = (trades: FirstTrade[]): RingIn => ({ key: 'day', pot: 1, loops: trades.map(t => strandOf(doneIn(t), nameIn(t), null, 1)) })

const REASON = { stop: 'stop', target: 'target', liquidated: 'liquidated', hand: 'manual', now: 'manual' } as const

/** Them, in the shape every trade has. */
export function dayTrades(trades: FirstTrade[]): Trade[] {
  return trades
    .map((t): Trade => {
      const [at, closedAt] = [t.at, t.closedAt ?? t.at].map(ms => Math.round(ms / 1000))
      const [exit, pnl, reason] = [t.exit ?? t.entry, t.pnl ?? 0, REASON[t.how ?? 'hand']]
      return {
        id: dayId(t.at), by: 'you', symbol: t.symbol, marketId: `pac-${t.symbol}`, side: t.side, at, closedAt, pnl, reason, open: false, asks: false,
        path: strandOf(doneIn(t), nameIn(t), null, 1).path,
        loop: nameIn(t),
        view: viewOf({ who: 'you', symbol: t.symbol, side: t.side, leverage: t.lev, margin: t.margin, entry: t.entry, stop: t.stop, target: t.target, reason, exit, pnl, at, closedAt, why: null }),
      }
    })
    .reverse()
}

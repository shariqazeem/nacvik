'use client'

import type { MouseEvent } from 'react'
import { useHx } from './state'
import { makesAt } from '@/components/screens/trade/open'
import type { Pos } from '@/components/venue/store'
import { feeRate } from '@/lib/client/real'

/** What stands in the bar while a trade is open: yours, its own, or what it asks. */
export type Held = {
  key: string
  who: 'you' | 'agent'
  /** The words before the number: the market, when it isn't the one on screen. */
  words?: string
  /** What it makes or loses at this price. */
  pnl?: number
  /** What it asks, in place of a number: said in full on a laptop, in two words on a phone. */
  asks?: string
  /** For a screen reader. */
  said: string
  href: string
  /** The market to open, when the page has to change it. */
  market?: string
}

/** The pages that belong to Trade in the bar. With an account, home is Trade. */
export const onTrade = (path: string, account: boolean) => path.startsWith('/trade') || path.startsWith('/markets') || (path === '/' && account)

/** A market on Trade. Always by name: /trade alone is the market you were on. */
export const toMarket = (id: string) => `/trade?m=${encodeURIComponent(id)}`

/**
 * A press on a link to a market: the app opens it, once, on the chart that's there. With a key held, or another button, the
 * browser has it, in a tab of its own.
 */
export function usePick() {
  const { v } = useHx()
  return (id: string) => (e?: MouseEvent) => {
    if (e && (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) return
    e?.preventDefault()
    v.pick(id)
  }
}

/** What an open trade leaves you if it closed at the price right now, both fees in: the same number on every page. */
export function useResult() {
  const { v } = useHx()
  const fee = feeRate(v.real)
  const priceOf = (id: string) => v.prices?.[id]?.price ?? (id === v.marketId ? v.price : null)
  const result = (t: { side: 'long' | 'short'; entry: number; margin: number; lev: number; amount?: number }, at: number | null, last = 0) =>
    at == null ? last : makesAt({ side: t.side, entry: t.entry, amount: t.amount ?? (t.margin * t.lev) / t.entry }, at, fee)
  const now = (p: Pos) => result({ ...p, amount: p.real.amount }, priceOf(p.marketId) ?? p.real.mark ?? null, p.real.upnl ?? 0)
  return { priceOf, result, now }
}

/** Your open trades and your agent's, on every page but the one that already shows them. */
export function useHeld(path: string, account: boolean): Held[] {
  const h = useHx()
  const { v } = h
  const { priceOf, result, now } = useResult()
  const sum = (ps: Pos[]) => ps.reduce((s, p) => s + now(p), 0)

  const trading = path.startsWith('/trade') || (path === '/' && account)
  const here = path.startsWith('/agent') && !path.startsWith('/agents')
  const out: Held[] = []
  // In an example, only the example's own trades: never yours beside them.
  const all = h.example ? [] : v.positions()

  const mine = all.filter(p => p.by !== 'agent')
  const away = trading ? mine.filter(p => p.marketId !== v.marketId) : mine
  if (away.length) {
    const one = away.length === 1 ? away[0] : null
    out.push({
      key: 'you',
      who: 'you',
      words: !one ? `${away.length} trades` : trading ? one.symbol : undefined,
      pnl: sum(away),
      said: one ? `Your open ${one.symbol} trade` : `Your ${away.length} open trades`,
      href: one ? toMarket(one.marketId) : '/trade',
      market: one?.marketId,
    })
  }
  if (here) return out

  const ask = h.proposal
  // Beside the ring Trade says it itself, unless a trade of yours on this market has that place.
  if (ask && (!trading || mine.some(p => p.marketId === v.marketId))) {
    const what = `It wants to ${ask.side === 'long' ? 'buy' : 'short'} ${ask.symbol}`
    out.push({ key: 'ask', who: 'agent', asks: what, said: what, href: '/agent' })
    return out
  }
  const its = all.filter(p => p.by === 'agent')
  const ex = h.example ? h.agentPos : null
  if (its.length || ex)
    out.push({
      key: 'its',
      who: 'agent',
      words: its.length > 1 ? `${its.length} trades` : undefined,
      pnl: ex ? result(ex, priceOf('pac-SOL')) : sum(its),
      said: its.length > 1 ? `Its ${its.length} open trades` : 'Its open trade',
      href: '/agent',
    })
  return out
}

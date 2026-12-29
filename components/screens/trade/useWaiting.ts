'use client'

import { useEffect, useLayoutEffect } from 'react'
import { heardOf, onReading } from '@/components/app/ended'
import type { Money } from '@/components/venue/store'
import { serverNow } from '@/lib/client/readings'
import type { RealAtPrice } from '@/lib/client/real'
import { createCancels, createPage, type Then } from './cancels'
import { atMarket } from './fate'
import type { Draft } from './order'
import { useSent } from './sent'

const cancels = createCancels()
/** The exchange's clock and ours aren't the same one (s). */
const CLOCKS = 5
/** The ones whose trade has been on the page: it doesn't come a second time once that has closed. */
const landed = new Set<number>()
const page = createPage()
onReading(r => cancels.read(r.atPrice, r.askedAt ?? 0))

/** Your order that waits at a price on this market, or has just filled. It can be cancelled, or taken back into your hand to be changed (./cancels.ts). */
export function useWaiting(o: {
  list: RealAtPrice[]
  symbol: string
  whose: string
  /** A trade of yours is open here, or has just closed. */
  open: boolean
  /** Your trades that are over (Unix seconds). */
  closed: readonly { symbol: string; side: string; opened_at: number | null }[]
  /** When what your account says was asked for (ms). */
  askedAt: number
  covered: boolean
  cancel: Money['cancelAt']
  onChange: (d: Draft, was: string) => boolean
}) {
  const { list, symbol, open, closed, askedAt } = o
  // Filled and stopped out between two readings, its trade never shows as open.
  const was = (x: RealAtPrice) => landed.has(x.id) || closed.some(c => c.symbol === x.symbol && c.side === x.side && c.opened_at != null && c.opened_at >= x.at - CLOCKS)
  const { it, lands } = atMarket(list, symbol, { heard: heardOf, landed: was, open, now: serverNow() })
  const key = it && cancels.keyOf(it.id)
  // Beside a trade there's no button for it, nor a place for what became of its cancel: that's said at the top.
  const all = useSent(cancels.asks, open ? null : key, o.covered)
  const asked = key ? all[key] : undefined
  const at = `${o.whose}:${symbol}`
  useLayoutEffect(() => {
    page.is({ at, list, take: o.onChange })
  })
  useLayoutEffect(() => () => page.left(at), [at])
  useEffect(() => cancels.read(list, askedAt), [all, list, askedAt])
  useEffect(() => {
    if (open) for (const x of list) if (x.symbol === symbol && (x.filled > 0 || x.is === 'filled' || x.is === 'part')) landed.add(x.id)
  }, [open, list, symbol])
  const going = asked?.is === 'going'
  return {
    it,
    /** All that will fill of it has, and your account doesn't show the trade yet. */
    lands,
    going: going ? asked.then : it?.is === 'leaving' ? ('leave' as const) : null,
    /** What's said while nobody knows whether it's cancelled. */
    words: going ? asked.words : null,
    no: asked?.is === 'not' ? asked.words : null,
    run: async (then: Then) => {
      if (it && !lands) await cancels.run(it, then, { cancel: o.cancel, here: () => page.here(at), onChange: (d, was) => page.take(at, it, d, was) })
    },
  }
}
export type WaitingState = ReturnType<typeof useWaiting>

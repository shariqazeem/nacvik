'use client'

import { useQuery } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { failed } from '@/lib/client/failed'
import { limit } from '@/lib/client/limit'
import { fillForward, pickTf } from '@/lib/client/replay'
import { FRAME_MS, type Candle, type Frame } from '@/lib/markets/types'

/** Candles before it went in: enough to find the levels that stood then. */
const LEAD = 150
/** The most the exchange gives at once is 600. What's left after the trade itself is for what came after it. */
const MOST = 590
const AFTER = 80
/** A longer trade doesn't fit in one request of four-hour candles. */
const LONG = (MOST - LEAD - AFTER) * FRAME_MS['4h']
/** How far back candles go (app/api/candles). */
const HALF_YEAR = 180 * 86_400_000

/** Why there are none: the trade is from before they go back to, the exchange has none of its market, they didn't come, or they're being asked for again. */
export type Lost = 'old' | 'none' | 'failed' | 'trying'

/**
 * The candles of one trade that's over: some before it, all of it, and as many after it as one request brings, sized to how
 * long it ran. The feed skips a candle now and then; a missing one is the last close carried on, so no way has a hole.
 * Stepping quickly from trade to trade asks only for the one you stop at: the exchange counts every request. For one that's
 * older than candles go back, nothing is asked at all.
 */
export function useWindow(t: { id: string; marketId: string; from: number; to: number }) {
  const { id } = t
  const [there, setThere] = useState(id)
  useEffect(() => {
    if (id === there) return
    const wait = setTimeout(() => setThere(id), 180)
    return () => clearTimeout(wait)
  }, [id, there])

  // Now is taken once a trade: taken on every render, a trade that closed minutes ago would ask again every minute.
  const w = useMemo(() => {
    const tf: Frame = t.to - t.from > LONG ? '1d' : pickTf((t.to - t.from) / 1000)
    const bar = FRAME_MS[tf]
    const now = Date.now()
    const bars = Math.ceil((t.to - t.from) / bar)
    const oldest = Math.ceil((now - HALF_YEAR) / bar) * bar + bar
    const from = Math.max(Math.floor(t.from / bar) * bar - LEAD * bar, oldest)
    return { tf, old: t.from < oldest, from, to: Math.min(Math.ceil(now / bar) * bar, Math.ceil(t.to / bar) * bar + Math.max(AFTER, MOST - LEAD - bars) * bar) }
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps

  const q = useQuery({
    queryKey: ['window', t.marketId, w.tf, w.from, w.to],
    enabled: id === there && !w.old,
    queryFn: async () => {
      const r = await fetch(`/api/candles?id=${encodeURIComponent(t.marketId)}&tf=${w.tf}&from=${w.from}&to=${w.to}`, { signal: limit(12_000) })
      if (!r.ok) throw new Error('No candles')
      return ((await r.json()) as { candles: Candle[] }).candles
    },
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    retry: 4,
    retryDelay: n => Math.min(8_000, 1_000 * 2 ** n),
  })
  const candles = useMemo(() => {
    if (!q.data) return null
    const cs = fillForward(q.data, w.tf, Math.min(w.to, Date.now())).candles
    return cs.length >= 4 ? cs : null
  }, [q.data, w])
  const lost: Lost | null = candles ? null : w.old ? 'old' : q.data ? 'none' : q.isError ? 'failed' : q.failureCount > 0 || failed(q) ? 'trying' : null
  return { tf: w.tf, candles, lost, again: () => void q.refetch() }
}

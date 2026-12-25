'use client'

import { useQuery } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ChartEvent, OnChart } from '@/components/stage/chart'
import { isCalm } from '@/components/stage/chart/calm'
import { candlesQuery } from '@/lib/client/candles'
import type { FirstPast } from '@/lib/client/first'
import { useAgain } from './again'
import { monthOf, sumOf } from './month'
import { LANDS } from './useWound'

/** From the close, in milliseconds. Its strand has landed by then, and you've read what it made. */
const BEGINS = LANDS + 2_000
/** They're all counted by now, whether or not anyone saw them drawn: a tab in the background draws nothing. */
const LATEST = 8_000

/**
 * What trading that way did on the last 30 days, for someone whose trade was practice money. The chart opens out from the
 * one trade to all of them, on the candles they were on, and the page counts along. `of`: the trade that has just closed.
 * When those prices can't be had, the page simply stays with the trade. Back from another page they're all there at once.
 */
export function useMonth({ of, past, market }: { of: string | null; past: FirstPast | null; market: string }) {
  // Asked for as soon as it closes, so the chart has them when it opens out.
  const candles = useQuery({ ...candlesQuery(market, '4h'), enabled: of != null })
  const again = useAgain(of)
  const [due, setDue] = useState<string | null>(null)
  useEffect(() => {
    if (!of) return
    const t = setTimeout(() => setDue(of), isCalm() ? 2_000 : BEGINS)
    return () => clearTimeout(t)
  }, [of])
  const on = of != null && (again || due === of) && past != null && !candles.isPlaceholderData && !!candles.data?.length

  const row = useMemo(() => (on ? monthOf(past).map(t => (again ? { ...t, came: true } : t)) : NONE), [on, past, again])
  const [drawn, setDrawn] = useState<{ of: string | null; n: number }>({ of: null, n: 0 })
  const n = again ? Infinity : drawn.of === of ? drawn.n : 0
  useEffect(() => {
    if (!on) return
    const t = setTimeout(() => setDrawn({ of, n: Infinity }), row.length ? LATEST : 1_200)
    return () => clearTimeout(t)
  }, [on, of, row.length])
  return {
    on,
    sum: on ? sumOf(past, row, n) : null,
    /** They're all there. */
    all: on && (again || drawn.of === of) && n >= row.length,
    /** What the stage shows of it. */
    scene: on ? { place: 'answer' as const, tf: '4h' as const, candles: candles.data, others: row } : null,
    /** What the chart says as it draws them. */
    heard: useCallback((e: ChartEvent) => void (e.what === 'drawn' && setDrawn(was => (was.of === of && was.n >= e.n ? was : { of, n: e.n }))), [of]),
  }
}
export type Month = ReturnType<typeof useMonth>
const NONE: OnChart[] = []

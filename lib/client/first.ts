'use client'

import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { answersFrom } from '@/lib/course/first'
import { FIRST_EMPTY, FirstRun, type FirstMarket } from '@/lib/course/firstrun'
import { hasLessons } from '@/lib/course/start'
import type { EditRun } from './agent'
import { candlesQuery } from './candles'
import { failed } from './failed'
import { earlier, keep, showKept } from './kept'
import { useMatched } from './matched'
import { post } from './hooks'
import { useStart } from './start'

/**
 * A visitor's first minute on the page (lib/course/firstrun.ts): yesterday's real prices, practice money, no wallet.
 * One run for the tab, so it survives going from page to page. Your closed trades are kept in this browser (./kept.ts); what they
 * say is kept as Start here's answers, so a wallet connected later starts with an agent that practises your way.
 *
 * The page's own frame loop calls `first.step(ms)`; a canvas reads `first.now` as it draws.
 */
export const first = new FirstRun()
first.subscribe(() => showKept(first.now.trades))

/** What your way did on the last 30 days of its market, after fees, with every trade. */
export type FirstPast = EditRun & { marginUsd: number; leverage: number }

/** The run as it is, what your trades say, and what trading that way did on the last 30 days. `on`: it's needed here. */
export function useFirst(market: FirstMarket | null, on = true) {
  const now = useSyncExternalStore(first.subscribe, () => first.now, () => FIRST_EMPTY)
  const id = market?.id ?? ''
  const need = on && market != null
  // The day's prices are read once: a chart that's being traded doesn't change under you.
  const once = { enabled: need, refetchOnMount: false, refetchOnReconnect: false } as const
  const matched = useMatched()
  const m5 = useQuery({ ...candlesQuery(id, '5m', matched), ...once })
  const m15 = useQuery({ ...candlesQuery(id, '15m', matched), ...once })
  const h1 = useQuery({ ...candlesQuery(id, '1h', matched), ...once })
  useEffect(() => {
    if (!need) return
    first.show(market.symbol)
    // Candles kept from earlier in this tab draw a chart at once, but the day waits for the newest ones.
    if (m5.isPlaceholderData || !m5.data?.length || !m15.data?.length || !h1.data?.length) return
    first.load(market, { m5: m5.data, m15: m15.data, h1: h1.data }, earlier())
  }, [need, id, m5.data, m5.isPlaceholderData, m15.data, h1.data]) // eslint-disable-line react-hooks/exhaustive-deps

  // What they say goes where Start here keeps its answers, unless you answered those yourself.
  const { trades } = now
  const answers = useMemo(() => answersFrom(trades), [trades])
  const start = useStart()
  useEffect(() => {
    if (!on || !trades.length) return
    keep(trades)
    if (start.step === 0) start.answer(answers)
  }, [on, answers]) // eslint-disable-line react-hooks/exhaustive-deps

  const last = trades[trades.length - 1]?.symbol ?? null
  const past = useQuery({
    queryKey: ['first-past', last, JSON.stringify(answers)],
    queryFn: async () => (await post<{ run: FirstPast | null }>('/api/try', { answers, market: `pac-${last}` })).run,
    enabled: on && last != null && hasLessons(answers),
    staleTime: Infinity,
    retry: 1,
  })

  return { now, first, answers, past, failed: need && now.market == null && [m5, m15, h1].some(failed) }
}
export type FirstHook = ReturnType<typeof useFirst>

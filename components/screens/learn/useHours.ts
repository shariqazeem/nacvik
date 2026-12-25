'use client'

import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import { useMemo } from 'react'
import { failed } from '@/lib/client/failed'
import { reach } from '@/lib/client/hooks'
import type { Candle } from '@/lib/markets/types'
import { dayStart, hoursOf, stretches, type Hours } from './hours'

const NONE: Hours[] = []
const together = (all: UseQueryResult<Candle[]>[]) => ({
  /** All of it, or nothing: half of the days would count wrong. */
  candles: all.every(q => q.data) ? all.flatMap(q => q.data!) : null,
  lost: all.some(failed),
})

/** A market's last thirty whole days, hour by hour. They're over, so they're asked for once a day. `null` until they're here. */
export function useHours(marketId: string): { days: Hours[] | null; failed: boolean } {
  const now = Date.now()
  const today = dayStart(now)
  const { candles, lost } = useQueries({
    queries: stretches(now).map(([from, to]) => ({
      queryKey: ['hours', marketId, from],
      enabled: marketId.startsWith('pac-'),
      queryFn: async (): Promise<Candle[]> => {
        const r = await reach(`/api/candles?id=${encodeURIComponent(marketId)}&tf=1h&from=${from}&to=${to}`)
        if (!r.ok) throw new Error('No candles')
        return ((await r.json()) as { candles: Candle[] }).candles
      },
      staleTime: Infinity,
      gcTime: 30 * 60_000,
      retry: 2,
      retryDelay: (n: number) => 2000 * 2 ** n,
      refetchInterval: (q: { state: { status: string } }) => (q.state.status === 'error' ? 15_000 : (false as const)),
    })),
    combine: together,
  })
  // Asked anew when the day turns, and not on every render.
  const days = useMemo(() => (candles ? hoursOf(candles, today) : null), [candles, today])
  return { days: days?.length === 0 ? NONE : days, failed: lost }
}

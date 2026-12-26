'use client'

import { useQuery } from '@tanstack/react-query'
import { reach } from '@/lib/client/hooks'
import { dayStart, FEW, type Day } from '@/lib/markets/days'

/**
 * A market's last thirty whole days, hour by hour, once something needs them (`on`). They're over, so they're asked for once a
 * day. `null` until they're here, and for a market with too few of them to say anything.
 */
export function usePastDays(marketId: string, on: boolean): Day[] | null {
  const { data } = useQuery({
    queryKey: ['past-days', marketId, dayStart(Date.now())],
    enabled: on && marketId.startsWith('pac-'),
    queryFn: async (): Promise<Day[]> => {
      const r = await reach(`/api/days?id=${encodeURIComponent(marketId)}`, undefined, 20_000)
      if (!r.ok) throw new Error('No days')
      return ((await r.json()) as { days: Day[] }).days
    },
    staleTime: Infinity,
    gcTime: 60 * 60_000,
    retry: 2,
    retryDelay: n => 2_000 * 2 ** n,
  })
  return data && data.length >= FEW ? data : null
}

'use client'

import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { Candle, Tf } from '@/lib/markets/types'
import { exampleClose, type ExampleClose } from '@/lib/client/example-close'
import { limit } from '@/lib/client/limit'

/** A market's candles, read once for the example: it stays the same while you look at it. */
function useOnce(id: string | null, tf: Tf) {
  return useQuery({
    queryKey: ['example-close', id, tf],
    queryFn: async () => {
      const r = await fetch(`/api/candles?id=${encodeURIComponent(id!)}&tf=${tf}`, { signal: limit(12_000) })
      if (!r.ok) throw new Error('No candles')
      return ((await r.json()) as { candles: Candle[] }).candles
    },
    enabled: id != null,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: 2,
  })
}

/**
 * The example close for this market (?demo=closed), from its real candles: null while they load, when it is
 * off, or when the market has too little history.
 */
export function useExampleClose(o: { on: boolean; marketId: string; symbol: string; feeRate: number; funding: number | null }): ExampleClose | null {
  const id = o.on ? o.marketId : null
  const m5 = useOnce(id, '5m')
  const m15 = useOnce(id, '15m')
  const h1 = useOnce(id, '1h')
  // "Now" is when the five-minute candles were read, so the candle that was still forming then is never taken for a close.
  const at = m5.dataUpdatedAt
  return useMemo(
    () => (o.on && m5.data && m15.data && h1.data ? exampleClose({ marketId: o.marketId, symbol: o.symbol, m5: m5.data, m15: m15.data, h1: h1.data, feeRate: o.feeRate, funding: o.funding, now: at }) : null),
    [o.on, o.marketId, o.symbol, m5.data, m15.data, h1.data, o.feeRate, o.funding, at],
  )
}

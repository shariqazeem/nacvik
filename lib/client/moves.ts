'use client'

import { useQuery } from '@tanstack/react-query'
import type { Moves } from '@/lib/markets/moves'
import { limit } from './limit'

/**
 * How far a market moves in a normal day, a rough one and its worst, from a year of CoinGecko's daily closes
 * (app/api/moves). One answer kept for every screen that asks. Null until it's known, and for a market CoinGecko has no history of.
 */
export const useMoves = (symbol: string | null): Moves | null => useMovesOf(symbol).moves

/** The same, and whether the answer is still on its way: a page that has another way to say it waits for this one. */
export function useMovesOf(symbol: string | null): { moves: Moves | null; asking: boolean } {
  const q = useQuery({
    queryKey: ['moves', symbol],
    queryFn: async () => {
      const r = await fetch(`/api/moves?symbol=${encodeURIComponent(symbol!)}`, { signal: limit(15_000) })
      if (!r.ok) throw new Error('No moves')
      return (await r.json()) as { none?: true; error?: true } & Partial<Moves>
    },
    staleTime: 3_600_000,
    gcTime: 6 * 3_600_000,
    retry: 1,
    enabled: !!symbol,
  })
  const m = q.data
  return { moves: m && !m.none && !m.error && m.normal != null ? (m as Moves) : null, asking: q.isPending }
}

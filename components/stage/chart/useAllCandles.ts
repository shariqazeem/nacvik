'use client'

import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCandles } from '@/lib/client/candles'
import { reach } from '@/lib/client/hooks'
import type { Candle, Tf } from '@/lib/markets/types'
import { join } from './camera'

type Block = { from: number; to: number }
/** An answer didn't come. It's asked for again by itself, and until one comes that stays true: a new try isn't an answer. */
const missed = (q: Pick<UseQueryResult<Candle[]>, 'data' | 'failureCount' | 'errorUpdateCount'>) => !q.data && (q.failureCount > 0 || q.errorUpdateCount > 0)
/** Not more often than this, so a fast flick back doesn't spend the exchange's answers for everyone, in milliseconds. */
const APART = 1200

/** The blocks as one list, oldest first, and how they're doing. */
const together = (all: UseQueryResult<Candle[]>[]) => ({
  list: all.reduce<Candle[]>((sum, q) => (q.data ? join(q.data, sum) : sum), []),
  loading: all.some(q => q.isFetching && !q.data),
  silent: all.some(missed),
  /** The oldest block came back without a candle: this is where the market starts. */
  starts: all.length > 0 && all[all.length - 1].data?.length === 0,
})

/**
 * A market's candles as far back as you've gone: the newest ones, and older ones when the chart asks for them (its
 * `older` event). `older`: what to say where they end, for as long as there's something to say.
 */
export function useAllCandles(market: string, tf: Tf) {
  const now = useCandles(market, tf, 30_000, true)
  const key = `${market} ${tf}`
  const [asked, setAsked] = useState<{ key: string; blocks: Block[] }>({ key, blocks: [] })
  const blocks = asked.key === key ? asked.blocks : NONE
  const past = useQueries({
    queries: blocks.map(b => ({
      queryKey: ['venue-candles', market, tf, 'from', b.from],
      queryFn: async (): Promise<Candle[]> => {
        const r = await reach(`/api/candles?id=${encodeURIComponent(market)}&tf=${tf}&from=${b.from}&to=${b.to}`)
        if (!r.ok) throw new Error('No candles')
        return ((await r.json()) as { candles: Candle[] }).candles
      },
      // They're over: they never change. The one that reaches the newest candles only fills what was missing.
      staleTime: Infinity,
      gcTime: 10 * 60_000,
      retry: 2,
      retryDelay: (n: number) => 2000 * 2 ** n,
      refetchInterval: (q: { state: { status: string } }) => (q.state.status === 'error' ? 15_000 : (false as const)),
    })),
    combine: together,
  })

  const last = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), [key])
  /** The chart needs these: one stretch at a time. */
  const ask = useCallback(
    (from: number, to: number) => {
      if (!market.startsWith('pac-')) return
      const go = () => {
        last.current = Date.now()
        setAsked(a => (a.key !== key ? { key, blocks: [{ from, to }] } : a.blocks.some(b => b.from === from) ? a : { key, blocks: [...a.blocks, { from, to }] }))
      }
      if (timer.current) clearTimeout(timer.current)
      const wait = last.current + APART - Date.now()
      if (wait > 0) timer.current = setTimeout(go, wait)
      else go()
    },
    [market, key],
  )
  // The newest candles only ever cover so far back. What they leave behind stays, so no gap opens while you watch.
  const kept = useRef<{ key: string; list: Candle[] }>({ key, list: [] })
  const candles = useMemo(() => {
    if (!now.data?.length) return null
    const list = join(past.list, kept.current.key === key ? join(kept.current.list, now.data) : now.data)
    kept.current = { key, list }
    return list
  }, [now.data, past.list, key])
  const older = past.silent ? 'Older candles didn’t load. Trying again' : past.loading ? 'Loading older candles' : past.starts ? 'Nothing before this' : null
  return { candles, older, ask, silent: missed(now) }
}
const NONE: Block[] = []

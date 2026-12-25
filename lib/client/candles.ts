'use client'

import { useQuery } from '@tanstack/react-query'
import { TF_MS, type Candle, type Tf } from '@/lib/markets/types'
import { useMatched } from './matched'
import { limit } from './limit'

/** The last good candles for each market and size, kept for this tab so a slow answer never empties the chart. */
const kept = new Map<string, Candle[]>()
const keptKey = (market: string, tf: Tf) => `nv-candles:${market}:${tf}`
function lastGood(market: string, tf: Tf): Candle[] | undefined {
  const k = keptKey(market, tf)
  const m = kept.get(k)
  if (m) return m
  if (typeof window === 'undefined') return undefined
  try {
    const raw = window.sessionStorage.getItem(k)
    if (!raw) return undefined
    const list = JSON.parse(raw) as Candle[]
    if (Array.isArray(list) && list.length) return kept.set(k, list), list
  } catch {}
  return undefined
}
function keep(market: string, tf: Tf, list: Candle[]) {
  const k = keptKey(market, tf)
  kept.set(k, list)
  try {
    window.sessionStorage.setItem(k, JSON.stringify(list))
  } catch {}
}

/**
 * One request per market and candle size: the 500 candles a chart you can move back in time needs. Every screen
 * that wants the last 160 reads the same answer, so opening a market asks Pacifica once, not once per screen.
 * `matched`: useMatched(), where it's asked for while a page arrives; this tab's kept candles come after that.
 */
export function candlesQuery(market: string, tf: Tf, matched = true) {
  return {
    queryKey: ['venue-candles', market, tf],
    queryFn: async (): Promise<Candle[]> => {
      try {
        const r = await fetch(`/api/candles?id=${encodeURIComponent(market)}&tf=${tf}&all=1`, { signal: limit(12_000) })
        if (!r.ok) throw new Error('No candles')
        const list = ((await r.json()) as { candles: Candle[] }).candles.slice(-500)
        if (list.length) keep(market, tf, list)
        return list
      } catch (e) {
        // The venue didn't answer: keep drawing the last candles and ask again quietly.
        const last = lastGood(market, tf)
        if (last) return last
        throw e
      }
    },
    placeholderData: matched ? () => lastGood(market, tf) : undefined,
    // One upstream failure is at most four requests: now, then 1 s, 3 s and 9 s later.
    retry: 3,
    retryDelay: (n: number) => 1000 * 3 ** n,
    staleTime: 20_000,
  }
}

const last160 = (list: Candle[]) => list.slice(-160)
/** When to ask again: every `ms`, and a moment after the next candle has begun, so it opens on the chart when it does on the exchange. */
const nextLook = (tf: Tf, ms: number) => Math.min(ms, TF_MS[tf] - (Date.now() % TF_MS[tf]) + 3_500)

/** `deep`: all 500 candles, for a chart you can move back in time; otherwise the last 160. */
export function useCandles(market: string, tf: Tf, refreshMs = 30_000, deep = false) {
  return useQuery({
    ...candlesQuery(market, tf, useMatched()),
    select: deep ? undefined : last160,
    // A market with nothing drawn yet asks again every 3 s until it has candles.
    refetchInterval: q => (q.state.status === 'error' ? (q.state.data?.length ? 30_000 : 3_000) : nextLook(tf, refreshMs)),
  })
}

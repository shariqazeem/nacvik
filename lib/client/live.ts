import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { TF_MS, type Candle, type Tf } from '@/lib/markets/types'
import type { Prices } from './hooks'

/**
 * The market on the chart moves about once a second: its newest candle comes by itself (app/api/live), and the candle's
 * close is the price. While it does nothing is asked for; when it stops, the page asks again as it does for every other market.
 */

const said = new Map<string, number>()
const ears = new Set<() => void>()
const hear = (fn: () => void) => (ears.add(fn), () => void ears.delete(fn))
function say(market: string, price: number | null) {
  if ((said.get(market) ?? null) === price) return
  if (price == null) said.delete(market)
  else said.set(market, price)
  ears.forEach(fn => fn())
}
/** This long without a word and it isn't live any more. */
const SILENT = 8_000
/** The server turned it down: too many at once. */
const TURNED_DOWN = 60_000

/** The prices the page asked for, with the one that comes by itself in its place. */
export function withLive(prices: Prices | undefined, market: string, price: number | null): Prices | undefined {
  const was = prices?.[market]
  if (price == null || was?.price === price) return prices
  // A day ago it stood where it stood: how far it has gone moves with it.
  const then = was?.change24h != null && was.change24h > -1 ? was.price / (1 + was.change24h) : null
  return { ...prices, [market]: { price, change24h: then ? price / then - 1 : null, funding: was?.funding ?? null } }
}
export function useWithLive(prices: Prices | undefined, market: string): Prices | undefined {
  const price = useSyncExternalStore(hear, () => said.get(market) ?? null, () => null)
  return useMemo(() => withLive(prices, market, price), [prices, market, price])
}

/** Candles with the newest one as it is now. null: there are some between them that nobody has here. */
export function withNewest(list: Candle[], c: Candle, ms: number): Candle[] | null {
  let i = list.length - 1
  if (i < 0) return list
  if (c.ts === list[i].ts + ms) return [...list, c]
  if (c.ts > list[i].ts) return null
  while (i > 0 && list[i].ts > c.ts) i--
  const was = list[i]
  if (was.ts !== c.ts || (was.c === c.c && was.v === c.v && was.h === c.h && was.l === c.l && was.o === c.o)) return list
  return [...list.slice(0, i), c, ...list.slice(i + 1)]
}

/** Keeps the chart of this market and size live, while the page is in front. */
export function useLive(market: string, tf: Tf) {
  const qc = useQueryClient()
  useEffect(() => {
    if (!market.startsWith('pac-') || typeof EventSource !== 'function') return
    const queryKey = ['venue-candles', market, tf]
    let es: EventSource | null = null
    let quiet: ReturnType<typeof setTimeout> | undefined
    let again: ReturnType<typeof setTimeout> | undefined
    let asked = 0
    let newest = 0
    const shut = () => {
      es?.close()
      es = null
      clearTimeout(quiet)
      clearTimeout(again)
      say(market, null)
    }
    const open = () => {
      if (es || document.visibilityState === 'hidden') return
      const now = (es = new EventSource(`/api/live?id=${encodeURIComponent(market)}&tf=${tf}`))
      now.onmessage = e => {
        const [ts, o, h, l, c, v] = JSON.parse(e.data) as number[]
        if (!(c > 0)) return
        clearTimeout(quiet)
        quiet = setTimeout(() => say(market, null), SILENT)
        // The last word on a candle that's over comes a moment after its end, and isn't the price any more.
        if (ts >= newest) say(market, c)
        newest = Math.max(newest, ts)
        const list = qc.getQueryData<Candle[]>(queryKey)
        const next = list?.length ? withNewest(list, { ts, o, h, l, c, v }, TF_MS[tf]) : list
        if (next && next !== list) qc.setQueryData(queryKey, next)
        // Away for a while: what came in between is asked for, once.
        if (next === null && Date.now() - asked > 5_000) {
          asked = Date.now()
          void qc.invalidateQueries({ queryKey, exact: true })
        }
      }
      now.onerror = () => {
        say(market, null)
        // One that broke comes back by itself; one that was turned down doesn't.
        if (now.readyState !== EventSource.CLOSED) return
        es = null
        again = setTimeout(open, TURNED_DOWN)
      }
    }
    const see = () => (document.visibilityState === 'hidden' ? shut() : open())
    open()
    document.addEventListener('visibilitychange', see)
    return () => {
      document.removeEventListener('visibilitychange', see)
      shut()
    }
  }, [qc, market, tf])
}

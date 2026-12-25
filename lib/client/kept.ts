'use client'

import { useMemo, useSyncExternalStore } from 'react'
import type { FirstTrade } from '@/lib/course/first'
import { cleanTrades } from '@/lib/course/kept'
import { useMatched } from './matched'

/**
 * A visitor's closed practice trades, kept in this browser. The day they're made on (./first.ts) tells here what this
 * visit's are, so a page that only shows them doesn't load the day.
 */
const KEY = 'nacvik.first.v1'
const NONE: FirstTrade[] = []
let now = NONE
const subs = new Set<() => void>()
const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f))

/** From a visit before this one. */
export function earlier(): FirstTrade[] {
  try {
    return cleanTrades(JSON.parse(localStorage.getItem(KEY) ?? 'null'))
  } catch {
    return []
  }
}

export function keep(trades: FirstTrade[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(trades))
  } catch {
    // Private mode: kept for this visit.
  }
}

/** This visit's, as they stand. */
export function showKept(trades: FirstTrade[]) {
  if (trades === now) return
  now = trades
  for (const f of subs) f()
}

/** Your closed ones, oldest first, on a page that has no day running: from this visit, or kept in this browser before it. Null until it's known. */
export function useKept(): FirstTrade[] | null {
  const trades = useSyncExternalStore(subscribe, () => now, () => NONE)
  const matched = useMatched()
  return useMemo(() => (trades.length ? trades : matched ? earlier() : null), [trades, matched])
}

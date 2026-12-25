'use client'

import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react'
import type { RingIn } from '@/components/stage'

/**
 * Your past trades, counted as they're read: the step says how many (Read.tsx), and with each one more steps onto the line
 * and winds into the ring (components/stage/useRing.ts). How far the count is, from 0 to 1; null when nobody's counting.
 */
let now: number | null | undefined
/** It's about to begin: nothing's shown of it yet. */
let soon = false
const subs = new Set<() => void>()
const told = () => subs.forEach(f => f())
const put = (x: number | null | undefined) => {
  if (x === now) return
  now = x
  told()
}

/** The step that counts them. */
export function useCounts(share: number | null) {
  useLayoutEffect(() => put(share), [share])
  useEffect(() => () => put(undefined), [])
}
/** The column, from the moment you've signed until that step is here. */
export function useSoon(is: boolean) {
  useLayoutEffect(() => {
    if (soon === is) return
    soon = is
    told()
  }, [is])
}

const useCounted = () =>
  useSyncExternalStore(
    f => {
      subs.add(f)
      return () => void subs.delete(f)
    },
    () => (now === undefined ? (soon ? 0 : null) : now),
    () => null,
  )

/** The ring with only the trades that have been counted. What's on it stays on it: more may be found that are older. */
const shown = new Set<string | number>()
export function useWinding(ring: RingIn | null): RingIn | null {
  const share = useCounted()
  if (share == null || !ring) {
    if (share == null) shown.clear()
    return ring
  }
  const yours = ring.loops.filter(l => l.by === 'you')
  const most = Math.ceil(yours.length * share)
  for (const l of yours) if (shown.size < most) shown.add(l.id)
  return { ...ring, loops: ring.loops.filter(l => l.by !== 'you' || shown.has(l.id)) }
}

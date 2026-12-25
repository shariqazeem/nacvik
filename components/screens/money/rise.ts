'use client'

import { useEffect, useState } from 'react'
import { isCalm } from '@/components/stage/chart/calm'

/** About how long it takes in all, in milliseconds. */
const ALL = 3400

/**
 * A count that runs up to where it should be, one at a time if there are few: slow at first, so you see what it counts,
 * fast through the middle, and slow again into the last. `lead`: how long it waits before the first.
 */
export function useRise(to: number, lead = 0) {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (n === to) return
    if (n > to || isCalm()) return setN(to)
    const t = setTimeout(() => setN(x => Math.min(to, x + stepOf(to))), (n ? 0 : lead) + waitOf(n, to))
    return () => clearTimeout(t)
  }, [n, to, lead])
  return n
}

/** So many at a time. */
export const stepOf = (to: number) => Math.max(1, Math.ceil(to / 80))
/** How long the next one takes. */
export function waitOf(n: number, to: number) {
  const pace = 0.5 + 1.5 * (2 * (n / to) - 1) ** 2
  return Math.min(420, Math.max(34, (ALL / to) * stepOf(to) * pace))
}

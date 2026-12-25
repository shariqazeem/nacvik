'use client'

import { useEffect, useMemo } from 'react'

/** The trades whose After you've left already, in this tab. */
const left = new Set<string>()

/**
 * After comes in once: its strand flies, its words follow, and the 30 days are counted in front of you. When you come back
 * to it, from playing the trade back or from any other page, all of that is simply there. `key`: the trade it's about.
 */
export function useAgain(key: string | null): boolean {
  useEffect(() => (key == null ? undefined : () => void left.add(key)), [key])
  return useMemo(() => key != null && left.has(key), [key])
}

const levels = new Map<string, number[]>()
/** The levels as they stood when a trade closed. They go on with the price, and what your agent learned from it doesn't. */
export function useThen(key: string | null, now: number[]): number[] {
  useEffect(() => {
    if (key != null && now.length && !levels.has(key)) levels.set(key, now)
  }, [key, now])
  return (key != null && levels.get(key)) || now
}

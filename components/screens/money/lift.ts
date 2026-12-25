'use client'

import { useEffect, useSyncExternalStore } from 'react'

/**
 * The amount being typed, or just sent: over 0 on its way in, under 0 on its way out. The step says it, and the picture
 * behind it moves with it (components/screens/account/wire.ts).
 */
let now = 0
const subs = new Set<() => void>()
const put = (x: number) => {
  if (x === now) return
  now = x
  subs.forEach(f => f())
}

export function useLifts(amount: number) {
  useEffect(() => put(Number.isFinite(amount) ? amount : 0), [amount])
  useEffect(() => () => put(0), [])
}

export const useLift = () =>
  useSyncExternalStore(
    f => {
      subs.add(f)
      return () => void subs.delete(f)
    },
    () => now,
    () => 0,
  )

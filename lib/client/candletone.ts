'use client'

import { useSyncExternalStore } from 'react'

/** Hollow and solid candles in ink, or red and green ones, as you choose. Kept on this device, under the key it always had. */
export type CandleTone = 'ink' | 'colour'
const KEY = 'nacvik:candles'
const subs = new Set<() => void>()

const read = (): CandleTone => {
  try {
    return localStorage.getItem(KEY) === 'colour' ? 'colour' : 'ink'
  } catch {
    return 'ink'
  }
}

export function setCandleTone(t: CandleTone) {
  try {
    localStorage.setItem(KEY, t)
  } catch {}
  for (const f of subs) f()
}

const subscribe = (f: () => void) => {
  subs.add(f)
  window.addEventListener('storage', f)
  return () => {
    subs.delete(f)
    window.removeEventListener('storage', f)
  }
}

export const useCandleTone = (): CandleTone => useSyncExternalStore(subscribe, read, () => 'ink')

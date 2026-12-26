'use client'

import { useSyncExternalStore } from 'react'
import type { Study } from '@/components/stage/chart'
import { read } from './studies'

/** Your indicators, kept in this browser: no wallet, no account, the same in every tab and on every market. */

const KEY = 'nacvik:studies'
const NONE: Study[] = []
const subs = new Set<() => void>()
let had: string | null | undefined
let list: Study[] = NONE
/** A browser that keeps nothing: they last as long as this page. */
let alone = false

function now(): Study[] {
  if (alone) return list
  try {
    const raw = localStorage.getItem(KEY)
    if (raw !== had) {
      had = raw
      list = raw ? read(raw) : NONE
    }
  } catch {
    alone = true
  }
  return list
}
const listen = (fn: () => void) => {
  subs.add(fn)
  window.addEventListener('storage', fn)
  return () => {
    subs.delete(fn)
    window.removeEventListener('storage', fn)
  }
}

export const useStudies = () => useSyncExternalStore(listen, now, () => NONE)
export function setStudies(change: (was: Study[]) => Study[]) {
  const next = change(now())
  if (next === list) return
  list = next
  try {
    had = JSON.stringify(next)
    localStorage.setItem(KEY, had)
  } catch {
    alone = true
  }
  subs.forEach(f => f())
}

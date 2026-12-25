'use client'

import { useSyncExternalStore } from 'react'

/** Yes or no, kept on this device: the same in every tab. `before`: until it's set. `served`: what a server says, which can't know. */
function kept(key: string, before: boolean, served = before): [use: () => boolean, set: (on: boolean) => void] {
  const subs = new Set<() => void>()
  const now = () => {
    try {
      const v = localStorage.getItem(key)
      return v == null ? before : v === 'on'
    } catch {
      return before
    }
  }
  const listen = (fn: () => void) => {
    subs.add(fn)
    window.addEventListener('storage', fn)
    return () => {
      subs.delete(fn)
      window.removeEventListener('storage', fn)
    }
  }
  return [
    () => useSyncExternalStore(listen, now, () => served),
    on => {
      try {
        localStorage.setItem(key, on ? 'on' : 'off')
      } catch {
        // Private mode: it's as it was.
      }
      subs.forEach(f => f())
    },
  ]
}

/** Its levels on or off, so you can read the bare chart with your own eye. The old chart kept it in the same place. */
export const [useLevelsShown, setLevelsShown] = kept('nacvik:levels', true)
/** The list of markets stays open beside the chart. */
export const [useListKept, setListKept] = kept('nacvik:list', false)
/** You've pulled the dot once, so nobody has to show you any more. */
export const [usePulled, setPulled] = kept('nacvik:pulled', false, true)

/** Whether the window is so, and hears when that changes. The server says no. */
const fits = (query: string) => {
  const on = (fn: () => void) => {
    const m = window.matchMedia(query)
    m.addEventListener('change', fn)
    return () => m.removeEventListener('change', fn)
  }
  return () => useSyncExternalStore(on, () => window.matchMedia(query).matches, () => false)
}
/** There's room beside the chart for a list. The same width as in trade.css. */
export const useWide = fits('(min-width: 1280px)')
/** A phone, as in app/nacvik.css: the words are under the chart, and each line of them is a line less of it. */
export const usePhone = fits('(max-width: 759.98px)')

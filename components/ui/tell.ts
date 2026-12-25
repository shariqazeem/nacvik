'use client'

import { useSyncExternalStore } from 'react'

/**
 * One line at the top of the screen, for what isn't about the thing you're looking at: an address copied, a trade that
 * closed elsewhere. What a button did is said beside the button. A new line takes the place of the one before it, and
 * leaves by itself. components/app/Notes.tsx draws it.
 */
export type Said = { n: number; words: string; kind: 'plain' | 'ok' | 'error'; gone: boolean }

let said: Said | null = null
let count = 0
let next: ReturnType<typeof setTimeout> | undefined
const subs = new Set<() => void>()
const put = (to: Said | null) => {
  said = to
  for (const fn of [...subs]) fn()
}
const on = (fn: () => void) => {
  subs.add(fn)
  return () => void subs.delete(fn)
}

export function tell(words: string, kind: Said['kind'] = 'plain') {
  clearTimeout(next)
  const it: Said = { n: ++count, words, kind, gone: false }
  put(it)
  // What went wrong stays longer. It fades (.said > .gone in app/nacvik.css), and then it's off the page.
  next = setTimeout(
    () => {
      put({ ...it, gone: true })
      next = setTimeout(() => put(null), 200)
    },
    kind === 'error' ? 6_000 : 3_200,
  )
}

/** What's being said now. */
export const useSaid = () => useSyncExternalStore(on, () => said, () => null)

/** What went wrong, in the words it came with. */
export const wrong = (e: unknown) => (e instanceof Error && e.message ? e.message : 'That didn’t go through. Try again.')

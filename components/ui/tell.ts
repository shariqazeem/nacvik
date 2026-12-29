'use client'

import { useSyncExternalStore } from 'react'

/**
 * One line at the top of the screen, for what isn't about the thing you're looking at: an address copied, a trade that
 * closed elsewhere. What a button did is said beside the button. It leaves by itself. components/app/Notes.tsx draws it.
 *
 * `tell` is the answer to something you did, and takes the place of the line before it. `news` is what nobody asked for just
 * now, like an order of yours that filled: it waits until nothing else is being said, and none of it is lost.
 */
export type Said = { n: number; words: string; kind: 'plain' | 'ok' | 'error'; gone: boolean }
type Line = Pick<Said, 'words' | 'kind'>

let said: Said | null = null
let count = 0
let next: ReturnType<typeof setTimeout> | undefined
/** News that waits for its turn, and since when some is being said (ms); null while it's something else, or nothing. */
let waiting: Line[] = []
let since: number | null = null
const subs = new Set<() => void>()
const put = (to: Said | null) => {
  said = to
  for (const fn of [...subs]) fn()
}
const on = (fn: () => void) => {
  subs.add(fn)
  return () => void subs.delete(fn)
}

/** How long it takes to read, and never less than it takes to notice. What went wrong stays longer. */
const stays = (words: string, kind: Said['kind']) => Math.max(kind === 'error' ? 6_000 : 3_200, 1_200 + words.length * 45)
/** Nobody has read a line that stood there for less than half of that (ms). */
const glance = (l: Line) => stays(l.words, l.kind) / 2

function say({ words, kind }: Line, isNews: boolean) {
  clearTimeout(next)
  since = isNews ? Date.now() : null
  const it: Said = { n: ++count, words, kind, gone: false }
  put(it)
  // It fades (.said > .gone in app/nacvik.css), and then it's off the page.
  next = setTimeout(
    () => {
      put({ ...it, gone: true })
      next = setTimeout(() => {
        put(null)
        turn()
      }, 200)
    },
    stays(words, kind),
  )
}
const turn = () => {
  const [first, ...rest] = waiting
  waiting = rest
  if (first) say(first, true)
}

export function tell(words: string, kind: Said['kind'] = 'plain') {
  // News that had only just come up is said again after it.
  if (said && !said.gone && since != null && Date.now() - since < glance(said)) waiting = [said, ...waiting]
  say({ words, kind }, false)
}
export function news(words: string, kind: Said['kind'] = 'plain') {
  waiting = [...waiting, { words, kind }]
  if (!said) turn()
}
/** Somebody else is here now: news of the last account isn't theirs. */
export function hush() {
  waiting = []
  if (since == null || !said) return
  clearTimeout(next)
  since = null
  put(null)
}

/** What's being said now. */
export const saidNow = () => said
export const useSaid = () => useSyncExternalStore(on, saidNow, () => null)

/** What went wrong, in the words it came with. */
export const wrong = (e: unknown) => (e instanceof Error && e.message ? e.message : 'That didn’t go through. Try again.')

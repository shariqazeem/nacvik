'use client'

import { useEffect, useLayoutEffect, useRef } from 'react'

/**
 * Back closes what's open over the page (one thing to do in the column, the phone's menu, the market list) before it
 * leaves the page: a phone's back gesture means "away with this". What's open has one entry in the browser's history, and
 * it goes when you close it yourself, so Back never has to be pressed twice.
 *
 * There's one history, so there's one count of what's open, whoever opened it: a page's own market list, mounted later than
 * the frame, once took the column's entry for one that was left over, and went back on it.
 */
const ours = () => Boolean((window.history.state as { nvOpen?: true } | null)?.nvOpen)
/** (Next keeps its own page in the same state, so it's carried along.) */
const enter = () => window.history.pushState({ ...window.history.state, nvOpen: true }, '')

type Open = { shut: () => void }
const open = new Set<Open>()
/** We've asked for a step back ourselves, and the browser hasn't taken it yet. */
let leaving = false

/** The entry is there while something is open, and only then. */
function settle() {
  if (leaving) return // once that step has been taken
  if (open.size > 0) return void (!ours() && enter())
  if (!ours()) return
  leaving = true
  window.history.back()
}
function pop() {
  if (leaving) {
    leaving = false
    settle() // something else may have opened meanwhile
  } else if (!ours()) for (const it of [...open]) it.shut()
  else settle() // back from another page, to an entry with nothing open any more: straight on to the page itself
}

/**
 * A step inside the page, such as another market: an entry of its own, so Back undoes it. Chosen from something that lies
 * open over the page, it takes that entry's place, because what was open goes away with it.
 */
export function step(url: string) {
  if (ours()) window.history.replaceState(null, '', url)
  else window.history.pushState(null, '', url)
  setTimeout(settle) // something else may still be open
}

let using = 0
function use() {
  if (using++ === 0) {
    leaving = false
    window.addEventListener('popstate', pop)
  }
  return () => void (--using === 0 && window.removeEventListener('popstate', pop))
}

export function useBack(on: boolean, shut: () => void) {
  const it = useRef<Open>({ shut })
  useEffect(() => {
    it.current.shut = shut
  })
  useLayoutEffect(() => {
    if (on) open.add(it.current)
    else open.delete(it.current)
    settle()
  }, [on])
  // Gone with its page while it was open: the entry stays under the new page, and Back passes over it (above).
  useEffect(() => {
    const me = it.current
    const done = use()
    return () => {
      open.delete(me)
      done()
    }
  }, [])
}

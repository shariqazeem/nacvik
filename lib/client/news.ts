'use client'

import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import type { PositionView } from '@/lib/views'
import { useMe } from './hooks'
import { newsOf, type News } from './newsof'

/**
 * What happened since you last looked (./newsof.ts), for the line beside the ring. When you last looked is kept by
 * account in this browser: while the page is in view it's now, and it stays where it was once you leave or hide it. The
 * first visit counts from the moment it began, so nothing old is news.
 */

const KEY = 'nacvik.looked.v1'
/** Away for less than this isn't away. */
const AWAY_SEC = 60

type Kept = { of: string; left: number; seen: number }
type State = { of: string | null; since: number; seen: number }
let state: State = { of: null, since: 0, seen: 0 }
const subs = new Set<() => void>()
const now = () => Math.floor(Date.now() / 1000)
const NONE: PositionView[] = []

const keep = () => {
  if (!state.of) return
  try {
    localStorage.setItem(KEY, JSON.stringify({ of: state.of, left: now(), seen: state.seen } satisfies Kept))
  } catch {
    // Private mode: it holds for this visit.
  }
}
const set = (next: State) => {
  state = next
  keep()
  subs.forEach(f => f())
}
function begin(of: string) {
  if (state.of === of) return
  let was: Kept | null = null
  try {
    was = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Kept | null
  } catch {}
  const mine = was?.of === of && was.left > 0 ? was : null
  set({ of, since: mine?.left ?? now(), seen: mine?.seen ?? 0 })
}

let watching = 0
let stop = () => {}
function watch() {
  if (watching++) return
  let hid = document.hidden ? now() : 0
  const turn = () => {
    if (document.hidden) {
      hid = now()
      keep()
    } else {
      if (hid && now() - hid > AWAY_SEC) set({ ...state, since: hid })
      hid = 0
    }
  }
  const beat = setInterval(() => !document.hidden && keep(), 20_000)
  document.addEventListener('visibilitychange', turn)
  window.addEventListener('pagehide', keep)
  stop = () => {
    clearInterval(beat)
    document.removeEventListener('visibilitychange', turn)
    window.removeEventListener('pagehide', keep)
  }
}

/** `read`: what closed until now is no news any more. Call it when a trade that closed is on screen, or its line was tapped. */
export function useNews(): { news: News | null; read: () => void } {
  const me = useMe().data
  const mine = me && !me.guest ? me.wallet : null
  useEffect(() => {
    if (!mine) return
    begin(mine)
    watch()
    return () => {
      if (!--watching) stop()
    }
  }, [mine])
  const s = useSyncExternalStore(
    f => (subs.add(f), () => void subs.delete(f)),
    () => state,
    () => state,
  )
  const news = useMemo(() => (me && s.of === mine && mine ? newsOf({ yours: me.you.closed, real: me.agent.real.closed ?? NONE, practice: me.agent.closed }, s.since, s.seen) : null), [me, mine, s])
  const read = useCallback(() => set({ ...state, seen: now() }), [])
  return { news, read }
}

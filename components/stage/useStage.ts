'use client'

import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { Engine } from './stage'
import type { Scene } from './types'

/** The one stage. Nothing in it touches the page before it's mounted, so a server can have it too. */
export const stage = new Engine()

type Seat = { scene: Scene }
const seats: Seat[] = []
const heard = new Set<() => void>()
let now: Scene | null = null
let empty: ReturnType<typeof setTimeout> | null = null

function put() {
  const top = seats[seats.length - 1]?.scene
  if (empty) clearTimeout(empty)
  empty = null
  // Between two pages there's a moment without either: what stands there waits for the next one.
  if (top) show(top)
  else empty = setTimeout(() => show(null), 300)
}
function show(scene: Scene | null) {
  now = scene
  stage.show(scene)
  for (const fn of heard) fn()
}

/** What this page wants to see. Give it on every render: only what changed moves. One for a page; the page that came last has the stage. */
export function useStage(scene: Scene) {
  const seat = useRef<Seat>({ scene })
  useLayoutEffect(() => {
    const own = seat.current
    seats.push(own)
    return () => {
      seats.splice(seats.indexOf(own), 1)
      put()
    }
  }, [])
  useLayoutEffect(() => {
    seat.current.scene = scene
    put()
  })
}

/** Something of the scene that's on now, for the parts of the stage React draws. */
export function useScene<T>(pick: (s: Scene | null) => T): T {
  return useSyncExternalStore(
    fn => {
      heard.add(fn)
      return () => void heard.delete(fn)
    },
    () => pick(now),
    () => pick(null),
  )
}
/** The same, for whoever asks once. */
export const sceneNow = () => now

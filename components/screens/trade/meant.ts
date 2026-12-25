'use client'

import { useCallback, useLayoutEffect, useRef } from 'react'

/** A press of a finger, the mouse or a key: when it began, when it was last heard of, and whether it's still down. */
type Press = { began: number; heard: number; down: boolean }

/** A click comes this long after the last of its press at most (ms). */
const CLICK = 350
/** The keys that press a button. */
const PRESS = ['Enter', ' ']

/** When it happened, by the event's own clock: a busy page can hear of it a second later. */
function timeOf(e: Event | undefined): number {
  const now = performance.now()
  return e && e.timeStamp > 0 && e.timeStamp <= now + 50 && now - e.timeStamp < 30_000 ? e.timeStamp : now
}

/**
 * Hears every press on the page, and says when the one began that something happens by now. A key that's held down presses
 * its button again and again, and that's all one press. A screen reader's comes from neither a finger nor a key: it begins
 * when it happens.
 */
export function presses(on: EventTarget): (now?: Event) => number {
  let point: Press | null = null
  let key: Press | null = null
  const hear = (name: string, fn: (at: number, e: Event) => void) => on.addEventListener(name, e => fn(timeOf(e), e), true)
  hear('pointerdown', at => (point = { began: at, heard: at, down: true }))
  for (const name of ['pointerup', 'pointercancel']) hear(name, at => point && (point = { ...point, heard: at, down: false }))
  hear('keydown', (at, e) => {
    if (!PRESS.includes((e as KeyboardEvent).key)) return
    key = (e as KeyboardEvent).repeat && key ? { ...key, heard: at } : { began: at, heard: at, down: true }
  })
  hear('keyup', (at, e) => PRESS.includes((e as KeyboardEvent).key) && key && (key = { ...key, heard: at, down: false }))
  return now => {
    const at = timeOf(now)
    if (now?.type === 'click') {
      const from = (now as MouseEvent).detail ? point : key
      return from && at - from.heard < CLICK ? from.began : at
    }
    // No click: a hold has lasted long enough, and what holds it is still down.
    const held = [point, key].filter(p => p?.down).map(p => p!.began)
    return held.length ? Math.max(...held) : at
  }
}
const began = typeof window === 'undefined' ? () => 0 : presses(window)

/**
 * The main button is always in the same place, so a press can land on what it has just become: a second tap, or a finger
 * that was on its way when the trade closed by itself. Only one that began `ms` after its new meaning could be seen was
 * for that; less for a press that lasts, or that moves nothing. Ask before anything that moves money, or takes away what
 * someone hasn't read yet.
 *
 * `meaning`: what the button does, not its words. A figure in them can change with every price, and then nobody could
 * ever press it.
 */
export function useMeant(meaning: string): (ms?: number) => boolean {
  const seen = useRef(Infinity)
  useLayoutEffect(() => {
    // Until its frame has been painted, what stood there before is still what they see.
    seen.current = Infinity
    let t: ReturnType<typeof setTimeout>
    const f = requestAnimationFrame(() => (t = setTimeout(() => (seen.current = performance.now()))))
    return () => {
      cancelAnimationFrame(f)
      clearTimeout(t)
    }
  }, [meaning])
  return useCallback((ms = 500) => began(window.event) >= seen.current + ms, [])
}

/**
 * On a button: a press that wasn't meant for it never gets there. Inside `onPress` it would be too late: the button takes
 * one press at a time, and rests after it, so the next one, which is meant, would be lost as well.
 */
export const only = (meant: (ms?: number) => boolean, ms?: number) => ({ onClickCapture: (e: { stopPropagation: () => void }) => void (meant(ms) || e.stopPropagation()) })

'use client'

import { useSyncExternalStore } from 'react'

/**
 * Where the playing is, from 0 (it went in) to 1 (it ended). It lives outside React, so while a trade plays only what
 * follows it renders: the chart, the number, the clock and the line at the foot.
 */
export class Reel {
  private f = 1
  private raf = 0
  private wait: ReturnType<typeof setTimeout> | undefined
  private readonly fns = new Set<() => void>()
  /** It runs by itself. */
  playing = false

  readonly on = (fn: () => void) => {
    this.fns.add(fn)
    return () => void this.fns.delete(fn)
  }
  readonly at = () => this.f
  private say() {
    for (const fn of this.fns) fn()
  }
  /** There at once, and still. */
  readonly set = (f: number) => {
    this.stop()
    if (f === this.f) return
    this.f = f
    this.say()
  }
  readonly stop = () => {
    cancelAnimationFrame(this.raf)
    clearTimeout(this.wait)
    this.playing = false
  }
  /** Runs from a place to its end in as long as its share of `ms`, after `wait`. */
  readonly play = (from = 0, ms = 2300, wait = 0) => {
    this.set(from)
    this.playing = true
    this.say()
    const go = () => {
      let t0 = 0
      const step = (now: number) => {
        t0 ||= now
        this.f = Math.min(1, from + (now - t0) / ms)
        if (this.f >= 1) this.playing = false
        else this.raf = requestAnimationFrame(step)
        this.say()
      }
      this.raf = requestAnimationFrame(step)
    }
    if (wait) this.wait = setTimeout(go, wait)
    else go()
  }
}

/** Renders with it. */
export const useReel = (r: Reel) => useSyncExternalStore(r.on, r.at, () => 1)

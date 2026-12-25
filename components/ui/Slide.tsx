'use client'

import { useEffect, useId, useRef, useState, type PointerEvent } from 'react'
import { cx, vars } from './cx'

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))

/**
 * A value on a line, moved by its dot. The finger can start anywhere along the line, and a finger that turns out to be
 * scrolling the page changes nothing. The keyboard and a screen reader have the browser's own slider underneath.
 *
 * Give it `min`, `max` and `step`; or `stops`, the only values it can have, for money ($10, $25, $50, $100, $250), where
 * even steps would make the small ones impossible to hit.
 */
export function Slide({ name, value, onSlide, onEnd, min = 0, max = 1, step = 1, stops, show, say, was, disabled, className }: {
  /** The words beside the value: "leverage at most". */
  name: string
  value: number
  onSlide: (v: number) => void
  /** Let go: the value it was left at. */
  onEnd?: (v: number) => void
  min?: number
  max?: number
  step?: number
  stops?: readonly number[]
  /** The value as it's read on screen: "$25", "3×". */
  show: (v: number) => string
  /** The same for a screen reader, when the short form isn't enough. */
  say?: (v: number) => string
  /** Where it was before: a small mark on the line. */
  was?: number | null
  disabled?: boolean
  className?: string
}) {
  const id = useId()
  const line = useRef<HTMLInputElement>(null)
  const grab = useRef<{ id: number; x: number; off: number; live: boolean } | null>(null)
  const [held, setHeld] = useState(false)
  const latest = useRef(value)
  useEffect(() => {
    latest.current = value
  }, [value])

  // Inside, it counts from 0 to n: the steps between min and max, or the stops.
  const n = stops ? stops.length - 1 : Math.round((max - min) / step)
  const dp = stops ? 0 : (String(step).split('.')[1]?.length ?? 0)
  const at = (i: number) => (stops ? stops[clamp(Math.round(i), 0, n)] : Number((min + clamp(Math.round(i), 0, n) * step).toFixed(dp)))
  const where = (v: number) => {
    if (!stops) return clamp((v - min) / step, 0, n)
    const k = stops.findIndex(s => s >= v)
    if (k < 0) return n
    return k === 0 || stops[k] === v ? k : k - 1 + (v - stops[k - 1]) / (stops[k] - stops[k - 1])
  }
  const p = n ? where(value) / n : 0

  const set = (i: number) => {
    const v = at(i)
    if (v === latest.current) return
    latest.current = v
    onSlide(v)
  }
  // The dot's middle runs from 10 px in to 10 px from the end, as the browser's own does.
  const from = (x: number) => {
    const r = line.current!.getBoundingClientRect()
    return ((x - r.left - 10) / (r.width - 20)) * n
  }
  const down = (e: PointerEvent) => {
    if (disabled || e.button !== 0 || grab.current || !line.current) return
    const r = line.current.getBoundingClientRect()
    const dot = r.left + 10 + p * (r.width - 20)
    const near = Math.abs(e.clientX - dot) <= 24
    const mouse = e.pointerType === 'mouse'
    grab.current = { id: e.pointerId, x: e.clientX, off: near ? e.clientX - dot : 0, live: mouse }
    e.currentTarget.setPointerCapture(e.pointerId)
    setHeld(true)
    if (!mouse) return
    line.current.focus({ preventScroll: true })
    if (!near) set(from(e.clientX))
  }
  const move = (e: PointerEvent) => {
    const g = grab.current
    if (g?.id !== e.pointerId) return
    if (!g.live && Math.abs(e.clientX - g.x) < 4) return
    g.live = true
    set(from(e.clientX - g.off))
  }
  const up = (e: PointerEvent, kept: boolean) => {
    const g = grab.current
    if (g?.id !== e.pointerId) return
    grab.current = null
    setHeld(false)
    if (!kept) return
    if (!g.live && !g.off) set(from(e.clientX)) // a tap on the line
    onEnd?.(latest.current)
  }
  return (
    <div className={cx('slide', held && 'held', disabled && 'off', className)} style={vars({ '--p': p, ...(was != null && was !== value ? { '--was': n ? where(was) / n : 0 } : {}) })}>
      <b className="num">{show(value)}</b>
      <span id={id}>{name}</span>
      <input
        ref={line}
        type="range"
        min={0}
        max={n}
        step={1}
        value={Math.round(where(value))}
        disabled={disabled}
        aria-labelledby={id}
        aria-valuetext={(say ?? show)(value)}
        onChange={e => set(Number(e.target.value))}
        onKeyUp={() => onEnd?.(latest.current)}
      />
      {was != null && was !== value && <i className="was" aria-hidden />}
      <div className="grab" aria-hidden onPointerDown={down} onPointerMove={move} onPointerUp={e => up(e, true)} onPointerCancel={e => up(e, false)} onMouseDown={e => e.preventDefault()} />
    </div>
  )
}

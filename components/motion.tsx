'use client'

import { useEffect, useRef, useState } from 'react'
import { cx } from './ui'

/**
 * A number whose digits roll to their new value, like a ticker. Pass the formatted string ("$4.021");
 * digits roll, everything else stays put. Screen readers get the plain value.
 */
export function RollingNumber({ value, className = '' }: { value: string; className?: string }) {
  return (
    <span className={cx('inline-flex leading-none num', className)}>
      <span className="sr-only">{value}</span>
      {value.split('').map((ch, i) =>
        /\d/.test(ch) ? (
          <Digit key={`${value.length}:${i}`} d={Number(ch)} />
        ) : (
          <span key={`${value.length}:${i}`} aria-hidden>
            {ch}
          </span>
        ),
      )}
    </span>
  )
}

function Digit({ d }: { d: number }) {
  return (
    <span className="relative inline-block overflow-hidden h-[1em]" aria-hidden>
      <span className="flex flex-col transition-transform duration-[400ms] ease-[cubic-bezier(.2,.8,.2,1)]" style={{ transform: `translateY(-${d * 10}%)` }}>
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => (
          <span key={n} className="h-[1em] leading-none">
            {n}
          </span>
        ))}
      </span>
    </span>
  )
}

/**
 * A count that runs to its new value in about 0.7 s, for a number that arrives all at once (300 fills read).
 * It goes on from wherever it was when the value changes again. With reduced motion, it just changes.
 */
export function CountUp({ value, className = '' }: { value: number; className?: string }) {
  const [shown, setShown] = useState(value)
  const at = useRef(value)
  useEffect(() => {
    const from = at.current
    if (from === value) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      at.current = value
      setShown(value)
      return
    }
    const t0 = performance.now()
    let raf = 0
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 700)
      at.current = Math.round(from + (value - from) * (1 - Math.pow(1 - k, 3)))
      setShown(at.current)
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [value])
  return <span className={className}>{shown.toLocaleString('en-US')}</span>
}

/** A class that flashes green or red for a moment whenever `value` moves up or down. */
export function useFlash(value: number | null | undefined): string {
  const prev = useRef(value)
  const [cls, setCls] = useState('')
  useEffect(() => {
    const before = prev.current
    prev.current = value
    if (before == null || value == null || before === value) return
    setCls(value > before ? 'flash-up' : 'flash-down')
    const t = setTimeout(() => setCls(''), 650)
    return () => clearTimeout(t)
  }, [value])
  return cls
}

/** A price that rolls to each new value and flashes its direction. */
export function LivePrice({ value, format, className = '' }: { value: number; format: (n: number) => string; className?: string }) {
  const flash = useFlash(value)
  return (
    <span className={cx('rounded-[6px] px-0.5 -mx-0.5', flash, className)}>
      <RollingNumber value={format(value)} />
    </span>
  )
}

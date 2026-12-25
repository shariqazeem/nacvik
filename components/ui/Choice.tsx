'use client'

import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { cx } from './cx'
import { Check } from './icons'
import { useOnce } from './once'

/** On or off. It moves at once; if what you asked for doesn't go through, it moves back. */
export function Switch({ on, onFlip, children, note, disabled }: { on: boolean; onFlip: (on: boolean) => unknown; children: ReactNode; note?: ReactNode; disabled?: boolean }) {
  const [want, setWant] = useState<boolean | null>(null)
  const now = want ?? on
  const [run, busy] = useOnce(() => {
    const out = onFlip(!now)
    if (!(out instanceof Promise)) return
    setWant(!now)
    return out.finally(() => setWant(null))
  })
  return (
    <button type="button" className="toggle" role="switch" aria-checked={now} aria-busy={busy || undefined} disabled={disabled} onClick={run}>
      <span>
        {children}
        {note != null && <small>{note}</small>}
      </span>
      <i aria-hidden />
    </button>
  )
}

/** Something you agree to, in full. A link inside it still opens. */
export function Tick({ on, onTick, children, disabled }: { on: boolean; onTick: (on: boolean) => void; children: ReactNode; disabled?: boolean }) {
  return (
    <label className="tick">
      <input type="checkbox" checked={on} onChange={e => onTick(e.target.checked)} disabled={disabled} />
      <i aria-hidden>
        <Check />
      </i>
      <span>{children}</span>
    </label>
  )
}

/**
 * One of a few words, one of them chosen: "On its own", "It asks me first". The chosen one is no wider than it was, so
 * the words beside it never move. `as` is the look: `ways` (underlined, over a button), `frames` (15m, 1h, 4h) or
 * `kinds` (the kinds of market).
 */
export function Ways<T extends string>({ name, value, words, onPick, as = 'ways', disabled, className }: {
  /** What's being chosen, for a screen reader: "How it trades". */
  name: string
  value: T | null
  words: readonly (readonly [T, string])[]
  onPick: (v: T) => unknown
  as?: 'ways' | 'frames' | 'kinds'
  disabled?: boolean
  className?: string
}) {
  const chosen = words.findIndex(([k]) => k === value)
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!by) return
    e.preventDefault()
    const to = (Math.max(0, chosen) + by + words.length) % words.length
    onPick(words[to][0])
    ;(e.currentTarget.children[to] as HTMLElement | undefined)?.focus()
  }
  return (
    <div className={cx(as, className)} role="radiogroup" aria-label={name} onKeyDown={key}>
      {words.map(([k, w], i) => (
        <button key={k} type="button" className="same" data-words={w} role="radio" aria-checked={k === value} tabIndex={i === Math.max(0, chosen) ? 0 : -1} disabled={disabled} onClick={() => k !== value && void onPick(k)}>
          {w}
        </button>
      ))}
    </div>
  )
}

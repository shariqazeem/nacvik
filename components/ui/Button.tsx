'use client'

import { useCallback, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { cx, vars } from './cx'
import { Go } from './Go'
import { Cross } from './icons'
import { useOnce } from './once'

/**
 * The buttons. All of them answer within a frame, none of them runs twice at once, and while something is on its way the
 * button says so: `doing` takes the place of its words, and a light passes over it.
 */

type Rest = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'onClick' | 'disabled' | 'type'> & { [k: `data-${string}`]: string | undefined }
type Look = {
  /** Its words. */
  children: ReactNode
  /** The quieter one of two. */
  soft?: boolean
  /** 44 px high, for a button inside a list. */
  short?: boolean
  /** Its words while it works: "Placing it". */
  doing?: string
  /** Working, said from outside. */
  busy?: boolean
  disabled?: boolean
}

/** The main button, or with `href` a link that looks like one. */
export function Btn({ children, onPress, href, out, soft, short, under, once, doing, busy, disabled, type = 'button', className, ...rest }: Look & Rest & {
  /** What it does. Give back a promise, and it waits for it. */
  onPress?: () => unknown
  href?: string
  /** With `href`: out of the example, to your own. */
  out?: boolean
  /** A second, smaller line: what this one risks. */
  under?: ReactNode
  /** It moves money, or can't be taken back: a double tap counts once. */
  once?: boolean
  type?: 'button' | 'submit'
}) {
  const [run, working] = useOnce(onPress, once ? 900 : 0)
  const on = busy || working
  const cls = cx('btn', soft && 'soft', short && 'short', under != null && 'two', className)
  if (href != null && !disabled)
    return (
      <Go href={href} out={out} className={cls} onClick={onPress && (() => void onPress())} aria-label={rest['aria-label']}>
        <span>{children}</span>
        {under != null && <small className="num">{under}</small>}
      </Go>
    )
  return (
    <button type={type} className={cls} disabled={disabled} aria-busy={on || undefined} aria-disabled={on || undefined} onClick={e => (on ? e.preventDefault() : run())} {...rest}>
      <span aria-live="polite">{on && doing ? doing : children}</span>
      {under != null && <small className="num">{under}</small>}
    </button>
  )
}

const TAP = 350 // the second half of a double tap is never an answer
const OFF = 36 // how far past its edge a finger may wander

/** Asks once more: the first press changes its words to `sure`, and a soft one turns black; the second does it. Anything else puts it back. */
export function Twice({ children, sure, onSure, soft, short, doing, busy, disabled, className, ...rest }: Look & Rest & {
  /** What the second press does, in full: "Close now, about −$0.65". */
  sure: ReactNode
  onSure: () => unknown
}) {
  const [asked, setAsked] = useState(0)
  const [run, working] = useOnce(onSure, 900)
  const el = useRef<HTMLButtonElement>(null)
  const on = busy || working
  useEffect(() => {
    if (!asked) return
    const back = () => setAsked(0)
    const away = (e: Event) => !el.current?.contains(e.target as Node) && back()
    const esc = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && (e.stopPropagation(), back())
    const t = setTimeout(back, 6000)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc, true)
    return () => {
      clearTimeout(t)
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc, true)
    }
  }, [asked])
  const press = () => {
    if (on) return
    if (!asked) return setAsked(performance.now())
    if (performance.now() - asked < TAP) return
    setAsked(0)
    run()
  }
  return (
    <button ref={el} type="button" className={cx('btn', soft && !asked && !on && 'soft', short && 'short', className)} disabled={disabled} aria-busy={on || undefined} aria-disabled={on || undefined} onClick={press} {...rest}>
      <span className={asked ? 'turn' : undefined} aria-live="polite">
        {on && doing ? doing : asked ? sure : children}
      </span>
    </button>
  )
}

/**
 * Hold it, and it does it. The light crosses the button in the time it takes; letting go early, or sliding off it, changes
 * nothing, and says so. On a keyboard, hold Enter or Space. A screen reader's press can't be held: it's asked once more instead.
 */
export function Hold({ children, onHeld, ms = 1500, again = 'Keep holding', sure = 'Press again', onHolding, soft, short, under, doing, busy, disabled, className, ...rest }: Look & Rest & {
  onHeld: () => unknown
  ms?: number
  again?: string
  /** What a screen reader's second press does: "Press again to unlock". */
  sure?: string
  /** How far it is, 0 to 1, once a frame; 0 when you let go. For the ring, which winds as you hold. */
  onHolding?: (k: number) => void
  under?: ReactNode
}) {
  const id = useId()
  const [held, setHeld] = useState(false)
  const [said, setSaid] = useState<null | 'again' | 'sure'>(null)
  const from = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const words = useRef<ReturnType<typeof setTimeout>>(undefined)
  const raf = useRef(0)
  const [run, working] = useOnce(onHeld, 900)
  const on = busy || working
  const how = useRef(onHolding)
  useEffect(() => {
    how.current = onHolding
  })
  useEffect(
    () => () => {
      clearTimeout(timer.current)
      clearTimeout(words.current)
      cancelAnimationFrame(raf.current)
    },
    [],
  )
  const say = useCallback((w: 'again' | 'sure', forMs: number) => {
    clearTimeout(words.current)
    setSaid(w)
    words.current = setTimeout(() => setSaid(null), forMs)
  }, [])
  const end = () => {
    clearTimeout(timer.current)
    cancelAnimationFrame(raf.current)
    from.current = 0
    setHeld(false)
  }
  const down = () => {
    if (on || disabled || from.current) return
    from.current = performance.now()
    setHeld(true)
    setSaid(null)
    timer.current = setTimeout(() => {
      end()
      how.current?.(1)
      try {
        navigator.vibrate?.(18)
      } catch {}
      run()
    }, ms)
    const step = () => {
      how.current?.(Math.min(1, (performance.now() - from.current) / ms))
      raf.current = requestAnimationFrame(step)
    }
    if (how.current) raf.current = requestAnimationFrame(step)
  }
  const up = () => {
    if (!from.current) return
    end()
    how.current?.(0)
    say('again', 1500)
  }
  const key = (e: KeyboardEvent) => e.key === 'Enter' || e.key === ' '
  return (
    <>
      <button
        type="button"
        {...rest}
        className={cx('btn hold', soft && 'soft', short && 'short', under != null && 'two', held && 'held', className)}
        style={vars({ '--ms': `${ms}ms` })}
        disabled={disabled}
        aria-busy={on || undefined}
        aria-disabled={on || undefined}
        aria-describedby={id}
        onPointerDown={(e: PointerEvent<HTMLButtonElement>) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture?.(e.pointerId)
          down()
        }}
        onPointerMove={(e: PointerEvent<HTMLButtonElement>) => {
          if (!from.current) return
          // Slid off it: a change of mind.
          const r = e.currentTarget.getBoundingClientRect()
          if (e.clientX < r.left - OFF || e.clientX > r.right + OFF || e.clientY < r.top - OFF || e.clientY > r.bottom + OFF) up()
        }}
        onPointerUp={up}
        onPointerCancel={up}
        onBlur={up}
        onContextMenu={e => e.preventDefault()}
        onKeyDown={e => key(e) && (e.preventDefault(), e.repeat || down())}
        onKeyUp={e => key(e) && (e.preventDefault(), up())}
        onClick={e => {
          if (e.detail !== 0 || on) return // a finger or a mouse: the hold has already answered
          if (said !== 'sure') return say('sure', 8000)
          setSaid(null)
          run()
        }}
      >
        <span aria-live="polite">{on && doing ? doing : said === 'sure' ? sure : held || said === 'again' ? again : children}</span>
        {under != null && <small className="num">{under}</small>}
      </button>
      <span id={id} hidden>
        Hold it. On a keyboard, hold Enter.
      </span>
    </>
  )
}

/** The round cross: leave it, close it, put it back. `label` is what a screen reader says. */
export function X({ label, onPress, className, ...rest }: Rest & { label: string; onPress: () => unknown }) {
  return (
    <button type="button" className={cx('x', className)} aria-label={label} onClick={() => void onPress()} {...rest}>
      <Cross />
    </button>
  )
}

/** Underlined words you can press. With `href`, a link. */
export function TextLink({ children, href, onPress, className, disabled, ...rest }: Rest & { children: ReactNode; href?: string; onPress?: () => unknown; disabled?: boolean }) {
  const [run, busy] = useOnce(onPress)
  if (href != null)
    return (
      <Go href={href} className={cx('link', className)} onClick={onPress && (() => void onPress())} aria-label={rest['aria-label']}>
        {children}
      </Go>
    )
  return (
    <button type="button" className={cx('link', className)} onClick={run} disabled={disabled} aria-busy={busy || undefined} {...rest}>
      {children}
    </button>
  )
}

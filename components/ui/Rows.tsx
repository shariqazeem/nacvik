'use client'

import { useEffect, useId, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { cx } from './cx'
import { useFold } from './fold'
import { Go } from './Go'
import { Next } from './icons'

/** Ways on from here, one under the other. */
export const Doors = ({ children, plain, className }: { children: ReactNode; plain?: boolean; className?: string }) => <ul className={cx('doors', plain && 'plain', className)}>{children}</ul>

/**
 * One of them. Without `href` or `onPress` it's only words. At the top of the column a phone puts them side by side, so
 * there they need fewer: `short`, "Tell it" for "Tell it how you trade". The first two stand large, and so does any with `lead`.
 */
export function Door({ children, short, lead, href, onPress }: { children: ReactNode; short?: ReactNode; lead?: boolean; href?: string; onPress?: () => unknown }) {
  const words =
    short == null ? (
      <span>{children}</span>
    ) : (
      <>
        <span className="wide">{children}</span>
        <span className="tall">{short}</span>
      </>
    )
  return (
    <li data-large={lead || undefined}>
      {href != null ? (
        <Go href={href} onClick={onPress && (() => void onPress())}>
          {words}
          <Next />
        </Go>
      ) : onPress ? (
        <button type="button" onClick={() => void onPress()}>
          {words}
          <Next />
        </button>
      ) : (
        words
      )}
    </li>
  )
}

/** What opens in place may open below the edge, or behind a button that stays there: once it's open, its row is brought into view. */
export function useInto(open: unknown, row: () => Element | null | undefined) {
  const find = useRef(row)
  find.current = row
  const was = useRef(open)
  useEffect(() => {
    const now = open && open !== was.current
    was.current = open
    if (!now) return
    const wait = setTimeout(() => find.current()?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }), 380)
    return () => clearTimeout(wait)
  }, [open])
}

/** Something that comes later. It opens smoothly, and what's around it makes room for it. */
export function Fold({ on, children }: { on: boolean; children: ReactNode }) {
  const { there, wide } = useFold(on)
  return (
    <div className={cx('fold', wide && 'open')} inert={!on}>
      {there && <div className="more">{children}</div>}
    </div>
  )
}

/** At the end of a row, or beside the small ring on a phone: `more` is left out where there's no room for all of it. A screen reader says it all the same. */
export const IfRoom = ({ children, more }: { children: ReactNode; more?: ReactNode }) =>
  more ? (
    <span className="if-room">
      <span>{children}</span>
      <span>{more}</span>
    </span>
  ) : (
    children
  )

export const Rows = ({ children, large, className }: { children: ReactNode; large?: boolean; className?: string }) => <ul className={cx('rows', large && 'large', className)}>{children}</ul>

/**
 * A line in a list. With `href` it leads somewhere; with `onPress` it does something; with `children` it opens in place,
 * and what's under it moves down smoothly. `right` stands at its other end: a number, or "On".
 * With none of them it's a fact, and nothing answers a press.
 * When what it opens stands in the column (components/app/column.tsx), say so with `on`: true while it does.
 * Give one that opens in place `open` and `onOpen` to keep one open at a time; without them it minds itself.
 */
export function Row({ words, right, children, href, onPress, on, open, onOpen, className, ...rest }: { words: ReactNode; right?: ReactNode; children?: ReactNode; href?: string; onPress?: (e?: MouseEvent) => unknown; on?: boolean; open?: boolean; onOpen?: (open: boolean) => void; className?: string; [k: `data-${string}`]: string | undefined }) {
  const id = useId()
  const [own, setOwn] = useState(false)
  const is = open ?? own
  const { there, wide } = useFold(is)
  const line = (
    <>
      <span>{words}</span>
      {right != null && <span className="num">{right}</span>}
      {(href != null || on != null) && <Next />}
    </>
  )
  if (href != null)
    return (
      <li className={cx('row', className)} {...rest}>
        <Go href={href} onClick={onPress && (e => void onPress(e))}>
          {line}
        </Go>
      </li>
    )
  if (onPress == null && children == null)
    return (
      <li className={cx('row', className)} {...rest}>
        <div>{line}</div>
      </li>
    )
  return (
    <li className={cx('row', on && 'on', className)} {...rest}>
      <button type="button" aria-expanded={children != null ? is : on} aria-controls={children != null && there ? id : undefined} onClick={() => (children == null ? void onPress?.() : onOpen ? onOpen(!is) : setOwn(!is))}>
        {line}
      </button>
      {children != null && (
        <div className={cx('fold', wide && 'open')} id={id} inert={!is}>
          {there && <div className="more">{children}</div>}
        </div>
      )}
    </li>
  )
}

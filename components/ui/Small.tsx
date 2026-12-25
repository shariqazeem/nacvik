'use client'

import { Fragment, useEffect, useState, type ReactNode } from 'react'
import { cx, vars } from './cx'

/** A quiet label over a title: Example. `still` keeps it in the line of words it's in. */
export const Tag = ({ children, still }: { children: ReactNode; still?: boolean }) => <p className={cx('tag', still && 'still')}>{children}</p>

/** Your agent, in a line of words. */
export const Its = () => <i className="o" aria-hidden />

/** You, in a line of words. */
export const You = () => <i className="me-dot" aria-hidden />

/** Sentences that break between them, not inside: each stays in one piece as long as it fits on a line. */
export const Whole = ({ children }: { children: string }) => (
  <span className="whole">
    {(children.match(/.+?(?:[.:?](?=\s)|$)/g) ?? []).map((s, i) => (
      <Fragment key={i}>
        {i > 0 && ' '}
        <span>{s.trim()}</span>
      </Fragment>
    ))}
  </span>
)

/**
 * Why it didn't go through, right over the button that asked. It makes the room it needs, so what's over it moves up
 * instead of jumping, and a screen reader says it at once. Nothing in it: it isn't there.
 */
export function Wrong({ children }: { children?: ReactNode }) {
  const [last, setLast] = useState(children)
  useEffect(() => {
    if (children) setLast(children)
  }, [children])
  const say = (x: ReactNode) => (typeof x === 'string' ? <Whole>{x}</Whole> : x)
  return (
    <div className={cx('wrong', Boolean(children) && 'open')} role="alert">
      <div>{children ? <p>{say(children)}</p> : last ? <p aria-hidden>{say(last)}</p> : null}</div>
    </div>
  )
}

/** What's under your finger, over a point (x, y) of something `w` wide. It leans in at the edges, never past them. */
export function Tip({ x, y, w, children }: { x: number; y: number; w: number; children: ReactNode }) {
  return (
    <div className="tip at" style={vars({ '--x': `${x}px`, '--y': `${y}px`, '--k': w ? Math.min(1, Math.max(0, x / w)) : 0.5 })} role="status">
      {children}
    </div>
  )
}

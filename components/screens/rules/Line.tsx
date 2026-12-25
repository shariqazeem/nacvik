import { useMemo } from 'react'
import { cx } from '@/components/ui/kit'
import { curved, lean, pointsOf, straight, yOf, type Box, type Run, type Scale } from './run'

/**
 * What some rules did on the last 30 days, drawn like everything your agent does: a line that begins at its ring. The
 * drawing stretches to its place; its lines and marks keep their thickness and stay round.
 */

/** A mark that stays round however the drawing is stretched: a line of no length with round ends. */
const dot = ([x, y]: [number, number]) => `M${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100}h.001`

const SMALL: Box = { x0: 7, x1: 92, y0: 8, y1: 92 }
/** One value's line. Beside others on the same scale, their thin lines at nothing made run on into each other. */
export function Wire({ run, scale, days = false }: { run: Run | null | undefined; scale: Scale; days?: boolean }) {
  const { d, zero } = useMemo(() => ({ d: run ? curved(lean(lean(pointsOf(run, scale, SMALL, days)))) : null, zero: yOf(0, scale, SMALL) }), [run, scale, days])
  return (
    <svg className="wire" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
      <path className="zero" d={`M0 ${zero}H100`} />
      {d && <path className="did" d={d} />}
      <path className="mark" d={dot([SMALL.x0, zero])} />
      <path className="hole" d={dot([SMALL.x0, zero])} />
    </svg>
  )
}

const LARGE: Box = { x0: 6, x1: 994, y0: 4, y1: 96 }
/** All of its days: each ring a trade that closed. `was` is the one it would take the place of. */
export function Month({ run, was, scale }: { run: Run; was: Run | null; scale: Scale }) {
  const days = run.at != null && (!was || was.at != null)
  const { d, old, marks, end } = useMemo(() => {
    const pts = pointsOf(run, scale, LARGE, days)
    // The last point only carries the line on to today.
    const ends = pts.slice(1, run.curve.length)
    return { d: straight(pts), old: was ? straight(pointsOf(was, scale, LARGE, days)) : null, marks: ends.map(dot).join(''), end: pts[pts.length - 1] }
  }, [run, was, scale, days])
  const zero = yOf(0, scale, LARGE)
  return (
    <svg className={cx('thirty', run.trades > 80 && 'many')} viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
      <path className="zero" d={`M0 ${zero}H1000`} />
      {old && <path className="was" d={old} />}
      <path className="did" d={d} />
      <path className="mark" d={marks} />
      <path className="hole" d={marks} />
      <path className="mark start" d={dot([LARGE.x0, zero])} />
      <path className="hole start" d={dot([LARGE.x0, zero])} />
      <path className="mark end" d={dot(end)} />
      <path className="hole end" d={dot(end)} />
    </svg>
  )
}

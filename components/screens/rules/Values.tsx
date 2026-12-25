'use client'

import { useMemo, type KeyboardEvent } from 'react'
import { cx, tone } from '@/components/ui/kit'
import { usd } from '@/lib/client/format'
import { count } from '../past/words'
import { Wire } from './Line'
import type { Value } from './rules'
import { scaleOf, type Run } from './run'

/**
 * A rule's other values, side by side: each with what it would have made on the last 30 days, on one scale, so the
 * higher line made more. The one it has now is named. Picking one changes the sentence and the number, and nothing else.
 */
export function Values({ name, values, runs, now, at, onPick }: {
  /** For a screen reader: "Its stop". */
  name: string
  values: Value[]
  /** One for each: undefined while it's on its way, null where there's none. */
  runs: (Run | null | undefined)[]
  now: number
  at: number
  onPick: (k: number) => void
}) {
  const here = useMemo(() => runs.filter((r): r is Run => r != null), [runs])
  const scale = useMemo(() => scaleOf(here), [here])
  const days = here.length > 0 && here.every(r => r.at != null)
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!by) return
    e.preventDefault()
    const to = (Math.max(0, at) + by + values.length) % values.length
    onPick(to)
    ;(e.currentTarget.children[to] as HTMLElement | undefined)?.focus()
  }
  return (
    <div className="values" role="radiogroup" aria-label={name} onKeyDown={key}>
      {values.map((v, k) => {
        const run = runs[k]
        const on = k === at
        return (
          <button key={v.name} type="button" role="radio" aria-checked={on} aria-busy={run === undefined || undefined} tabIndex={k === Math.max(0, at) ? 0 : -1} onClick={() => !on && onPick(k)}>
            <b>
              <span>{v.name}</span>
              {k === now && <em>now</em>}
            </b>
            <Wire run={run} scale={scale} days={days} />
            <strong className={cx('num', run && tone(run.pnl))}>{run ? usd(run.pnl, { sign: true }) : run === null ? 'Not tried' : '\u00a0'}</strong>
            <small>{run ? (run.trades ? count(run.trades, 'trade') : 'no trades') : '\u00a0'}</small>
          </button>
        )
      })}
    </div>
  )
}

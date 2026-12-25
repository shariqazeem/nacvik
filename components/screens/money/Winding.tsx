'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Beside, idOf, useStage, type ClimbIn, type Id, type RingIn } from '@/components/stage'
import { isCalm } from '@/components/stage/chart/calm'
import { smooth } from '@/components/stage/chart/scale'
import { usd } from '@/lib/client/format'
import type { PositionView } from '@/lib/views'
import { sideWords } from '../past/words'

/**
 * The whole stage, for the one time your past trades are read. Each steps onto the line in the order you made them, and
 * winds into your agent's ring from there: the picture its own page opens on from then on. The page behind this step
 * waits meanwhile (`.alone` in app/nacvik.css), and has the stage back when the step goes.
 *
 * `ring` and `climb` have only the trades counted so far; `closed` is all there will be room for.
 */
export function Winding({ ring, climb, closed, wallet, name, children }: { ring: RingIn | null; climb: ClimbIn | null; closed: PositionView[]; wallet: string; name: string; children?: ReactNode }) {
  const bare = useMemo<RingIn>(() => ({ key: wallet, loops: [], pot: 1 }), [wallet])

  // A place for every one of them from the start, so none of them moves when the next one comes.
  const places = useGlide(closed.length)
  const line = useMemo<ClimbIn>(() => {
    const yours = climb?.yours ?? []
    return { yours: Array.from({ length: Math.max(places, yours.length) }, (_, i) => yours[i] ?? null), steps: climb?.steps ?? [] }
  }, [climb, places])

  const by = useMemo(() => new Map(closed.map(p => [idOf('y', p.id), p])), [closed])
  const tell = useCallback(
    (id: Id) => {
      const p = by.get(id)
      return p ? { words: `${sideWords(p.symbol, p.side)}, ${usd(p.pnl ?? 0, { sign: true })}` } : null
    },
    [by],
  )
  useStage({ place: 'agent', alone: true, ring: ring ?? bare, climb: line, tell })

  return (
    <div className="alone">
      <Beside at="start">
        <b>You</b>
      </Beside>
      {children && (
        <Beside at="yours" className="under">
          <span>{children}</span>
        </Beside>
      )}
      <Beside at="ring">
        <b>{name}</b>
      </Beside>
    </div>
  )
}

/** When more are found while it counts, those on the line move up to make room for them. */
function useGlide(to: number, ms = 600) {
  const [n, setN] = useState(to)
  const at = useRef(to)
  at.current = n
  useEffect(() => {
    const from = at.current
    if (from === to) return
    if (isCalm()) return setN(to)
    let raf = 0
    const t0 = performance.now()
    const step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - t0) / ms))
      setN(Math.round(from + (to - from) * smooth(k)))
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [to, ms])
  return n
}

'use client'

import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useColumn } from '@/components/app/column'
import { useRing, useStage } from '@/components/stage'
import type { RealActivity } from '@/lib/client/real'
import { useLift } from '../money/lift'
import { legOf, Wire } from './wire'

/** How long the wire waits to hear how your trades went before it's drawn with where they ended alone. */
const PATIENCE = 3000

type What = {
  /** All that's in the account. */
  all: number
  /** Each open trade: whose, when it opened, and what it makes or loses now. */
  open: { by: 'you' | 'agent'; at: number; pnl: number }[]
  /** Money in and out. */
  activity: RealActivity[]
}

/**
 * The picture on Account: your money as one wire that ends in you (wire.ts), and your agent's ring, small, in the corner.
 * `what` is null while nobody knows what's in it: then there's only you. `alone`: nobody is signed in, so there's no ring.
 */
export function usePicture(what: What | null, alone = false) {
  const { mine, ring } = useRing()
  const { me, paths, lost } = mine
  const { at } = useColumn()
  const lift = useLift()
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (paths) return
    const t = setTimeout(() => setLate(true), PATIENCE)
    return () => clearTimeout(t)
  }, [paths])
  const heard = paths != null || lost || late

  const legs = useMemo(() => {
    if (alone) return []
    if (!me || (!heard && (me.you.closed.length || me.agent.real.closed?.length))) return null
    const mineOf = me.you.closed.map(p => ({ at: p.closed_at ?? 0, leg: legOf(p, 'you', paths?.you[p.id]) }))
    const its = (me.agent.real.closed ?? []).map(p => ({ at: p.closed_at ?? 0, leg: legOf(p, 'agent', paths?.real[p.id]) }))
    return [...mineOf, ...its].sort((a, b) => a.at - b.at)
  }, [alone, me, paths, heard])
  const list = useMemo(() => legs?.map(l => l.leg) ?? null, [legs])

  // What came in or went out before the last trade closed is in the wire's beginning; after it, it bends its end.
  const last = legs?.length ? legs[legs.length - 1].at : 0
  const moved = what?.activity.reduce((s, a) => (a.status === 'failed' || a.at <= last ? s : s + (a.kind === 'deposit' ? a.amount : -a.amount)), 0) ?? 0
  const newest = what?.open.reduce<What['open'][number] | null>((n, p) => (!n || p.at > n.at ? p : n), null)

  // Your trades have the stage to themselves while they're read (money/Winding.tsx). Until they do there's only you, and
  // after it, it's drawn afresh, from where you are then.
  const reading = at === 'read'
  const [wire, nothing] = useMemo(() => [new Wire('your money'), new Wire('nothing known')], [reading]) // eslint-disable-line react-hooks/exhaustive-deps
  const ready = what != null && list != null && !reading
  // It tells the wire first; the stage below then draws it.
  useLayoutEffect(() => {
    wire.give(ready ? { legs: list, all: what.all, open: what.open.reduce((s, p) => s + p.pnl, 0), by: newest?.by ?? null, moved: moved + lift, quiet: at != null, doing: lift } : null)
  })
  useStage({ place: 'account', ring: alone ? null : ring, thing: ready ? wire : nothing, to: ring && !alone ? { href: '/agent', words: 'Your agent' } : null })
}

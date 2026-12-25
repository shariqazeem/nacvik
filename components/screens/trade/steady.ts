import { useEffect, useRef, useState } from 'react'
import type { Pos } from '@/components/venue/store'
import { keyOf } from './press'

/**
 * When an open trade was opened, and by whom, as the best reading so far said it. The exchange's live stream doesn't know
 * when a trade began that was there before it, and for a reading or two nobody says. What was said once still holds then,
 * and a trade of two days doesn't become a new one.
 */
type Known = Pick<Pos, 'by' | 'entry'> & { openedAt: number }
const known = new Map<string, Known>()
/** Two sources can differ by this much about the same trade (seconds). */
const SAME = 60

export function steady(list: Pos[], from: Map<string, Known> = known): Pos[] {
  for (const key of [...from.keys()]) if (!list.some(p => keyOf(p) === key)) from.delete(key)
  return list.map(given => {
    const p = given.openedAt ? given : { ...given, openedAt: null }
    const key = keyOf(p)
    const was = from.get(key)
    // Another price it went in at: another trade.
    const same = was?.entry === p.entry ? was : undefined
    if (same && (p.openedAt == null || p.openedAt > same.openedAt + SAME)) return { ...p, by: same.by, openedAt: same.openedAt }
    if (same && p.openedAt! > same.openedAt - SAME) {
      from.set(key, { ...same, by: p.by })
      return { ...p, openedAt: same.openedAt }
    }
    if (p.openedAt != null) from.set(key, { by: p.by, entry: p.entry, openedAt: p.openedAt })
    return p
  })
}

/**
 * Your trade leaves your account one step before the app says how it ended (components/venue/store.tsx). For that one step it
 * stands where it stood, so nothing else comes up between the trade and what it made.
 */
export function useStays(now: Pos | null, marketId: string): Pos | null {
  const last = useRef(now)
  const [there, setThere] = useState(now != null)
  useEffect(() => {
    if (now) last.current = now
    setThere(now != null)
  }, [now])
  return now ?? (there && last.current?.marketId === marketId ? last.current : null)
}

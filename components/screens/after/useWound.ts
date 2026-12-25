'use client'

import { useEffect, useMemo, useState } from 'react'
import { idOf, stage, type Id, type LoopIn, type RingIn, type Scene } from '@/components/stage'
import type { Candle } from '@/lib/markets/types'
import { pastOf, strandOf, type Done } from './done'

/**
 * A trade that closes leaves the chart and winds into the ring, once. Your account lists the same trade a moment later,
 * under its own number: here it keeps the name it flew under, so it's never wound twice.
 */
const flown = new Map<string, LoopIn>()
const same = new Map<Id, Id>()

/** Once the chart has settled on it, in milliseconds. */
const WAIT = 900
const FLIGHT = 1700
/** From the close until it's in the ring. */
export const LANDS = WAIT + FLIGHT

export function useWound(ring: RingIn | null, over: Done | null, candles: Candle[] | null, ms: number): { ring: RingIn | null; tie: Scene['tie'] } {
  const [, again] = useState(0)
  const { key, id } = over ?? {}
  const here = ring != null
  useEffect(() => {
    if (!over || !here || flown.has(over.key)) return
    const strand = strandOf(over, over.id != null ? idOf('y', over.id) : `y ${over.key}`, candles, ms)
    flown.set(over.key, strand)
    stage.fly(strand, { trade: pastOf(over), ms: FLIGHT, wait: WAIT })
    again(n => n + 1)
  }, [key, here]) // eslint-disable-line react-hooks/exhaustive-deps

  const last = key ? flown.get(key) : undefined
  if (last && id != null) same.set(idOf('y', id), last.id)
  const loops = ring?.loops
  const all = useMemo(() => {
    if (!loops) return null
    const named = loops.map(l => (same.has(l.id) ? { ...l, id: same.get(l.id)! } : l))
    return last && !named.some(l => l.id === last.id) ? [...named, last] : named
  }, [loops, last, id])
  return {
    ring: useMemo(() => (ring && all ? { ...ring, loops: all } : null), [ring, all]),
    tie: over && last ? { trade: pastOf(over), id: last.id } : undefined,
  }
}

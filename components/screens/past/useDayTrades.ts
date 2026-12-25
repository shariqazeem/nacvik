'use client'

import { useMemo } from 'react'
import type { RingIn } from '@/components/stage'
import { useKept } from '@/lib/client/kept'
import { useMine } from '../agent/mine'
import { dayRing, dayTrades } from './day'
import type { Trade, Trades } from './trades'

const NONE: Trade[] = []

/** A practice day's trades (./day.ts), for the page that plays one back. */
export function useDayTrades(): { t: Trades; ring: RingIn | null } {
  const { name, its } = useMine()
  const kept = useKept()
  const you = useMemo(() => (kept ? dayTrades(kept) : NONE), [kept])
  const ring = useMemo(() => kept && dayRing(kept), [kept])
  const t: Trades = {
    state: kept ? 'here' : 'loading',
    example: false, name, its, theirs: false, day: true, base: '/agent',
    you, practice: NONE, real: NONE, giver: NONE, given: null, before: NONE, basics: true, cut: false,
    open: { you: NONE, practice: NONE, real: NONE, giver: NONE },
    more: { you: false, practice: false, real: false, giver: false },
    pairs: undefined, pairLine: () => null, not: [], rules: null,
  }
  return { t, ring }
}

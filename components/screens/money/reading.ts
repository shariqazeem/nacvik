'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { useHx } from '@/components/app/state'
import type { Me } from '@/lib/client/hooks'
import { useReal, type RealView } from '@/lib/client/real'

/**
 * Your past trades as the server reads them, right after you've signed. It has them long before it's done: from there it
 * goes on to your orders, and to the chart at each entry, so nobody waits for that.
 */
export type Reading = {
  /** Your account isn't here yet, so nobody knows what's in it. */
  waiting: boolean
  /** The server is still at it. */
  going: boolean
  /** And it's the first time: until then nobody knows how much you've traded. Later it only looks for what's new. */
  first: boolean
  /** It didn't answer, or it couldn't read them all. It tries again by itself. */
  failed: boolean
  /** How many it has read. */
  got: number
  /** It's still not known whether there's anything to read. */
  unsure: boolean
}

export function useReading(): Reading {
  const { v } = useHx()
  const { data } = useReal()
  return readingOf(v.loading || (v.preview != null && !v.real.account), v.me ?? null, v.preview ? null : (data ?? null), v.preview != null)
}
export function readingOf(waiting: boolean, me: Pick<Me, 'history' | 'you'> | null, real: Pick<RealView, 'account' | 'stale'> | null = null, preview = false): Reading {
  const h = me?.history ?? null
  const got = waiting ? 0 : Math.max(h?.trades ?? 0, me?.you.stats.trades ?? 0)
  // Pacifica says within a second that it has no account of yours. Then there's nothing there to read, however long the
  // history takes to say the same. One that couldn't be read is something else.
  const nobody = got === 0 && real != null && real.account == null && !real.stale?.account
  const going = !waiting && !nobody && h != null && (h.importing || h.running || (h.syncedAt == null && !h.error))
  const first = going && (h!.importing || h!.syncedAt == null)
  const failed = !waiting && !nobody && !going && !preview && (me == null || h?.error != null)
  return { waiting, going, first, failed, got, unsure: waiting || (going && got === 0) }
}

/** Meanwhile the account is asked again every second, instead of every four. */
export function useAsking(on: boolean) {
  const qc = useQueryClient()
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => void qc.invalidateQueries({ queryKey: ['me'] }), 1000)
    return () => clearInterval(t)
  }, [on, qc])
}

'use client'

import { useAccount } from '@/components/app/account'
import { useHx } from '@/components/app/state'
import { failed } from '@/lib/client/failed'
import { useReal } from '@/lib/client/real'

/**
 * What's in your account, and how sure that is: a balance nobody has read yet is never shown as $0.00.
 *
 *   out       nobody is signed in
 *   reading   nobody has said yet
 *   here      Pacifica said so within the last seconds; an account that isn't there yet is $0.00
 *   silent    Pacifica isn't answering: the numbers are the last it said, or null when it hasn't said any
 *   failed    Nacvik itself isn't answering: the same
 */
export type Have = {
  state: 'out' | 'reading' | 'here' | 'silent' | 'failed'
  /** All of it, with what your open trades make or lose right now. */
  all: number | null
  /** What you can take out now. */
  free: number | null
}

/** One answer that doesn't come is nothing to talk about: the next is ten seconds away. */
const PATIENCE = 25_000

export function useHave(): Have {
  const { v } = useHx()
  const account = useAccount()
  const live = useReal()
  if (!account) return { state: 'out', all: null, free: null }
  const a = v.real.account
  const money = { all: a?.equity ?? null, free: a?.withdrawable ?? null }
  if (v.preview) return { state: a ? 'here' : 'reading', ...money }
  if (!live.data) return { state: failed(live) ? 'failed' : 'reading', all: null, free: null }
  if (live.isError && Date.now() - live.dataUpdatedAt > PATIENCE) return { state: 'failed', ...money }
  if (live.data.stale?.account) return { state: 'silent', ...money }
  return { state: 'here', all: money.all ?? 0, free: money.free ?? 0 }
}

/** Why there's no number, or why it's an old one; null when it's right. */
export const whyOld = (h: Have) => (h.state === 'silent' || h.state === 'failed' ? `${h.state === 'silent' ? 'Pacifica' : 'Nacvik'} isn’t answering. ${h.all == null ? 'Trying again.' : 'This is the last it said.'}` : null)

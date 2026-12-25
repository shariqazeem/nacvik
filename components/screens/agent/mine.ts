'use client'

import { useRef } from 'react'
import { useHx } from '@/components/app/state'
import { STATE_OF, type STATES } from '@/lib/agent/ready'
import { useExample } from '@/lib/client/example'
import type { Me } from '@/lib/client/hooks'
import { useAgentPaths, type AgentPaths } from '@/lib/client/paths'
import type { Example, ExampleState } from '@/lib/example'

/**
 * Your agent, or the example one while there's none of yours to show: the same shape, so a page asks once and never
 * has to know which it has, except to say so.
 */
export type Mine = {
  /** Nothing to read yet: it's on its way, or it didn't come. */
  state: 'loading' | 'failed' | 'here'
  me: Me | null
  paths: AgentPaths | undefined
  /** Its trades' paths were asked for and didn't come. */
  lost: boolean
  /** It's the example agent's, not yours: nothing you do to it is sent. */
  example: boolean
  /** What to call it. The bar says Example in a `?demo=`; for a visitor on the page's plain address, this does. */
  name: string
  /** Where it stands: Learning, Ready, Trading. */
  its: (typeof STATES)[number]
  /** The example it's read from, for what your account answers elsewhere (its past prices). Null for one of your own. */
  ex: Example | null
}

export function useMine(): Mine {
  const h = useHx()
  const { v } = h
  const stranger = !h.demo && !v.preview && v.known && (!v.signedIn || v.guest)
  const example = h.example || stranger
  // A development preview has an account but no trades: it borrows the example's.
  const lent = example || v.preview != null
  // The one its address asked for. Unlocked on the page, it's still the same agent: its trades of its own are all to come.
  const which: ExampleState = h.demo === 'learning' ? 'learning' : h.demo === 'trading' || h.demo === 'ask' ? 'trading' : 'ready'
  const ex = useExample(lent ? which : null)
  const live = lent ? null : (v.me ?? null)
  const paths = useAgentPaths(live != null, live ? live.you.stats.trades + live.agent.stats.trades + live.agent.real.trades : 0)
  const me = lent ? (ex?.me ?? null) : live
  // One that didn't come is asked for again every few seconds. Until it comes, it still hasn't.
  const lost = useRef(false)
  if (me || lent) lost.current = false
  else if (v.known && !v.loading) lost.current = true
  return {
    state: me ? 'here' : lost.current ? 'failed' : 'loading',
    me,
    paths: lent ? ex?.paths : paths.data,
    lost: !lent && paths.isError,
    example,
    name: stranger ? 'Example agent' : 'Your agent',
    its: stranger ? STATE_OF[which] : h.ready.mode,
    ex,
  }
}

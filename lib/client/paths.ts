'use client'

import { useQuery } from '@tanstack/react-query'
import type { LuckStep } from '@/lib/agent/readiness'
import { limit } from './limit'

/** Each closed trade as it went, by its id (lib/agent/path.ts), and its odds against luck after each practice trade. */
export type AgentPaths = {
  you: Record<string, number[]>
  agent: Record<string, number[]>
  /** Its own trades with your money. */
  real: Record<string, number[]>
  climb: { steps: LuckStep[]; pot: number; need: number } | null
  /** How many of your real trades are still being read: a straight line until then. */
  waits?: number
}

/**
 * What the ring is wound from. `closed` is how many trades have closed (yours, its practice, its real ones): the paths
 * are asked for again when one more has, and once a minute while some are still being read, as after you first connect.
 */
export function useAgentPaths(on: boolean, closed: number) {
  return useQuery({
    queryKey: ['agent-paths', closed],
    queryFn: async (): Promise<AgentPaths> => {
      const res = await fetch('/api/agent/paths', { signal: limit(20_000) })
      if (!res.ok) throw new Error('paths')
      return res.json()
    },
    enabled: on,
    staleTime: Infinity,
    refetchInterval: q => (q.state.data?.waits ? 60_000 : false),
    placeholderData: old => old,
  })
}

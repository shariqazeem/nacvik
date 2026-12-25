'use client'

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Agents } from '@/components/screens/public/Agents'
import type { PublicAgent, PublicAgentCard } from '@/lib/client/agent'

/** The list as it will be, with these in it. `one`: all of the only one, as the server hands it over. */
export function AgentsLab({ agents, one = null }: { agents: PublicAgentCard[]; one?: PublicAgent | null }) {
  const qc = useQueryClient()
  useState(() => qc.setQueryData(['public', 'agents'], { agents }, { updatedAt: Date.now() + 600_000 }))
  return <Agents none={!agents.length} one={one} />
}

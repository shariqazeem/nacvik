'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { Agent } from '@/components/screens/agent/Agent'

/** The agent's page. A check can ask it to read everything again at once (`lab:again`), to go from one state to the next. */
export function AgentLab() {
  const qc = useQueryClient()
  useEffect(() => {
    let n = 0
    // Says when everything it asked for is here: a check changes its answers, asks, and looks once they're in.
    const again = async () => {
      await qc.invalidateQueries({ predicate: q => ['me', 'real', 'agent-paths', 'agent'].includes(String(q.queryKey[0])) })
      document.body.dataset.again = String(++n)
    }
    window.addEventListener('lab:again', again)
    return () => window.removeEventListener('lab:again', again)
  }, [qc])
  return <Agent />
}

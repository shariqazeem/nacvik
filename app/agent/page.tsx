import type { Metadata } from 'next'
import { AgentView } from '@/components/nacvik/AgentView'

export const metadata: Metadata = { title: 'Your agent' }

/** Your agent: the eight jobs of a trade, what it learned from you, and everything it did today. */
export default function Page() {
  return <AgentView />
}

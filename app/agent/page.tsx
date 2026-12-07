import type { Metadata } from 'next'
import { AgentPage } from '@/components/nacvik/AgentPage'

export const metadata: Metadata = { title: 'Your agent' }

/** Your agent: its steps, the six skills, its strategy, today, and Ask. */
export default function Page() {
  return <AgentPage />
}

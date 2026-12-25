import type { Metadata } from 'next'
import { Agent } from '@/components/screens/agent/Agent'

export const metadata: Metadata = { title: 'Your agent' }

/** Your agent: how far it is, what it does by which rules, and the button that hands it your money or takes it back. */
export default function Page() {
  return <Agent />
}

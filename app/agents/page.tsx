import type { Metadata } from 'next'
import { AgentsView } from '@/components/nacvik/desk/Agents'

export const metadata: Metadata = { title: 'Agents', description: 'Agents their traders made public on Nacvik: each one’s practice with practice money, and its trader’s real trades. Newest first.' }

/** Every agent its trader made public, newest first. Never ranked by profit. */
export default function Page() {
  return <AgentsView />
}

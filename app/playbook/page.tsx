import type { Metadata } from 'next'
import { ReplaysView } from '@/components/nacvik/Replays'

export const metadata: Metadata = { title: 'Playbook' }

/** The playbook: the course, your rules priced, every trade you closed (each one tap from What if), lessons on real charts. */
export default function Page() {
  return <ReplaysView />
}

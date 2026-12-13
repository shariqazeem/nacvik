import type { Metadata } from 'next'
import { ReplaysView } from '@/components/nacvik/Replays'

export const metadata: Metadata = { title: 'Learn' }

/** Learn: the five lessons, your closed trades each with its debrief and replay, and how a market moves. */
export default function Page() {
  return <ReplaysView />
}

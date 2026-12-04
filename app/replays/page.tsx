import type { Metadata } from 'next'
import { ReplaysView } from '@/components/nacvik/Replays'

export const metadata: Metadata = { title: 'Replays' }

/** Replays: every trade you closed, played back on its real candles, and lessons on real SOL charts. */
export default function Page() {
  return <ReplaysView />
}

import type { Metadata } from 'next'
import { Taking } from '@/components/screens/public/Taking'

export const metadata: Metadata = { title: 'An agent, passed on to you', robots: { index: false } }

/** What a link passes on, before you connect anything, and taking it. */
export default function Page() {
  return <Taking />
}

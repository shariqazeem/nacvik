import type { Metadata } from 'next'
import { Words } from '@/components/screens/words/Words'

export const metadata: Metadata = { title: 'How you trade' }

/** You say how you trade; it reads it back as rules, and tries them on the last 30 days before you give it them. */
export default function Page() {
  return <Words />
}

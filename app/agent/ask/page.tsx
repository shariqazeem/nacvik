import type { Metadata } from 'next'
import { Ask } from '@/components/screens/ask/Ask'

export const metadata: Metadata = { title: 'Ask your agent', robots: { index: false } }

/** Ask it about your trades, its rules or its practice. It answers from your record. */
export default function Page() {
  return <Ask />
}

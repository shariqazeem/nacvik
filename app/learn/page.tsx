import type { Metadata } from 'next'
import { Learn } from '@/components/screens/learn/Learn'

export const metadata: Metadata = { title: 'Learn' }

/** Learn: one trade, thought through in six lessons on the live chart, beside the market's last thirty days. */
export default function Page() {
  return <Learn />
}

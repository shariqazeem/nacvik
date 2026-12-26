import type { Metadata } from 'next'
import { Trade } from '@/components/screens/trade/Trade'

export const metadata: Metadata = { title: 'Trade' }

/** Trade: one market's chart, and one column that changes with what you do on it. */
export default function Page() {
  return <Trade />
}

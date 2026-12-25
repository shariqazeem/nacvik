import type { Metadata } from 'next'
import { TheirTrades } from '@/components/screens/public/Pages'

export const metadata: Metadata = { title: 'An agent, passed on to you', robots: { index: false } }

export default function Page() {
  return <TheirTrades />
}

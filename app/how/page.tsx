import type { Metadata } from 'next'
import { Landing } from '@/components/nacvik/Landing'

export const metadata: Metadata = { title: 'How it learns', description: 'One trade, played on a real chart: you trade, your agent watches, writes your rules, calls, asks, then trades on its own inside your limits.' }

/** The whole loop played on one trade: what the front door used to be, one tap from it now. */
export default function Page() {
  return <Landing />
}

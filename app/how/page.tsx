import type { Metadata } from 'next'
import { Landing } from '@/components/nacvik/Landing'

export const metadata: Metadata = { title: 'How it learns', description: 'Played on a real chart: you trade and your agent learns, it practises with practice money, it tells you when it’s ready, and you unlock it to trade inside your limits.' }

/** The whole loop played on one trade: what the front door used to be, one tap from it now. */
export default function Page() {
  return <Landing />
}

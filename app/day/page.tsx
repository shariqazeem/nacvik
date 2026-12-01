import type { Metadata } from 'next'
import { HardDay } from '@/components/day/HardDay'

export const metadata: Metadata = { title: 'Hard Days · Nacvik', description: 'Trade a real day from crypto history, blind, with $1,000 practice USDC.' }

/** Hard Days: the one you left, or a new one you haven't seen. */
export default function Page() {
  return <HardDay mode="free" />
}

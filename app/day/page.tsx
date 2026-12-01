import type { Metadata } from 'next'
import { HardDay } from '@/components/day/HardDay'

export const metadata: Metadata = { title: 'Hard Days · Nacvik', description: 'Trade a real day from crypto history, blind, with $1,000 practice USDC.' }

/** Hard Days: the one you left, a new one you haven't seen, or the next day of your Five. */
export default async function Page({ searchParams }: { searchParams: Promise<{ mode?: string }> }) {
  const { mode } = await searchParams
  return <HardDay key={mode ?? 'free'} mode={mode === 'exam' ? 'exam' : mode === 'daily' ? 'daily' : 'free'} />
}

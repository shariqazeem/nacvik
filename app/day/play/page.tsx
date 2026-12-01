import type { Metadata } from 'next'
import { HardDay } from '@/components/day/HardDay'

export const metadata: Metadata = { title: 'Hard Day · Nacvik', description: 'Trade a real day from crypto history, blind, with $1,000 practice USDC.' }

/** Playing a Hard Day: the one you left, a new one (of a kind, if you asked), today's, or the next of your Five. */
export default async function Page({ searchParams }: { searchParams: Promise<{ mode?: string; kind?: string }> }) {
  const { mode, kind } = await searchParams
  const m = mode === 'exam' ? 'exam' : mode === 'daily' ? 'daily' : 'free'
  const k = kind === 'crash' || kind === 'pump' || kind === 'quiet' ? kind : null
  return <HardDay key={`${m}:${k ?? ''}`} mode={m} kind={k} />
}

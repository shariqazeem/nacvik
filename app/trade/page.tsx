import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Trade } from '@/components/screens/trade/Trade'

export const metadata: Metadata = { title: 'Trade' }

/** Trade: one market's chart, and one column that changes with what you do on it. */
export default async function Page({ searchParams }: { searchParams: Promise<{ start?: string }> }) {
  // Where the first lessons were: they're on Learn now.
  if ((await searchParams).start != null) redirect('/learn')
  return <Trade />
}

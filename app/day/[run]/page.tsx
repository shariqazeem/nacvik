import type { Metadata } from 'next'
import { DayRun } from '@/components/day/DayRun'

export const metadata: Metadata = { title: 'Your Hard Day · Nacvik' }

export default async function Page({ params }: { params: Promise<{ run: string }> }) {
  const { run } = await params
  return <DayRun id={Number(run)} />
}

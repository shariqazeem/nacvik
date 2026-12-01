import type { Metadata } from 'next'
import { DaysHub } from '@/components/day/DaysHub'

export const metadata: Metadata = { title: 'Hard Days · Nacvik', description: 'Real days from crypto history, played blind with practice USDC: today’s day, crashes, pumps and quiet days, and your record.' }

export default function Page() {
  return <DaysHub />
}

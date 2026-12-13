import type { Metadata } from 'next'
import { LearnDesk } from '@/components/nacvik/desk/LearnDesk'

export const metadata: Metadata = { title: 'Learn' }

/** Learn: your last trade as the page (its replay, its lesson, what you and your agent learned), the five, and how a market moves. */
export default function Page() {
  return <LearnDesk />
}

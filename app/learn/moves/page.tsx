import type { Metadata } from 'next'
import { Moves } from '@/components/screens/learn/Moves'

const description = 'How far a market goes in a normal day and in a bad one, counted from its last 90 days. Drag the line, and see how many of them would have hit your stop.'

export const metadata: Metadata = {
  title: 'How a market moves',
  description,
  openGraph: { title: 'How a market moves · Nacvik', description },
  alternates: { canonical: '/learn/moves' },
}

/** How a market moves: its last ninety days, and how many of them went as far as the line. */
export default function Page() {
  return <Moves />
}

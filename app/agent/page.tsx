import type { Metadata } from 'next'
import { Desk } from '@/components/nacvik/Desk'

export const metadata: Metadata = { title: 'Your agent' }

/** Your agent: the desk with its sheet open over it (its steps, the six skills, its strategy, today, Ask). */
export default function Page() {
  return <Desk />
}

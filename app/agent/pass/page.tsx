import type { Metadata } from 'next'
import { PassOn } from '@/components/nacvik/desk/PassOn'

export const metadata: Metadata = { title: 'Pass it on', robots: { index: false } }

/** Pass your agent on: one link for one person, and your links. */
export default function Page() {
  return <PassOn />
}

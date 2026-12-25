import type { Metadata } from 'next'
import { Share } from '@/components/screens/share/Share'

export const metadata: Metadata = { title: 'Pass it on', robots: { index: false } }

/** Pass your agent on: one link for one person, and your links. It's Share, opened on one person. */
export default function Page() {
  return <Share to="one" />
}

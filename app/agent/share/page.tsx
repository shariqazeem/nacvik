import type { Metadata } from 'next'
import { Share } from '@/components/screens/share/Share'

export const metadata: Metadata = { title: 'Share your agent', robots: { index: false } }

/** Your agent in public, or passed on to one person. */
export default function Page() {
  return <Share />
}

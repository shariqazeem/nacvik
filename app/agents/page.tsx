import type { Metadata } from 'next'
import { Agents } from '@/components/screens/public/Agents'
import { publicNames } from '@/lib/agent/public'
import { one } from '../r/[name]/one'

export const metadata: Metadata = { title: 'Agents', description: 'Agents their traders made public on Nacvik: each one’s practice with practice money, and its trader’s real trades. Newest first.' }

// Whether there's anybody is known before the page is sent: nobody and one alone are other pictures than a list
// (components/screens/public/Nobody.tsx and Alone.tsx).
export const dynamic = 'force-dynamic'

/** Every agent its trader made public, newest first. Never ranked by profit. */
export default function Page() {
  const two = publicNames(2)
  return <Agents none={!two.length} one={two.length === 1 ? one(two[0].name) : null} />
}

import type { Metadata } from 'next'
import { Markets } from '@/components/screens/markets/Markets'

export const metadata: Metadata = { title: 'Markets' }

/** Every market there is to trade. */
export default function Page() {
  return <Markets />
}

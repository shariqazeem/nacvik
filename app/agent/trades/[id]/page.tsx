import type { Metadata } from 'next'
import { Past } from '@/components/screens/past/Past'

export const metadata: Metadata = { title: 'One trade' }

/** One trade played back, on the candles it came from: y12 is yours, p34 its practice, r56 its real one. */
export default function Page() {
  return <Past />
}

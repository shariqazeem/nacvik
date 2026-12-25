import type { Metadata } from 'next'
import { Test } from '@/components/screens/test/Test'

export const metadata: Metadata = { title: 'Live test' }

/** Ten small trades with your own USDC, before it's ready. */
export default function Page() {
  return <Test />
}

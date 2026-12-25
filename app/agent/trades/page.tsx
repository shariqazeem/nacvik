import type { Metadata } from 'next'
import { Trades } from '@/components/screens/past/Trades'

export const metadata: Metadata = { title: 'Trades' }

/** Every trade there is: yours, its practice, and its real ones. */
export default function Page() {
  return <Trades />
}

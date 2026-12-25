import type { Metadata } from 'next'
import { Account } from '@/components/screens/account/Account'

export const metadata: Metadata = { title: 'Your account' }

/** Your account: what's in it, where it went, and what your agent may do with it. */
export default function Page() {
  return <Account />
}

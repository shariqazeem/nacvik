import type { Metadata } from 'next'
import { AccountDesk } from '@/components/nacvik/desk/AccountDesk'

export const metadata: Metadata = { title: 'Your account' }

/** Your account: add, withdraw, your limits, your orders. */
export default function Page() {
  return <AccountDesk />
}

import type { Metadata } from 'next'
import { Read } from '@/components/screens/read/Read'

const description = 'Paste a Solana address that trades on Pacifica. See how it trades, what makes it money and what costs it. No wallet, and nothing is saved.'

export const metadata: Metadata = {
  title: 'Read any trader',
  description,
  openGraph: { title: 'Read any trader · Nacvik', description },
  alternates: { canonical: '/read' },
}

/** Read any trader by address: how they trade, with no wallet and nothing saved. */
export default function Page() {
  return <Read />
}

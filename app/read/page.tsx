import type { Metadata } from 'next'
import { ReadAddress } from '@/components/nacvik/ReadAddress'

const description = 'Paste a Solana address that trades on Pacifica. Your agent reads its trades and tells you what pays you, what costs you, and the rules it would start from. Read only; nothing is saved.'

export const metadata: Metadata = {
  title: 'Read your trades',
  description,
  openGraph: { title: 'Read your trades · Nacvik', description },
  alternates: { canonical: '/read' },
}

/** Read my trades by address: any Pacifica trader sees how they trade, with no wallet and nothing saved. */
export default function Page() {
  return <ReadAddress />
}

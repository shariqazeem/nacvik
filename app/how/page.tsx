import type { Metadata } from 'next'
import { How } from '@/components/screens/how/How'
import { BUILDER, feeWords } from '@/lib/live/builder'

const description = 'You chart and trade perps on Solana. Your agent learns from your trades or takes your setup, practises until it beats luck, and trades for you once you unlock it.'

export const metadata: Metadata = {
  title: 'How it works',
  description,
  openGraph: { title: 'How it works · Nacvik', description },
  alternates: { canonical: '/how' },
}

/** The whole of it in five steps, on the app's own chart, dot and ring (components/screens/how/How.tsx). */
export default function Page() {
  return <How fee={BUILDER && feeWords(BUILDER.fee)} />
}

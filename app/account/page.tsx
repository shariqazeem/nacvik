import type { Metadata } from 'next'
import { PassView } from '@/components/nacvik/PassView'

export const metadata: Metadata = { title: 'The handover' }

/** The handover: the evidence, who trades, the limits, your real account and your money, as one page. */
export default function Page() {
  return <PassView />
}

import type { Metadata } from 'next'
import { Risks } from '@/components/screens/legal/Risks'

const description = 'What can go wrong when you trade perps on Nacvik, yourself or through your agent, in plain words.'

export const metadata: Metadata = {
  title: 'Risks',
  description,
  openGraph: { title: 'Risks · Nacvik', description },
  alternates: { canonical: '/risks' },
}

/** The risks, in one place. Its words are in components/screens/legal/Risks.tsx. */
export default function Page() {
  return <Risks />
}

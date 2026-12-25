import type { Metadata } from 'next'
import { Privacy } from '@/components/screens/legal/Privacy'

const description = 'What Nacvik keeps about you, who else sees it, and for how long. No ads, no trackers, no email.'

export const metadata: Metadata = {
  title: 'What Nacvik keeps',
  description,
  openGraph: { title: 'What Nacvik keeps · Nacvik', description },
  alternates: { canonical: '/privacy' },
}

/** What the server keeps and who else sees it. Its words are in components/screens/legal/Privacy.tsx. */
export default function Page() {
  return <Privacy />
}

import { Privacy } from '@/components/screens/legal/Privacy'
import { shared } from '@/lib/share'

export const metadata = shared({
  title: 'What Nacvik keeps',
  description: 'What Nacvik keeps about you, who else sees it, and for how long. No ads, no trackers, no email.',
  path: '/privacy',
})

/** What the server keeps and who else sees it. Its words are in components/screens/legal/Privacy.tsx. */
export default function Page() {
  return <Privacy />
}

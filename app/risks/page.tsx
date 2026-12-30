import { Risks } from '@/components/screens/legal/Risks'
import { shared } from '@/lib/share'

export const metadata = shared({
  title: 'Risks',
  description: 'What can go wrong when you trade perps on Nacvik, yourself or through your agent, in plain words.',
  path: '/risks',
})

/** The risks, in one place. Its words are in components/screens/legal/Risks.tsx. */
export default function Page() {
  return <Risks />
}

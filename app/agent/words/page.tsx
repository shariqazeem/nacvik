import { Words } from '@/components/screens/words/Words'
import { shared } from '@/lib/share'

export const metadata = shared({
  title: 'Type how you trade',
  headline: 'Type how you trade, see its last 30 days',
  description: 'Write your setup in plain words. You see its rules and every trade it would have made in the last 30 days, after fees. Free, and no wallet needed.',
  path: '/agent/words',
})

/** You say how you trade; it reads it back as rules, and tries them on the last 30 days before you give it them. */
export default function Page() {
  return <Words />
}

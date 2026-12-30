import { Read } from '@/components/screens/read/Read'
import { shared } from '@/lib/share'

export const metadata = shared({
  title: 'Read any trader',
  description: 'Paste a Solana address that trades on Pacifica. See how it trades, what makes it money and what costs it. No wallet, and nothing is saved.',
  path: '/read',
})

/** Read any trader by address: how they trade, with no wallet and nothing saved. */
export default function Page() {
  return <Read />
}

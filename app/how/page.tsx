import type { Metadata } from 'next'
import { Home } from '@/components/screens/home/Home'

export const metadata: Metadata = { title: 'How it works' }

/** The home a stranger sees, for anyone: with an account the front door is Trade. */
export default function Page() {
  return <Home />
}

import type { Metadata } from 'next'
import { Rules } from '@/components/screens/rules/Rules'

export const metadata: Metadata = { title: 'Its rules' }

/** What it trades by, where each rule came from, and what its other values would have made. */
export default function Page() {
  return <Rules />
}

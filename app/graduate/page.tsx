import type { Metadata } from 'next'
import { Graduate } from '@/components/graduate/Graduate'

export const metadata: Metadata = { title: 'Graduate · Nacvik', description: 'Your graduation curve and your agent’s: clean trades fill them, the Five finishes them, and live opens at 100.' }

export default function Page() {
  return <Graduate />
}

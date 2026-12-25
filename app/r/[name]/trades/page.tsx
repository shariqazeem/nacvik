import type { Metadata } from 'next'
import { TheirTrades } from '@/components/screens/public/Pages'
import { decode } from '../one'

type Props = { params: Promise<{ name: string }> }
export const generateMetadata = async ({ params }: Props): Promise<Metadata> => ({ title: `${decode((await params).name)}’s agent: its trades` })

/** Every trade a public agent has made, and its trader’s: practice and real, losses too. */
export default function Page() {
  return <TheirTrades />
}

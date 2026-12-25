import type { Metadata } from 'next'
import { TheirTrade } from '@/components/screens/public/Pages'
import { decode } from '../../one'

type Props = { params: Promise<{ name: string }> }
export const generateMetadata = async ({ params }: Props): Promise<Metadata> => ({ title: `A trade of ${decode((await params).name)}’s agent` })

/** One of them, on the candles it came from. */
export default function Page() {
  return <TheirTrade />
}

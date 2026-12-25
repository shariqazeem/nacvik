import type { Metadata } from 'next'
import { TheirRules } from '@/components/screens/public/Pages'
import { decode } from '../one'

type Props = { params: Promise<{ name: string }> }
export const generateMetadata = async ({ params }: Props): Promise<Metadata> => ({ title: `${decode((await params).name)}’s agent: its rules` })

/** What a public agent trades by. */
export default function Page() {
  return <TheirRules />
}

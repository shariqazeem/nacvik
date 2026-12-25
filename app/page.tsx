import { redirect } from 'next/navigation'
import { Front } from '@/components/screens/home/Front'

/** The front page: Trade for your own account, the front door for everyone else. */
export default async function Page({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  // An older link to a market on the front door goes to that market's chart.
  const { m } = await searchParams
  if (m) redirect(`/trade?m=${encodeURIComponent(m)}`)
  return <Front />
}

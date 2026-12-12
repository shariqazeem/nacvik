import { redirect } from 'next/navigation'
import { Home } from '@/components/nacvik/Home'

/** Home: Today for your own account; for everyone else, the live chart with your agent drawing and lesson one. */
export default async function Page({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  // An older link to a market on the front door goes to that market's chart.
  const { m } = await searchParams
  if (m) redirect(`/trade?m=${encodeURIComponent(m)}`)
  return <Home />
}

import { redirect } from 'next/navigation'

/** Trade lives at the front door now; the market in the address comes along. */
export default async function TradePage({ searchParams }: { searchParams: Promise<{ m?: string }> }) {
  const { m } = await searchParams
  redirect(m ? `/?m=${encodeURIComponent(m)}` : '/')
}

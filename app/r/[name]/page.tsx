import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { publicAgent } from '@/lib/agent/public'
import { PublicDesk } from '@/components/nacvik/desk/PublicDesk'

type Props = { params: Promise<{ name: string }> }
export const dynamic = 'force-dynamic'

const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}$${Math.abs(n).toFixed(2)}`
/** The name as typed in the address; a malformed one is shown as it came, and matches no agent. */
const decode = (name: string) => {
  try {
    return decodeURIComponent(name)
  } catch {
    return name
  }
}
const read = (name: string) => {
  try {
    return publicAgent(decode(name))
  } catch {
    return null
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { name } = await params
  const a = read(name)
  if (!a) return { title: 'No public agent by that name', description: 'Agents on Nacvik are public only when their trader chooses.', robots: { index: false } }
  const c = a.calls
  const y = a.real.you
  const record = c.trades
    ? `Its practice, with practice money on live prices: ${c.trades} trades for ${signed(c.pnl)}. Its trader’s real trades: ${y.trades} for ${signed(y.pnl)}.`
    : `Its trader’s real trades: ${y.trades} for ${signed(y.pnl)}. The agent has no closed practice trades yet.`
  const real = a.orders.length ? `${a.orders.length} real ${a.orders.length === 1 ? 'order' : 'orders'} on Solana, each with its stop.` : 'No real orders yet.'
  const title = `${a.name}’s agent`
  const description = `${record} ${real}`
  return { title, description, openGraph: { title: `${title} · Nacvik`, description }, twitter: { card: 'summary_large_image', title: `${title} · Nacvik`, description } }
}

/** An agent in public: its record, its rules, its steps and its real orders. Opt-in by its trader. Read on the server, so it arrives filled; a name with no public agent answers 404. */
export default async function Page({ params }: Props) {
  const { name } = await params
  const a = read(name)
  if (!a) notFound()
  return <PublicDesk name={decode(name)} initial={a} />
}

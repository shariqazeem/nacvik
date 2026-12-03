import type { Metadata } from 'next'
import { publicAgent } from '@/lib/agent/public'
import { PublicAgentView } from '@/components/nacvik/PublicAgent'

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
  const p = a.practice
  const practice = p.agent.trades
    ? `On practice USDC it made ${p.agent.trades} ${p.agent.trades === 1 ? 'trade' : 'trades'} for ${signed(p.agent.pnl)}; its trader made ${p.you.trades} for ${signed(p.you.pnl)}.`
    : `Its trader made ${p.you.trades} practice ${p.you.trades === 1 ? 'trade' : 'trades'} for ${signed(p.you.pnl)}; the agent has no closed trades yet.`
  const real = a.orders.length ? `${a.orders.length} real ${a.orders.length === 1 ? 'order' : 'orders'} on Pacifica, each with its stop.` : 'No real orders yet.'
  const title = `${a.name}’s agent`
  const description = `${practice} ${real}`
  return { title, description, openGraph: { title: `${title} · Nacvik`, description }, twitter: { card: 'summary_large_image', title: `${title} · Nacvik`, description } }
}

/** An agent in public: its record, its rules, its steps and its real orders. Opt-in by its trader. Read on the server, so it arrives filled. */
export default async function Page({ params }: Props) {
  const { name } = await params
  return <PublicAgentView name={decode(name)} initial={read(name)} />
}

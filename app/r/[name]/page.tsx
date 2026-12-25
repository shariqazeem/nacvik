import type { Metadata } from 'next'
import { Someone } from '@/components/screens/public/Someone'
import { cardOf } from '@/lib/og/agent'
import { one } from './one'

type Props = { params: Promise<{ name: string }> }
export const dynamic = 'force-dynamic'

const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}$${Math.abs(n).toFixed(2)}`

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { name } = await params
  const a = one(name)
  if (!a) return { title: 'No public agent by that name', description: 'Agents on Nacvik are public only when their trader chooses.', robots: { index: false } }
  // The same numbers as its page and its card (lib/og/agent.tsx): "8 trades with real USDC, +$1.56. 51 trades in practice, +$37.02."
  const record = cardOf(a).facts.map(f => `${f.words}${f.pnl == null ? '' : ` ${signed(f.pnl)}`}.`)
  const title = `${a.name}, an AI trading agent`
  const description = [...record, 'Every trade on its candles, losses too, and the rules it goes by.'].join(' ')
  return { title, description, openGraph: { title: `${title} · Nacvik`, description }, twitter: { card: 'summary_large_image', title: `${title} · Nacvik`, description } }
}

/** An agent in public: its record, its rules, its steps and its real orders. Opt-in by its trader. Read on the server, so it arrives filled; a name with no public agent answers 404. */
export default function Page() {
  // It has it from the layout.
  return <Someone />
}

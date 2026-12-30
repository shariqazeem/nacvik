import { Trade } from '@/components/screens/trade/Trade'
import { shared } from '@/lib/share'

export const metadata = shared({
  title: 'Trade',
  headline: 'Chart and trade perps on Solana',
  description: 'A free chart with sixteen indicators, drawing tools and alerts on your phone. No wallet needed to look around. Like a setup? Your AI agent can trade it when you can’t.',
  path: '/trade',
})

/** Trade: one market's chart, and one column that changes with what you do on it. */
export default function Page() {
  return <Trade />
}

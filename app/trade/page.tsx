import type { Metadata } from 'next'
import { TradeScreen } from '@/components/nacvik/trade/TradeScreen'

export const metadata: Metadata = { title: 'Trade' }

/** Trade: the market, one chart with your agent's machine working on it, and one panel that changes job. */
export default function Page() {
  return <TradeScreen />
}

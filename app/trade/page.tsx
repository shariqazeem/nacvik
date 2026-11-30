import { Suspense } from 'react'
import { TradeScreen } from '@/components/trade/TradeScreen'

export const metadata = { title: 'Trade' }

export default function TradePage() {
  return (
    <Suspense>
      <TradeScreen />
    </Suspense>
  )
}

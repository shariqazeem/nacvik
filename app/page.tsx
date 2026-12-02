import { Suspense } from 'react'
import { TradeScreen } from '@/components/trade/TradeScreen'

/** Home is the trade: a real chart, the trade as one sentence, practice or real money. */
export default function Page() {
  return (
    <Suspense>
      <TradeScreen />
    </Suspense>
  )
}

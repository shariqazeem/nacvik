'use client'

import { TradeScreen } from './trade/TradeScreen'
import { TodayView } from './Today'
import { useHx } from './state'

/** Home picks once the session has answered, so it never shows a visitor's screen to you, or yours to them. */
export function Home() {
  const h = useHx()
  if (h.home === 'wait') return <div className="min-h-[60vh]" aria-busy="true" />
  return h.home === 'today' ? <TodayView /> : <TradeScreen home />
}

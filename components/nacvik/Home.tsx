'use client'

import { Landing } from './Landing'
import { TradeScreen } from './trade/TradeScreen'
import { TodayView } from './Today'
import { useHx } from './state'

/**
 * Home picks once the session has answered, so it never shows a visitor's screen to you, or yours to them: your
 * Today, or for a visitor the landing (its whole loop, played), while Trade stays the live chart.
 */
export function Home() {
  const h = useHx()
  if (h.home === 'wait') return <div className="min-h-[60vh]" aria-busy="true" />
  if (h.home === 'landing') return <Landing />
  return h.home === 'today' ? <TodayView /> : <TradeScreen home />
}

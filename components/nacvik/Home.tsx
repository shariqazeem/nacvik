'use client'

import { DeskView } from './desk/DeskView'
import { Visitor } from './desk/Visitor'
import { TradeScreen } from './trade/TradeScreen'
import { useHx } from './state'

/**
 * Home picks once the session has answered, so it never shows a visitor's screen to you, or yours to them: your
 * Desk, or for a visitor the live front door, while a trade demo opens on the chart.
 */
export function Home() {
  const h = useHx()
  if (h.home === 'wait') return <div className="min-h-[60vh]" aria-busy="true" />
  if (h.home === 'landing') return <Visitor />
  return h.home === 'today' ? <DeskView /> : <TradeScreen home />
}

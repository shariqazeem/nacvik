import { pricesFor } from '@/lib/markets/universe'
import { allOpen, closePosition, mergeContext, positionById, type Position } from '@/lib/practice/book'
import type { TradeContext } from './market-read'
import { leftWords, type WentWith } from './own'
import { leavesNow } from './read'
import { afterClose } from './trader'

/**
 * Your agent's practice trades, closed by the way out you gave it ("sell when RSI is over 70", "after 4 hours"): the engine
 * looks once a minute, before it looks for a new trade. Each leaves by the one it went in with, also when its rules have
 * changed or its practice has stopped since. Its stop and its take profit close it from ./practice/book.ts all the while,
 * and with real money the same is done in lib/live/closes.ts.
 */
export async function leavePractice(): Promise<number> {
  let n = 0
  for (const p of allOpen()) {
    const leave = wayOut(p)
    if (!leave) continue
    try {
      const left = await leavesNow(p.market_id.slice(4), leave, p.side, p.opened_at * 1000)
      const price = left && (await pricesFor([p.market_id], 1_000)).get(p.market_id)?.price
      // Its stop may have closed it while the candles were read.
      const now = price ? positionById(p.id) : null
      if (!left || !price || now?.status !== 'open') continue
      mergeContext(p.id, { left: leftWords({ leave }, left) })
      afterClose(closePosition(now, price, 'rule'))
      n++
    } catch (e) {
      // One pair that can't be read never stops the others: the next look asks again.
      console.error('leave', e instanceof Error ? e.message : e)
    }
  }
  return n
}

function wayOut(p: Position): WentWith | null {
  if (p.who !== 'agent' || !p.context || !p.market_id.startsWith('pac-')) return null
  try {
    return (JSON.parse(p.context) as TradeContext).leave ?? null
  } catch {
    return null
  }
}

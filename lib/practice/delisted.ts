import { now } from '@/lib/db'
import { keptCandles } from '@/lib/markets/history'
import { pacMarkets } from '@/lib/markets/pacifica'
import { closePosition, mergeContext, positionById, type Position } from './book'

/**
 * A practice trade on a pair the exchange has taken off its list has no price any more: nothing would ever reach its stop
 * or its target, so it would stay open for good and count as lost against its odds. A day after its last price it ends
 * there. One that is still listed waits, however long the prices are out; and so does everything while the list can't be read.
 */
export async function endIfDelisted(p: Position): Promise<Position | null> {
  // It pays funding for every full hour there's a price, so that is about when the last one was.
  if (p.status !== 'open' || !p.market_id.startsWith('pac-') || now() - p.funded_at < 25 * 3600) return null
  const symbol = p.market_id.slice(4)
  const list = await pacMarkets().catch(() => [])
  if (!list.length || list.some(m => m.symbol === symbol)) return null
  const candles = keptCandles(symbol)
  mergeContext(p.id, { delisted: true })
  return closePosition(positionById(p.id) ?? p, candles[candles.length - 1]?.c ?? p.entry, 'manual')
}

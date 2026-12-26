import { now } from '@/lib/db'
import { pricesFor } from '@/lib/markets/universe'
import { withPriority } from '@/lib/markets/pacbudget'
import { coached } from './coach'
import { styleFor, yourLevelsFor } from './marks'
import { nearestOf } from './nearest'
import { spanWords } from './own'
import { readMarket } from './read'
import { zoneHalfOf } from './style'
import { afterLoss, agentOf, practiceToday } from './trader'

/**
 * What an agent waits for at this moment: the pair that's nearest to a trade by its rules, and what's still missing there.
 * It reads the same candles and decides by the same rules as its next look will (./trader.ts), and it opens nothing.
 */
export type Watching = {
  near: { id: string; symbol: string; side: 'long' | 'short'; words: string } | null
  /** Its practice opens nothing before this has passed: today's trades are used up, or it waits after a loss. */
  held: string | null
}

/** As many of its pairs as it's worth reading for one line. */
const PAIRS = 8
/** A page asks every half a minute, and a second page of the same account gets the same answer. */
const KEPT = 15
const kept = new Map<string, { at: number; sig: string; out: Promise<Watching> }>()

export function watchingNow(wallet: string): Promise<Watching> {
  const learned = agentOf(wallet)?.learned?.strategy
  if (!learned) return Promise.resolve({ near: null, held: null })
  const { strategy: s } = coached(wallet, learned, 'practice')
  const sig = JSON.stringify(s)
  const had = kept.get(wallet)
  if (had && had.sig === sig && now() - had.at < KEPT) return had.out
  const out = look(wallet, s)
  if (kept.size > 2_000) kept.clear()
  kept.set(wallet, { at: now(), sig, out })
  out.catch(() => kept.delete(wallet))
  return out
}

async function look(wallet: string, s: Parameters<typeof nearestOf>[0]): Promise<Watching> {
  const today = practiceToday(wallet, s, false)
  const until = afterLoss(wallet, s)
  const held = today.full
    ? `It has made its ${today.day.inAll === 1 ? 'one practice trade' : `${today.day.inAll} practice trades`} for today. It goes on at 00:00 UTC.`
    : until != null
      ? `It waits ${s.cooldownMin === 60 ? 'an hour' : spanWords(s.cooldownMin)} after a loss, until ${new Date(until * 1000).toISOString().slice(11, 16)} UTC.`
      : null
  const pairs = s.markets.filter(m => m.id.startsWith('pac-')).slice(0, PAIRS)
  const prices = await pricesFor(pairs.map(p => p.id), 5_000)
  const half = zoneHalfOf(styleFor(wallet))
  // It's a line on a page: charts and orders come first when the exchange's window is tight.
  const reads = await withPriority('background', () =>
    Promise.all(
      pairs.map(async ({ id, symbol }) => {
        const price = prices.get(id)?.price
        const read = price ? await readMarket(id, price, yourLevelsFor(wallet, symbol, price), half, s.own) : null
        return read && { id, symbol, read }
      }),
    ),
  )
  const near = nearestOf(s, reads.filter(x => x != null))
  return { near: near && { id: near.id, symbol: near.symbol, side: near.side, words: near.on }, held }
}

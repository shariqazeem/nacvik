import { COINGECKO_ID } from '@/lib/coingecko'
import { db, now } from '@/lib/db'
import { pacMarkets, pacPrices } from '@/lib/markets/pacifica'
import { inheritedOf } from './inherit'
import { countedFrom } from './since'
import { taughtOf } from './taught'
import { signed, step } from './steps'
import { BUSY_MAX, BUSY_USD, pairRecord, type Pair, type PairRecord } from './pairrecord'

/**
 * Where its practice goes beyond your pairs, and what it keeps from it. Each minute it looks at your pairs and a few
 * of the busiest in turn (the same few for every agent, so a market is read once for all of them). A pair where its
 * last practice trades lost rests for a week. A pair where its practice holds up is one it may trade for real once
 * you unlock it. Your own pairs never rest: that's where you'd have it trade.
 */

export * from './pairrecord'

/**
 * When its practice of the strategy it trades by now began: when it wrote one from your trades, took one passed on to
 * you, was given one in your words, went back from those, or wrote its own again with another way in (./since.ts).
 * 0 without a strategy.
 */
export function practiceFrom(wallet: string): number {
  const a = db().prepare("SELECT started_at, json_extract(learned, '$.strategy') IS NOT NULL AS has FROM agents WHERE wallet = ?").get(wallet) as { started_at: number | null; has: number } | undefined
  if (!a?.has) return 0
  const inh = inheritedOf(wallet)
  return Math.max(inh?.keep === 'theirs' ? inh.since : (a.started_at ?? 0), taughtOf(wallet)?.since ?? 0, countedFrom(wallet))
}

/** Its practice record on each pair: on the basics, or on your strategy since `from`. Newest first. */
export function pairRecords(wallet: string, o: { basics: boolean; from?: number }, at = now()): PairRecord[] {
  const rows = db()
    .prepare(
      "SELECT symbol, pnl, closed_at AS closedAt FROM positions WHERE wallet = ? AND who = 'agent' AND status = 'closed' AND opened_at >= ? AND COALESCE(CASE WHEN json_valid(context) THEN json_extract(context, '$.basics') END, 0) = ? ORDER BY closed_at DESC, id DESC LIMIT 500",
    )
    .all(wallet, o.basics ? 0 : (o.from ?? practiceFrom(wallet)), o.basics ? 1 : 0) as { symbol: string; pnl: number | null; closedAt: number }[]
  const by = new Map<string, typeof rows>()
  for (const r of rows) by.set(r.symbol, [...(by.get(r.symbol) ?? []), r])
  return [...by].map(([s, list]): PairRecord => ({ ...pairRecord(s, list, at), ...(COINGECKO_ID[s] ? {} : { unpriced: true }) })).sort((a, b) => b.last - a.last)
}

/**
 * The busiest pairs, read every ten minutes: perps only, by the last 24 hours' volume, and only where its practice could
 * become a real trade. Every real order of its is checked against CoinGecko's price (lib/live/pricecheck.ts), so stocks,
 * gold and oil aren't practised on unless they're pairs of yours. Empty when the read fails.
 */
let busy: { at: number; list: Pair[] } | null = null
export async function busyPairs(): Promise<Pair[]> {
  if (busy && Date.now() - busy.at < 10 * 60_000) return busy.list
  try {
    const [markets, prices] = await Promise.all([pacMarkets(), pacPrices(30_000)])
    const list = markets
      .filter(m => !m.symbol.includes('-') && COINGECKO_ID[m.symbol])
      .map(m => ({ m, v: prices.get(m.symbol)?.volume24h ?? 0 }))
      .filter(x => x.v >= BUSY_USD)
      .sort((a, b) => b.v - a.v)
      .slice(0, BUSY_MAX)
      .map(({ m }) => ({ id: `pac-${m.symbol}`, symbol: m.symbol, maxLeverage: m.maxLeverage }))
    busy = { at: Date.now(), list }
    return list
  } catch {
    return busy?.list ?? []
  }
}

const isBasics = (context: string | null) => {
  try {
    return Boolean(context && (JSON.parse(context) as { basics?: boolean }).basics)
  } catch {
    return false
  }
}
const dayOf = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/** After one of its practice trades closes: a pair that starts resting, or one its practice of your strategy earned, is said once. */
export function pairNews(p: { wallet: string; symbol: string; context: string | null }) {
  try {
    const basics = isBasics(p.context)
    const from = basics ? 0 : practiceFrom(p.wallet)
    const rec = pairRecords(p.wallet, { basics, from }).find(r => r.symbol === p.symbol)
    if (!rec) return
    // Your own pairs never rest and are never earned: they're where it trades already.
    const own = basics ? undefined : (db().prepare("SELECT json_extract(learned, '$.strategy.markets') AS m FROM agents WHERE wallet = ?").get(p.wallet) as { m: string | null } | undefined)
    if (((own?.m ? JSON.parse(own.m) : []) as Pair[]).some(x => x.symbol === p.symbol)) return
    if (rec.resting && rec.until) {
      step(p.wallet, 'practice', 'learn', `I’m leaving ${p.symbol} until ${dayOf(rec.until)}: my last ${rec.recentTrades} practice trades there made ${signed(rec.recent)} after fees.`, { key: `rest:${p.symbol}:${rec.until}`, ref: { symbol: p.symbol } })
      return
    }
    if (basics || !rec.earned) return
    step(p.wallet, 'practice', 'learn', `My practice of your strategy on ${p.symbol} holds up: ${rec.trades} trades, ${signed(rec.pnl)} after fees. Once you unlock me, I can trade ${p.symbol} for real too.`, { key: `earn:${p.symbol}:${from}`, ref: { symbol: p.symbol } })
  } catch {
    // Its record is read again at the next close.
  }
}

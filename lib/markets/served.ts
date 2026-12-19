import { lastGood, lastGoodOrRetry, type LastGood, type TooOld } from './lastgood'
import { waitTurn } from './pacbudget'
import { MarketDataError } from './pacifica'
import { candlesFor, getMarket, listPerps, pricesFor, searchMarkets, trendingTokens } from './universe'
import type { Candle, Market, Tf } from './types'

/**
 * What the market screens are served: every market, one market, its candles and live prices, each through
 * the last good answer (lib/markets/lastgood.ts). The routes and the warm-up at start (instrumentation.ts)
 * both go through here, so they share the same answers. Never for orders: they read fresh prices.
 */

export const MARKET_ID = /^(pac|sol)-[A-Za-z0-9]{1,64}$/

/**
 * Past these ages a kept answer isn't served first: the request waits a moment for a fresh one (see
 * lastGood). Prices go old fastest; an hour candle a few minutes old still draws the same chart.
 */
const WAIT = 2_500
const OLD = {
  prices: { afterMs: 10_000, waitMs: WAIT },
  market: { afterMs: 30_000, waitMs: WAIT },
  markets: { afterMs: 60_000, waitMs: WAIT },
  candlesShort: { afterMs: 60_000, waitMs: WAIT },
  candles: { afterMs: 5 * 60_000, waitMs: WAIT },
} satisfies Record<string, TooOld>

export type Listing = { perps: Market[]; trending: Market[] }
export type PriceNow = { price: number; change24h: number | null; funding: number | null }

/** Every perp and what's trending on Solana; cold with Pacifica failing, one more quick try. */
export function marketsServed(): Promise<LastGood<Listing>> {
  return lastGoodOrRetry(
    'markets',
    5_000,
    async () => {
      const [perps, trending] = await Promise.all([listPerps(), trendingTokens()])
      return { perps, trending }
    },
    v => v.perps.some(m => (m.price ?? 0) > 0),
    OLD.markets,
  )
}

/** Perps and Solana tokens matching what you typed. */
export function searchServed(q: string): Promise<LastGood<Market[]>> {
  return lastGood(`markets:q:${q.toLowerCase()}`, 60_000, () => searchMarkets(q))
}

/** One market with its price (null when there's no such market); cold with Pacifica failing, one more quick try. */
export function marketServed(id: string): Promise<LastGood<Market | null>> {
  return lastGoodOrRetry(`market:${id}`, 3_000, () => getMarket(id), m => m != null && (m.price ?? 0) > 0, OLD.market)
}

/** A market's candles, oldest first; cold with Pacifica failing, one more quick try. */
export function candlesServed(id: string, tf: Tf, limit = 200): Promise<LastGood<Candle[]>> {
  const short = tf === '5m' || tf === '15m'
  return lastGoodOrRetry(`candles:${id}:${tf}:${limit}`, short ? 10_000 : 30_000, () => candlesWaiting(id, tf, limit), v => v.length > 0, short ? OLD.candlesShort : OLD.candles)
}

/**
 * When Pacifica's window is spent, a chart's candles wait for its turn (up to 8 s) instead of failing at once:
 * a market you just opened draws as soon as the window refreshes, not on the screen's next try.
 */
async function candlesWaiting(id: string, tf: Tf, limit: number): Promise<Candle[]> {
  try {
    return await candlesFor(id, tf, limit)
  } catch (e) {
    if (!(e instanceof MarketDataError) || !/busy|answered 429/.test(e.message) || !(await waitTurn('view', 8_000))) throw e
    return candlesFor(id, tf, limit)
  }
}

/** Live prices for the markets asked about: what's known, empty when nothing is. Never fails. */
export function pricesServed(ids: string[]): Promise<LastGood<Record<string, PriceNow>>> {
  const set = [...new Set(ids.filter(id => MARKET_ID.test(id)))].sort().slice(0, 100)
  if (!set.length) return Promise.resolve({ value: {}, at: Date.now(), stale: false })
  return lastGood(
    `prices:${set.join(',')}`,
    2_000,
    async () => Object.fromEntries(await pricesFor(set, 2_000).catch(() => new Map<string, PriceNow>())),
    v => Object.keys(v).length > 0,
    OLD.prices,
  )
}

/** The market the desk opens on, and its timeframe. */
export const DESK = { id: 'pac-SOL', tf: '1h' as Tf }

/**
 * The desk's first look, loaded once when the server starts, so the first visitor after a start or a deploy
 * doesn't wait on Pacifica: every perp, SOL, and SOL's 1-hour candles (the last 200, and the 500 the chart
 * you can move back in time loads). One line for the log; never throws.
 */
export async function warmServed(): Promise<string> {
  const t0 = Date.now()
  const jobs: [string, () => Promise<unknown>][] = [
    ['markets', () => marketsServed()],
    [DESK.id, () => marketServed(DESK.id)],
    [`${DESK.id} ${DESK.tf} candles`, () => candlesServed(DESK.id, DESK.tf)],
    [`${DESK.id} ${DESK.tf} 500 candles`, () => candlesServed(DESK.id, DESK.tf, 500)],
  ]
  const done = await Promise.allSettled(jobs.map(([, run]) => run()))
  const secs = ((Date.now() - t0) / 1000).toFixed(1)
  const failed = jobs.flatMap(([name], i) => {
    const r = done[i]
    return r.status === 'rejected' ? [`${name} (${r.reason instanceof Error ? r.reason.message : String(r.reason)})`] : []
  })
  if (!failed.length) return `Market caches warm in ${secs} s: ${jobs.map(([name]) => name).join(', ')}.`
  return `Market caches warmed in ${secs} s except ${failed.join(', ')}; those load on their first request.`
}

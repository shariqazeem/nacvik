import { homeLook } from '../example/home'
import { chartOpen } from './charts'
import { kept, lastGood, lastGoodOrRetry, type LastGood, type TooOld } from './lastgood'
import { costOf, mayCall, waitTurn, withPriority } from './pacbudget'
import { MarketDataError, pacMarkets } from './pacifica'
import { pack, type Packed } from './pack'
import { candlesFor, candlesNow, getMarket, listPerps, pricesFor } from './universe'
import type { Candle, Market, Tf } from './types'

/**
 * What the market screens are served: every market, one market, its candles and live prices, each through
 * the last good answer (lib/markets/lastgood.ts). The routes and the warm-up at start (instrumentation.ts)
 * both go through here, so they share the same answers. Never for orders: they read fresh prices.
 */

export const MARKET_ID = /^(pac|sol)-[A-Za-z0-9]{1,64}$/
/** Whether the exchange has this market; when its list can't be read, nobody knows better. */
export const listed = (symbol: string): Promise<boolean> =>
  pacMarkets().then(
    list => list.some(m => m.symbol === symbol),
    () => true,
  )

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

export type Listing = { perps: Market[] }
export type PriceNow = { price: number; change24h: number | null; funding: number | null }

/** Every perp; cold with Pacifica failing, one more quick try. */
export function marketsServed(): Promise<LastGood<Listing>> {
  return lastGoodOrRetry(
    'markets',
    5_000,
    async () => ({ perps: await listPerps() }),
    v => v.perps.some(m => (m.price ?? 0) > 0),
    OLD.markets,
  )
}

/** One market with its price (null when there's no such market); cold with Pacifica failing, one more quick try. */
export function marketServed(id: string): Promise<LastGood<Market | null>> {
  return lastGoodOrRetry(`market:${id}`, 3_000, () => getMarket(id), m => m != null && (m.price ?? 0) > 0, OLD.market)
}

const candlesKey = (id: string, tf: Tf, limit: number) => `candles:${id}:${tf}:${limit}`

/**
 * A market's candles, oldest first: as they stand when the live prices keep them running (lib/markets/charts.ts), else
 * through the last good answer; cold with Pacifica failing, one more quick try.
 */
export function candlesServed(id: string, tf: Tf, limit = 200): Promise<LastGood<Candle[]>> {
  const now = candlesNow(id, tf, limit)
  if (now?.length) return Promise.resolve({ value: now, at: Date.now(), stale: false })
  const short = tf === '1m' || tf === '5m' || tf === '15m'
  return lastGoodOrRetry(candlesKey(id, tf, limit), short ? 10_000 : 30_000, () => candlesWaiting(id, tf, limit), v => v.length > 0, short ? OLD.candlesShort : OLD.candles)
}

/** Whether a chart is kept here already: one more look at it reads nothing for that look alone. */
export const candlesKept = (id: string, tf: Tf, limit: number) => (id.startsWith('pac-') && chartOpen(id.slice(4), tf)) || kept(candlesKey(id, tf, limit), 86_400_000) != null

/**
 * When Pacifica's window is spent, a chart's candles wait for its turn (up to 8 s) instead of failing at once:
 * a market you just opened draws as soon as the window refreshes, not on the screen's next try.
 */
async function candlesWaiting(id: string, tf: Tf, limit: number): Promise<Candle[]> {
  try {
    return await candlesFor(id, tf, limit)
  } catch (e) {
    if (!(e instanceof MarketDataError) || !/busy|answered 429/.test(e.message) || !(await waitTurn('view', 8_000, costOf('/kline/')))) throw e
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

/** The candles a chart you can move back in time loads (`all=1`). */
export const DEEP = 500

/** The candles that come with the page: what a chart shows before you move it. */
export const FIRST_CANDLES = 200

export type FirstLook = {
  id: string
  listing: { value: Listing; at: number } | null
  market: { value: Market; at: number } | null
  /** What the chart opens on, and the home's longer look back. */
  candles: Packed | null
  home: Packed | null
}

/**
 * What a page arrives with (app/layout.tsx): the markets, the one it opens on and its newest candles, from what this
 * process already keeps. It never waits for the exchange: what isn't kept, or is too old, is left out and starts
 * loading here, and the screen asks for it as it always did.
 */
export function firstLook(): FirstLook {
  const { id, tf } = DESK
  const home = homeLook()
  const quiet = (p: Promise<unknown>) => void p.catch(() => {})
  quiet(marketsServed())
  quiet(marketServed(id))
  quiet(candlesServed(id, tf, DEEP))
  quiet(candlesServed(id, home.tf, DEEP))
  // Hours old, a candle still draws the same chart: the live price moves the newest one.
  const recent = (tf: Tf, ms: number) => candlesNow(id, tf, DEEP) ?? kept<Candle[]>(candlesKey(id, tf, DEEP), ms)?.value ?? []
  const listing = kept<Listing>('markets', OLD.markets.afterMs)
  const market = kept<Market | null>(`market:${id}`, OLD.markets.afterMs)
  return {
    id,
    listing: listing && { value: listing.value, at: listing.at },
    market: market?.value ? { value: market.value, at: market.at } : null,
    candles: pack(recent(tf, OLD.candles.afterMs).slice(-FIRST_CANDLES), tf),
    home: pack(recent(home.tf, 2 * HOME_EVERY).filter(c => c.ts >= home.since), home.tf),
  }
}

/** How often the first look is read again with nobody here: about 5 of Pacifica's 100 credits a minute, after everyone else's. */
const LIST_EVERY = 45_000
const CANDLES_EVERY = 4 * 60_000
const HOME_EVERY = 15 * 60_000

/** Every market has its turn within this, sooner than a chart nobody looks at is let go (an hour, ./charts.ts). */
const ROUND = 50 * 60_000
/** After a start nothing is kept yet: the first round goes as fast as the window has room. */
const FIRST_GAP = 12_000

let round: { ids: string[]; at: number; n: number } = { ids: [], at: 0, n: 0 }
/**
 * The next market's two charts, the ones it opens with, the most traded market first: so whichever one somebody opens is
 * drawn already. One read brings both, and it waits for nobody: with no room to spare in the window, its turn comes
 * again. Gives the time until the next turn.
 */
export async function nextCharts(): Promise<number> {
  if (round.at >= round.ids.length) {
    const perps = (await marketsServed()).value.perps
    round = { ids: [...perps].sort((a, b) => (b.volume24h ?? 0) - (a.volume24h ?? 0)).map(m => m.id), at: 0, n: perps.length ? round.n + 1 : 0 }
  }
  const gap = round.n > 1 && round.ids.length ? ROUND / round.ids.length : FIRST_GAP
  if (!mayCall('background', costOf('/kline/'))) return Math.min(gap, FIRST_GAP)
  const id = round.ids[round.at++]
  if (id) await withPriority('background', () => Promise.allSettled([candlesServed(id, '1h', DEEP), candlesServed(id, '15m', DEEP)]))
  return gap
}

/** Keeps the first look ready, so the first person after a quiet hour opens on a drawn chart like everyone else; and then every market's. */
export function keepReady(): () => void {
  const again = (ms: number, run: () => Promise<unknown>) => {
    const t = setInterval(() => void withPriority('background', run).catch(() => {}), ms)
    t.unref?.()
    return t
  }
  const timers = [again(LIST_EVERY, () => Promise.all([marketsServed(), marketServed(DESK.id)])), again(CANDLES_EVERY, () => candlesServed(DESK.id, DESK.tf, DEEP)), again(HOME_EVERY, () => candlesServed(DESK.id, homeLook().tf, DEEP))]
  let turn: ReturnType<typeof setTimeout>
  const after = (ms: number) => {
    turn = setTimeout(() => void nextCharts().then(after, () => after(FIRST_GAP)), ms)
    turn.unref?.()
  }
  after(FIRST_GAP)
  return () => {
    timers.forEach(clearInterval)
    clearTimeout(turn)
  }
}

/**
 * The desk's first look, loaded once when the server starts, so the first visitor after a start or a deploy
 * doesn't wait on Pacifica: every perp, SOL, SOL's 1-hour candles (the last 200, and the 500 the chart you can
 * move back in time loads) and the longer ones the home looks back on. One line for the log; never throws.
 */
export async function warmServed(): Promise<string> {
  const t0 = Date.now()
  const back = homeLook().tf
  const jobs: [string, () => Promise<unknown>][] = [
    ['markets', () => marketsServed()],
    [DESK.id, () => marketServed(DESK.id)],
    [`${DESK.id} ${DESK.tf} candles`, () => candlesServed(DESK.id, DESK.tf)],
    [`${DESK.id} ${DESK.tf} 500 candles`, () => candlesServed(DESK.id, DESK.tf, DEEP)],
    [`${DESK.id} ${back} 500 candles`, () => candlesServed(DESK.id, back, DEEP)],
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

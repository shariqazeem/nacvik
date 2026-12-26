import { chartCandles, chartNow, chartPrices, hoursOf } from './charts'
import { deadline } from '@/lib/deadline'
import { costOf, countCall, mayCall, noteRate, priorityNow, waitTurn, type Priority } from './pacbudget'
import { followCandles, streamPrices } from './pacstream'
import { FRAME_MS, TF_MS, type Candle, type Category, type Frame, type Tf } from './types'

/**
 * Pacifica, a perps exchange on Solana: its markets, live prices and candles from the public API.
 * Every read is cached briefly so many screens share one request.
 */

export const PACIFICA_API = 'https://api.pacifica.fi/api/v1'

export type PacMarket = {
  symbol: string
  maxLeverage: number
  minOrder: number
  tick: number
  lot: number
  funding: number
}

export type PacPrice = {
  symbol: string
  mark: number
  mid: number
  oracle: number
  /** Funding per hour, as a fraction. */
  funding: number
  openInterest: number
  volume24h: number
  yesterday: number
  at: number
}

/** How long to wait before trying again after a 429: as long as Pacifica says (up to 3 s), or a moment. */
export function backoffMs(retryAfter: string | null, attempt: number): number {
  const s = Number(retryAfter)
  return retryAfter != null && Number.isFinite(s) && s > 0 ? Math.min(s * 1000, 3_000) : 700 * (attempt + 1) + Math.random() * 300
}

/** A market read that failed. It says so in the server log; screens get a plain sentence instead. */
export class MarketDataError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'MarketDataError'
  }
}

// An API config key (PF-API-KEY) lifts Pacifica's limit on these market reads from 100 to 300 credits a minute.
// Optional: the account's wallet makes one (POST /account/api_keys/create), and the server reads PACIFICA_API_KEY.
// Only public market reads carry it, never a user's signed request.
const CONFIG_KEY = process.env.PACIFICA_API_KEY?.trim() || null

async function get<T>(path: string, kind: Priority = priorityNow() ?? 'view'): Promise<T> {
  // Background reads wait for room in Pacifica's window; a screen's read goes unless the window is nearly spent.
  if (kind === 'background' && !(await waitTurn('background', 20_000, costOf(path)))) throw new MarketDataError('Pacifica is busy; read later')
  if (kind === 'view' && !mayCall('view', costOf(path))) throw new MarketDataError('Pacifica is busy for a moment')
  for (let attempt = 0; ; attempt++) {
    const { r, body } = await deadline(10_000, async signal => {
      const r = await fetch(`${PACIFICA_API}${path}`, { signal, cache: 'no-store', headers: CONFIG_KEY ? { 'PF-API-KEY': CONFIG_KEY } : undefined })
      noteRate(r.headers, r.status)
      countCall(kind, path, r.status)
      return { r, body: r.ok ? ((await r.json()) as { success?: boolean; data?: T; error?: string }) : null }
    })
    // Pacifica limits bursts, as when every cache asks at once after a restart: wait and try again, twice at most.
    if (r.status === 429 && attempt < 2) {
      await new Promise(res => setTimeout(res, backoffMs(r.headers.get('retry-after'), attempt)))
      continue
    }
    if (!body) throw new MarketDataError(`Pacifica answered ${r.status}`)
    if (body.success === false || body.data == null) throw new MarketDataError(body.error ?? 'Pacifica had no data')
    return body.data
  }
}

let marketsCache: { at: number; list: PacMarket[] } | null = null
let marketsLoading: Promise<PacMarket[]> | null = null

/** A market's maximum leverage on Pacifica, from the last list read (null before one has been). */
export function pacMaxLeverage(symbol: string): number | null {
  return marketsCache?.list.find(m => m.symbol === symbol)?.maxLeverage ?? null
}

/** Every perpetual market Pacifica lists (cached for 10 minutes). */
export async function pacMarkets(): Promise<PacMarket[]> {
  if (marketsCache && Date.now() - marketsCache.at < 600_000) return marketsCache.list
  marketsLoading ??= get<Record<string, string | number | boolean>[]>('/info')
    .then(rows => {
      const list = rows
        .filter(r => r.instrument_type === 'perpetual' && Number(r.max_leverage) > 1)
        .map(r => ({
          symbol: String(r.symbol),
          maxLeverage: Number(r.max_leverage),
          minOrder: Number(r.min_order_size),
          tick: Number(r.tick_size),
          lot: Number(r.lot_size),
          funding: Number(r.funding_rate),
        }))
      marketsCache = { at: Date.now(), list }
      return list
    })
    .finally(() => {
      marketsLoading = null
    })
  try {
    return await marketsLoading
  } catch (e) {
    if (marketsCache) return marketsCache.list
    throw e
  }
}

let pricesCache: { at: number; map: Map<string, PacPrice> } | null = null
let pricesLoading: Promise<Map<string, PacPrice>> | null = null
/** When a fetch fails, the last prices stand in only while they're this young; older, the caller hears the failure. */
export const PRICES_FALLBACK_MS = 10_000

/** Live mark prices, funding and 24h numbers for every market, at most `maxAgeMs` old. */
export async function pacPrices(maxAgeMs = 2_000): Promise<Map<string, PacPrice>> {
  // Pacifica's live stream sends every market's price every few seconds: no request needed while it flows.
  const live = streamPrices()
  if (live) return live
  if (pricesCache && Date.now() - pricesCache.at < maxAgeMs) return pricesCache.map
  pricesLoading ??= get<Record<string, string | number>[]>('/info/prices')
    .then(rows => {
      const map = new Map<string, PacPrice>()
      for (const r of rows) {
        map.set(String(r.symbol), {
          symbol: String(r.symbol),
          mark: Number(r.mark),
          mid: Number(r.mid),
          oracle: Number(r.oracle),
          funding: Number(r.funding),
          openInterest: Number(r.open_interest),
          volume24h: Number(r.volume_24h),
          yesterday: Number(r.yesterday_price),
          at: Number(r.timestamp),
        })
      }
      pricesCache = { at: Date.now(), map }
      chartPrices(map)
      return map
    })
    .finally(() => {
      pricesLoading = null
    })
  try {
    return await pricesLoading
  } catch (e) {
    // An old price passed off as live would size a real order and set its stop, or mark a trade, on a price
    // that's gone. Every caller already handles no price: it skips, or says to try again.
    if (pricesCache && Date.now() - pricesCache.at < PRICES_FALLBACK_MS) return pricesCache.map
    throw e
  }
}

const TF_PAC: Record<Tf, string> = { '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1h', '4h': '4h', '1d': '1d' }

type KRow = { t: number; o: string; h: string; l: string; c: string; v: string }

/**
 * Candles of the mark price, the price Pacifica marks every position, stop and liquidation at. Its candles have
 * no holes; the trade candles skip every minute nobody traded, which left gaps in a quiet market's chart and in
 * a short trade's replay. Trade candles only for a market that has no mark candles.
 */
// Candles read in the caller's lane (withPriority): the agents' practice waits for room, your own tap always goes.
async function klines(symbol: string, interval: string, start: number, end: number | null, kind: Priority = priorityNow() ?? 'view'): Promise<KRow[]> {
  const q = `symbol=${encodeURIComponent(symbol)}&interval=${interval}&start_time=${Math.floor(start)}${end != null ? `&end_time=${Math.floor(end)}` : ''}`
  const mark = await get<KRow[]>(`/kline/mark?${q}`, kind).catch(e => {
    if (e instanceof MarketDataError && /answered 40[04]/.test(e.message)) return null
    throw e
  })
  if (mark && mark.length) return mark
  return get<KRow[]>(`/kline?${q}`, kind)
}

const candlesOf = (rows: KRow[]): Candle[] => rows.map(k => ({ ts: k.t, o: Number(k.o), h: Number(k.h), l: Number(k.l), c: Number(k.c), v: Number(k.v) })).sort((a, b) => a.ts - b.ts)

/**
 * Quarters of an hour, back `n` hours: a market opens with its 1-hour and its 15-minute chart, a page costs the same
 * however long it is, and an hour of Pacifica's is its four quarters to the last digit. So one read brings both, to
 * whoever asks for the other in the same moment and the same lane.
 */
const quarters = new Map<string, { until: number; n: number; rows: Promise<Candle[]> }>()
const TOGETHER = 5_000
/** The most candles Pacifica gives at once. */
const PAGE_MOST = 4_000
function quartersOf(symbol: string, n: number): Promise<Candle[]> {
  const key = `${priorityNow() ?? 'view'}:${symbol}`
  const now = Date.now()
  const had = quarters.get(key)
  if (had && had.n >= n && now < had.until) return had.rows
  const rows = klines(symbol, TF_PAC['15m'], (Math.floor(now / TF_MS['1h']) - n) * TF_MS['1h'], null).then(candlesOf)
  // On its way it's everyone's, however long it waits for room.
  const mine = { until: Infinity, n, rows }
  quarters.set(key, mine)
  const forget = () => void (quarters.get(key) === mine && quarters.delete(key))
  // One that failed is asked again at once; one that came is let go once both have it.
  rows.then(() => {
    mine.until = Date.now() + TOGETHER
    setTimeout(forget, TOGETHER).unref?.()
  }, forget)
  return rows
}

/** The last `n` candles, from Pacifica. */
const readCandles = async (symbol: string, tf: Tf, n: number) => {
  if ((tf === '1h' || tf === '15m') && 4 * (n + 1) <= PAGE_MOST) {
    const rows = await quartersOf(symbol, n)
    return (tf === '1h' ? hoursOf(rows) : rows).slice(-(n + 1))
  }
  return candlesOf(await klines(symbol, TF_PAC[tf], Date.now() - (n + 1) * TF_MS[tf], null))
}

/** The last `limit` candles of a market, oldest first: read once, and kept running by the live prices (lib/markets/charts.ts). */
export const pacCandles = (symbol: string, tf: Tf, limit = 200): Promise<Candle[]> => (looked(symbol, tf), chartCandles(symbol, tf, limit, readCandles))
/** Not when it's only kept ready behind everybody's screens: that's nobody looking. */
const looked = (symbol: string, tf: Tf) => priorityNow() !== 'background' && followCandles(symbol, tf)

/** The same without waiting for anyone; null when they have to be read first. */
export const pacCandlesNow = (symbol: string, tf: Tf, limit = 200): Candle[] | null => (looked(symbol, tf), chartNow(symbol, tf, limit, readCandles))

// ---- a replay's candles: a past window never changes, so it's asked for once and kept ----------------
const windows = new Map<string, { at: number; keep: number; candles: Candle[] }>()
const windowsLoading = new Map<string, Promise<Candle[]>>()

/** What a replay leaves in Pacifica's window beside its own read: a chart just opened, and the account next to it, come before an old trade. */
const REPLAY_LEAVES = 24

/** A window from one candle's start to another's: everyone who looks at about the same stretch shares one read of it. */
function windowOf(symbol: string, tf: Frame, startMs: number, endMs: number) {
  const f = FRAME_MS[tf]
  const [from, to] = [Math.floor(startMs / f) * f, Math.ceil(endMs / f) * f]
  const key = `${symbol}:${tf}:${from}:${to}`
  const hit = windows.get(key)
  return { from, to, key, here: hit && Date.now() - hit.at < hit.keep ? hit.candles : null }
}

/** Whether a replay's candles are here already, or on their way: then asking for them reads nothing. */
export function replayKept(symbol: string, tf: Frame, startMs: number, endMs: number): boolean {
  const w = windowOf(symbol, tf, startMs, endMs)
  return w.here != null || windowsLoading.has(w.key)
}

/**
 * The candles between two moments, for a replay. A window wholly in the past is kept for 12 hours (its candles
 * are final), one that reaches now for 30 s, and the same window asked twice at once is one request. When
 * Pacifica's window is nearly spent a replay waits up to 8 s for its turn instead of failing at once.
 */
export async function replayCandles(symbol: string, tf: Frame, startMs: number, endMs: number): Promise<Candle[]> {
  const w = windowOf(symbol, tf, startMs, endMs)
  const all = w.here ?? (await (windowsLoading.get(w.key) ?? readWindow(symbol, tf, w)))
  return all.filter(c => c.ts >= startMs && c.ts <= endMs)
}

function readWindow(symbol: string, tf: Frame, { from, to, key }: { from: number; to: number; key: string }): Promise<Candle[]> {
  const until = Date.now() + 8_000
  const turn = () => waitTurn('view', Math.max(0, until - Date.now()), costOf('/kline/') + REPLAY_LEAVES)
  const read = () => pacCandlesBetween(symbol, tf, from, Math.min(to, Date.now()), 'view')
  const p = (async () => {
    if (!(await turn())) throw new MarketDataError('Pacifica is busy for a moment')
    const candles = await read().catch(async e => {
      if (!(e instanceof MarketDataError) || !(await turn())) throw e
      return read()
    })
    const past = to < Date.now() - FRAME_MS[tf]
    windows.set(key, { at: Date.now(), keep: past ? 12 * 3_600_000 : 30_000, candles })
    if (windows.size > 400) for (const [k, v] of windows) if (Date.now() - v.at > v.keep) windows.delete(k)
    if (windows.size > 400) windows.delete(windows.keys().next().value as string)
    return candles
  })().finally(() => windowsLoading.delete(key))
  windowsLoading.set(key, p)
  return p
}

/** A market's candles between two times, oldest first: the chart as it stood when an old trade opened. */
export async function pacCandlesBetween(symbol: string, tf: Frame, startMs: number, endMs: number, kind: Priority = priorityNow() ?? 'view'): Promise<Candle[]> {
  const rows = await klines(symbol, TF_PAC[tf], startMs, endMs, kind)
  return candlesOf(rows ?? [])
}

// What each market is, where it isn't obvious from the symbol. Anything not listed reads as crypto.
const NAMES: Record<string, [string, Category]> = {
  BTC: ['Bitcoin', 'crypto'],
  ETH: ['Ethereum', 'crypto'],
  SOL: ['Solana', 'crypto'],
  kBONK: ['Bonk ×1000', 'meme'],
  kPEPE: ['Pepe ×1000', 'meme'],
  kSHIB: ['Shiba Inu ×1000', 'meme'],
  WIF: ['dogwifhat', 'meme'],
  FARTCOIN: ['Fartcoin', 'meme'],
  PENGU: ['Pudgy Penguins', 'meme'],
  TRUMP: ['Official Trump', 'meme'],
  PIPPIN: ['Pippin', 'meme'],
  USELESS: ['Useless Coin', 'meme'],
  DOGE: ['Dogecoin', 'meme'],
  PUMP: ['Pump.fun', 'crypto'],
  JUP: ['Jupiter', 'crypto'],
  HYPE: ['Hyperliquid', 'crypto'],
  XRP: ['XRP', 'crypto'],
  BNB: ['BNB', 'crypto'],
  ZEC: ['Zcash', 'crypto'],
  XMR: ['Monero', 'crypto'],
  LIT: ['Lighter', 'crypto'],
  VVV: ['Venice', 'crypto'],
  NEAR: ['NEAR Protocol', 'crypto'],
  ENA: ['Ethena', 'crypto'],
  LINK: ['Chainlink', 'crypto'],
  STRK: ['Starknet', 'crypto'],
  WLD: ['Worldcoin', 'crypto'],
  TAO: ['Bittensor', 'crypto'],
  BCH: ['Bitcoin Cash', 'crypto'],
  UNI: ['Uniswap', 'crypto'],
  CRV: ['Curve', 'crypto'],
  ZRO: ['LayerZero', 'crypto'],
  AVAX: ['Avalanche', 'crypto'],
  MON: ['Monad', 'crypto'],
  WLFI: ['World Liberty Financial', 'crypto'],
  ARB: ['Arbitrum', 'crypto'],
  LTC: ['Litecoin', 'crypto'],
  ADA: ['Cardano', 'crypto'],
  XPL: ['Plasma', 'crypto'],
  VIRTUAL: ['Virtuals Protocol', 'crypto'],
  ICP: ['Internet Computer', 'crypto'],
  MEGA: ['MegaETH', 'crypto'],
  LDO: ['Lido', 'crypto'],
  ZK: ['ZKsync', 'crypto'],
  '2Z': ['DoubleZero', 'crypto'],
  NVDA: ['Nvidia', 'stock'],
  TSLA: ['Tesla', 'stock'],
  GOOGL: ['Alphabet', 'stock'],
  PLTR: ['Palantir', 'stock'],
  HOOD: ['Robinhood', 'stock'],
  CRCL: ['Circle', 'stock'],
  MSTR: ['Strategy', 'stock'],
  META: ['Meta', 'stock'],
  MU: ['Micron', 'stock'],
  SAMSUNG: ['Samsung', 'stock'],
  SKHYNIX: ['SK hynix', 'stock'],
  SNDK: ['SanDisk', 'stock'],
  XAU: ['Gold', 'commodity'],
  XAG: ['Silver', 'commodity'],
  PAXG: ['PAX Gold', 'commodity'],
  COPPER: ['Copper', 'commodity'],
  PLATINUM: ['Platinum', 'commodity'],
  NATGAS: ['Natural gas', 'commodity'],
  CL: ['Crude oil', 'commodity'],
  USDJPY: ['US dollar / yen', 'fx'],
  EURUSD: ['Euro / US dollar', 'fx'],
  SP500: ['S&P 500', 'index'],
  QQQ: ['Nasdaq 100', 'index'],
  URNM: ['Uranium miners', 'index'],
}

export const pacName = (symbol: string) => NAMES[symbol]?.[0] ?? symbol
export const pacCategory = (symbol: string): Category => NAMES[symbol]?.[1] ?? 'crypto'

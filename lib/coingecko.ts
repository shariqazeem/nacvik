/**
 * CoinGecko API (pro, server-side only: the key never reaches the browser): market context for your
 * agent's reads, and a second price before a real order goes out. The addresses that show its numbers are open to
 * everyone, so each reading here answers for every coin at once and is shared by whoever asks: however many people look,
 * and at whatever, the key's calls stay a few a minute, and the check before an order always has its own.
 */

import { deadline } from '@/lib/deadline'

const BASE = 'https://pro-api.coingecko.com/api/v3'

function key(): string {
  const k = process.env.COINGECKO_API_KEY
  if (!k) throw new Error('COINGECKO_API_KEY is not set')
  return k
}

async function get<T>(path: string, params: Record<string, string | number>, ms = 10_000): Promise<T> {
  const url = `${BASE}${path}?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`
  return deadline(ms, async signal => {
    const r = await fetch(url, { headers: { 'x-cg-pro-api-key': key(), accept: 'application/json' }, cache: 'no-store', signal })
    if (!r.ok) throw new Error(`CoinGecko ${path} answered ${r.status}`)
    return (await r.json()) as T
  })
}

type Shared<T> = { now: (insist?: boolean) => Promise<T | null>; forget: () => void }

/**
 * One reading for everyone: whoever needs it first asks, whoever comes meanwhile waits for the same answer, and it's kept
 * for `ms`. One that failed isn't asked for again for `rest`, unless someone insists; until it comes, one up to `old`
 * stands in. Null when there's none.
 */
function shared<T>(read: () => Promise<T>, { ms, rest, old = ms }: { ms: number; rest: number; old?: number }): Shared<T> {
  let last: { at: number; v: T } | null = null
  let failedAt = -Infinity
  let going: Promise<void> | null = null
  const within = (age: number) => (last && Date.now() - last.at <= age ? last : null)
  return {
    now: async (insist = false) => {
      if (!within(ms) && (going || insist || Date.now() - failedAt >= rest)) {
        going ??= read()
          .then(
            v => void (last = { at: Date.now(), v }),
            () => void (failedAt = Date.now()),
          )
          .finally(() => void (going = null))
        await going
      }
      return (within(ms) ?? within(old))?.v ?? null
    },
    forget: () => {
      last = null
      failedAt = -Infinity
    },
  }
}

/**
 * CoinGecko ids for the symbols practice and real trading use (Pacifica and Phoenix name them the same).
 * Each one checked against Pacifica's mark on 4 Dec 2026 (all within 0.4%, XMR 1.6%). A "k" market is a
 * thousand of the coin (kBONK is 1,000 BONK). Pacifica's stocks, metals, oil and currencies have none. It has no
 * prototype: a name out of an address is one of these or nothing.
 */
export const COINGECKO_ID: Record<string, string> = Object.assign(Object.create(null) as Record<string, string>, {
  SOL: 'solana',
  BTC: 'bitcoin',
  ETH: 'ethereum',
  JUP: 'jupiter-exchange-solana',
  WIF: 'dogwifcoin',
  BONK: 'bonk',
  kBONK: 'bonk',
  JTO: 'jito-governance-token',
  PYTH: 'pyth-network',
  RAY: 'raydium',
  HYPE: 'hyperliquid',
  SUI: 'sui',
  XRP: 'ripple',
  DOGE: 'dogecoin',
  BNB: 'binancecoin',
  AVAX: 'avalanche-2',
  LINK: 'chainlink',
  TRUMP: 'official-trump',
  PENGU: 'pudgy-penguins',
  FARTCOIN: 'fartcoin',
  POPCAT: 'popcat',
  ZEC: 'zcash',
  PAXG: 'pax-gold',
  LIT: 'lighter',
  NEAR: 'near',
  XMR: 'monero',
  LDO: 'lido-dao',
  UNI: 'uniswap',
  PUMP: 'pump-fun',
  kPEPE: 'pepe',
  ZRO: 'layerzero',
  AAVE: 'aave',
  BCH: 'bitcoin-cash',
  ENA: 'ethena',
  LTC: 'litecoin',
  XPL: 'plasma',
  WLD: 'worldcoin-wld',
  TAO: 'bittensor',
  STRK: 'starknet',
  VVV: 'venice-token',
  MON: 'monad',
  ADA: 'cardano',
  KAITO: 'kaito',
  VIRTUAL: 'virtual-protocol',
  CRV: 'curve-dao-token',
  ARB: 'arbitrum',
  WLFI: 'world-liberty-financial',
  ASTER: 'aster-2',
  USELESS: 'useless-3',
  ICP: 'internet-computer',
  MEGA: 'megaeth',
  ZK: 'zksync',
  PIPPIN: 'pippin',
  '2Z': 'doublezero',
  kSHIB: 'shiba-inu',
})

/** Every coin above, once: what one request asks for. */
const COINS = [...new Set(Object.values(COINGECKO_ID))].join(',')

/** How many coins one unit of the market is: 1,000 for a "k" market, else 1. */
export const unitsOf = (symbol: string) => (/^k[A-Z]/.test(symbol) ? 1000 : 1)

/** How old a CoinGecko price may be for the price check. */
export const SPOT_MAX_AGE_MS = 60_000

const spots = shared(() => get<Record<string, { usd?: number }>>('/simple/price', { ids: COINS, vs_currencies: 'usd' }, 3_000), { ms: SPOT_MAX_AGE_MS, rest: 60_000 })

/**
 * CoinGecko's price for one unit of a market, in USD, at most a minute old: the second price a real order
 * is checked against. Null when CoinGecko can't say: no key on this server, no CoinGecko id for the market,
 * or no answer within 3 seconds. An order's check asks again at once after a reading that failed; a page that only
 * shows the price (`look`) leaves CoinGecko alone for a minute.
 */
export async function spotPrice(symbol: string, look = false): Promise<number | null> {
  const id = COINGECKO_ID[symbol]
  if (!id || !process.env.COINGECKO_API_KEY) return null
  const usd = (await spots.now(!look))?.[id]?.usd
  return typeof usd === 'number' && usd > 0 ? usd * unitsOf(symbol) : null
}

async function readYear(id: string): Promise<[number, number][]> {
  const r = await get<{ prices?: [number, number][] }>(`/coins/${encodeURIComponent(id)}/market_chart`, { vs_currency: 'usd', days: 365, interval: 'daily' })
  const out = (r.prices ?? []).filter(p => Array.isArray(p) && typeof p[1] === 'number' && p[1] > 0)
  const last = out[out.length - 1]
  if (last && last[0] % 86_400_000 > 60_000) out.pop()
  return out
}
const years = new Map<string, Shared<[number, number][]>>()

/**
 * The daily USD closes of one of the coins above for the last year, oldest first, as [ms, price]. CoinGecko's daily points
 * sit at 00:00 UTC; the last one is the price now, an unfinished day, so it is left out. A year changes once a day, so
 * each coin is read every 12 hours at most, and an older reading still stands in for one that fails. Null without any.
 */
export function dailyCloses(id: string): Promise<[number, number][] | null> {
  let year = years.get(id)
  if (!year) years.set(id, (year = shared(() => readYear(id), { ms: 12 * 3_600_000, rest: 5 * 60_000, old: Infinity })))
  return year.now()
}

export type MarketContext = { id: string; rank: number | null; marketCapUsd: number | null; volume24hUsd: number | null; change24h: number | null; change7d: number | null; athDrawdown: number | null }

type Row = { id: string; market_cap_rank: number | null; market_cap: number | null; total_volume: number | null; price_change_percentage_24h_in_currency?: number | null; price_change_percentage_7d_in_currency?: number | null; ath_change_percentage: number | null }
const share = (percent: number | null | undefined) => (percent != null ? percent / 100 : null)
const places = shared(
  async () => {
    const rows = await get<Row[]>('/coins/markets', { vs_currency: 'usd', ids: COINS, per_page: 250, price_change_percentage: '24h,7d' })
    return new Map(rows.map((r): [string, MarketContext] => [r.id, { id: r.id, rank: r.market_cap_rank, marketCapUsd: r.market_cap, volume24hUsd: r.total_volume, change24h: share(r.price_change_percentage_24h_in_currency), change7d: share(r.price_change_percentage_7d_in_currency), athDrawdown: share(r.ath_change_percentage) }]))
  },
  { ms: 5 * 60_000, rest: 60_000, old: 30 * 60_000 },
)

/** The coin's place in the market from CoinGecko: rank, size, volume, and how it moved over a day and a week. */
export async function marketContext(symbol: string): Promise<MarketContext | null> {
  const id = COINGECKO_ID[symbol]
  if (!id || !process.env.COINGECKO_API_KEY) return null
  return (await places.now())?.get(id) ?? null
}

/** For tests: forget everything CoinGecko said, so the next look asks again. */
export function forgetSpotPrices() {
  spots.forget()
  places.forget()
  years.clear()
}

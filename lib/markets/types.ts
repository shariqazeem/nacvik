/** One candle. `ts` is the open time in milliseconds. */
export type Candle = { ts: number; o: number; h: number; l: number; c: number; v: number }

export type Tf = '5m' | '15m' | '1h' | '4h' | '1d'
export const TFS: Tf[] = ['5m', '15m', '1h', '4h', '1d']
export const TF_MS: Record<Tf, number> = { '5m': 300_000, '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 }
/**
 * The replay's frames: the chart's, and one-minute candles for a trade too short to show on five-minute ones.
 * One-minute candles are only ever asked for between two moments (a closed trade and a little either side).
 */
export type Frame = '1m' | Tf
export const FRAME_MS: Record<Frame, number> = { '1m': 60_000, ...TF_MS }

export type Category = 'crypto' | 'meme' | 'stock' | 'commodity' | 'fx' | 'index'

/**
 * A market. `perp` ones are Pacifica's perpetuals: everything you can trade here. A `token` is a Solana token somebody
 * practised on before the perps were all there was, priced from Jupiter: such a trade can still be looked at.
 */
export type Market = {
  /** `pac-SOL` for a Pacifica perp, `sol-<mint>` for a Solana token. */
  id: string
  kind: 'perp' | 'token'
  symbol: string
  name: string
  category: Category
  maxLeverage: number
  price: number | null
  /** Over the last 24 hours, as a fraction (0.05 = +5%). */
  change24h: number | null
  volume24h?: number | null
  liquidity?: number | null
  /** Funding per hour, as a fraction, for perps. */
  funding?: number | null
  /** Smallest live order in USD, for perps. */
  minOrder?: number | null
  /** Pacifica's price step and amount step, for perps: real orders round to them. */
  tick?: number | null
  lot?: number | null
}

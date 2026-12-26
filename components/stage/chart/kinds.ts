import { factorOf, lengthOf, type OwnOf } from '@/lib/agent/own'

/** What you can put on the chart: which there are, what each is made of, and what it's called. What they come to is in studies.ts. */

export type StudyKind =
  | 'ema' | 'sma' | 'vwap' | 'bollinger' | 'supertrend' | 'ichimoku' | 'range' | 'yesterday'
  | 'volume' | 'rsi' | 'macd' | 'stochastic' | 'stoch-rsi' | 'mfi' | 'adx' | 'atr'

/** One of them on the chart. `n`: its length, `k`: its factor, where it has them. */
export type Study = { id: string; kind: StudyKind; n?: number; k?: number }

/** `line`: the one you read. `thin`: one beside it. `steps`: a price that stands for a day. `bars`: a column for each candle. */
export type Piece = { of: OwnOf; as: 'line' | 'thin' | 'steps' | 'bars'; n?: number }
type Kind = {
  name: string
  /** The value whose length and factor it has. */
  spec?: OwnOf
  /** In the order they're painted: the one you read comes last. */
  pieces: Piece[]
  /** So many candles before each one, for every one of its length: by then where it began no longer shows. */
  back?: number
  /** It has a strip of its own under the candles. `sees`: what's always in it. `guides`: thin lines across it. `high`: how high it is beside the others. */
  strip?: { sees?: [number, number]; guides?: number[]; high?: number }
}

export const STUDIES: Record<StudyKind, Kind> = {
  ema: { name: 'EMA', spec: 'ema', back: 3, pieces: [{ of: 'ema', as: 'line' }] },
  sma: { name: 'SMA', spec: 'sma', pieces: [{ of: 'sma', as: 'line' }] },
  vwap: { name: 'VWAP', pieces: [{ of: 'vwap', as: 'line' }] },
  bollinger: { name: 'Bollinger', spec: 'bollinger-upper', pieces: [{ of: 'bollinger-middle', as: 'thin' }, { of: 'bollinger-lower', as: 'line' }, { of: 'bollinger-upper', as: 'line' }] },
  supertrend: { name: 'Supertrend', spec: 'supertrend', back: 10, pieces: [{ of: 'supertrend', as: 'line' }] },
  ichimoku: { name: 'Ichimoku', pieces: [{ of: 'conversion-line', as: 'thin' }, { of: 'base-line', as: 'line' }] },
  range: { name: 'High and low', spec: 'highest', pieces: [{ of: 'lowest', as: 'line' }, { of: 'highest', as: 'line' }] },
  yesterday: { name: 'Yesterday', pieces: [{ of: 'yesterday-low', as: 'steps' }, { of: 'yesterday-high', as: 'steps' }] },
  volume: { name: 'Volume', pieces: [{ of: 'volume-average', as: 'thin', n: 20 }, { of: 'volume', as: 'bars' }], strip: { sees: [0, 0], high: 0.7 } },
  rsi: { name: 'RSI', spec: 'rsi', back: 6, pieces: [{ of: 'rsi', as: 'line' }], strip: { sees: [22, 78], guides: [30, 70] } },
  macd: { name: 'MACD', pieces: [{ of: 'macd-histogram', as: 'bars' }, { of: 'macd-signal', as: 'thin' }, { of: 'macd', as: 'line' }], strip: { sees: [0, 0], guides: [0] } },
  stochastic: { name: 'Stochastic', spec: 'stochastic', pieces: [{ of: 'stochastic-signal', as: 'thin' }, { of: 'stochastic', as: 'line' }], strip: { sees: [0, 100], guides: [20, 80] } },
  'stoch-rsi': { name: 'Stoch RSI', spec: 'stoch-rsi', back: 6, pieces: [{ of: 'stoch-rsi-signal', as: 'thin' }, { of: 'stoch-rsi', as: 'line' }], strip: { sees: [0, 100], guides: [20, 80] } },
  mfi: { name: 'Money flow', spec: 'mfi', pieces: [{ of: 'mfi', as: 'line' }], strip: { sees: [12, 88], guides: [20, 80] } },
  adx: { name: 'ADX', spec: 'adx', back: 8, pieces: [{ of: 'adx', as: 'line' }], strip: { sees: [0, 45], guides: [25] } },
  atr: { name: 'ATR', spec: 'atr', back: 6, pieces: [{ of: 'atr', as: 'line' }], strip: { sees: [0, 0] } },
}

/** Its length and its factor, or its usual ones. */
export function lengthsOf({ kind, n, k }: Pick<Study, 'kind' | 'n' | 'k'>): { n?: number; k?: number } {
  const { spec: of } = STUDIES[kind]
  if (!of) return {}
  const usual = { of, tf: '1h' as const }
  return { n: n ?? lengthOf(usual), ...(factorOf(usual) ? { k: k ?? factorOf(usual) } : {}) }
}
/** `EMA 9`, `Supertrend 10, 3`, `VWAP`. */
export function studyName(s: Pick<Study, 'kind' | 'n' | 'k'>): string {
  const { n, k } = lengthsOf(s)
  return [STUDIES[s.kind].name, [n, k].filter(x => x != null).join(', ')].filter(Boolean).join(' ')
}

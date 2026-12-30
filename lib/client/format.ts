const SUB = '₀₁₂₃₄₅₆₇₈₉'

/** Prices for humans: $58,980 · $1,647.3 · $73.54 · $1.234 · $0.0₈8893 (subscript zeros, never exponents). */
export function px(p: number): string {
  if (!Number.isFinite(p)) return '—'
  if (p >= 10_000) return `$${Math.round(p).toLocaleString('en-US')}`
  if (p >= 1000) return `$${p.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`
  if (p >= 10) return `$${p.toFixed(2)}`
  if (p >= 1) return `$${p.toFixed(3)}`
  if (p >= 0.0001 || p <= 0) return `$${Number(p.toPrecision(4))}`
  const zeros = -Math.floor(Math.log10(p)) - 1
  const digits = Math.round(p * 10 ** (zeros + 4)).toString().replace(/0+$/, '') || '0'
  return `$0.0${[...String(zeros)].map(d => SUB[Number(d)]).join('')}${digits}`
}

/** A text's sentences; a dot inside a number ends none. Written without a look behind, which Safari can't read before 16.4: one stops the whole script. */
export const sentences = (s: string): string[] => s.replace(/([.!?])\s+/g, '$1\u0001').split('\u0001')

/** Names in a sentence: SOL · SOL and BTC · SOL, BTC and ETH. */
export const andList = (xs: string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
export const orList = (xs: string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`)

/** Account money, to the cent. */
export function usd(n: number | null | undefined, opts: { sign?: boolean } = {}): string {
  if (n == null || !Number.isFinite(n)) return '—'
  const cents = Math.round(n * 100) / 100
  const sign = opts.sign ? (cents > 0 ? '+' : cents < 0 ? '−' : '') : cents < 0 ? '−' : ''
  return `${sign}$${Math.abs(cents).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** Down to the cent: never more than there is. To a computer 19.99 is 1998.9999999999998 cents, so a hair over first. */
export const cents = (n: number) => Math.floor(n * 100 + 1e-6) / 100

/** Big numbers the short way: $1.2M, $840K. */
export function compact(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  const a = Math.abs(n)
  // One decimal only while it helps ($26.8M, $1.2B), never on three digits ($492M).
  const short = (v: number, unit: string) => `$${Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)}${unit}`
  if (a >= 1e9) return short(n / 1e9, 'B')
  if (a >= 1e6) return short(n / 1e6, 'M')
  if (a >= 1e3) return `$${(n / 1e3).toFixed(0)}K`
  return `$${n.toFixed(0)}`
}

/** A fraction as a percentage: 0.0523 → 5.23%. */
export function pct(f: number | null | undefined, opts: { sign?: boolean; dp?: number } = {}): string {
  if (f == null || !Number.isFinite(f)) return '—'
  const v = f * 100
  const dp = opts.dp ?? (Math.abs(v) >= 10 ? 1 : 2)
  const sign = opts.sign ? (v > 0 ? '+' : v < 0 ? '−' : '') : v < 0 ? '−' : ''
  return `${sign}${Math.abs(v).toFixed(dp)}%`
}

export const shortWallet = (w: string | null | undefined) => (w ? `${w.slice(0, 4)}…${w.slice(-4)}` : '')

export function ago(sec: number, now: number): string {
  const d = Math.max(0, now - sec)
  if (d < 60) return 'just now'
  if (d < 3600) return `${Math.floor(d / 60)}m ago`
  if (d < 86_400) return `${Math.floor(d / 3600)}h ago`
  return `${Math.floor(d / 86_400)}d ago`
}

/** The same in words, for a sentence: "42 min ago". */
export function agoWords(at: number, now: number): string {
  const min = Math.max(0, Math.floor((now - at) / 60))
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 48 * 60 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / 1440)} days ago`
}

export function held(sec: number): string {
  if (sec < 60) return `${sec}s`
  if (sec < 3600) return `${Math.floor(sec / 60)}m`
  if (sec < 86_400) return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`
  return `${Math.floor(sec / 86_400)}d ${Math.floor((sec % 86_400) / 3600)}h`
}

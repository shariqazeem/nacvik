/**
 * The price, as this browser saw it, every couple of seconds: kept per market for the last hour, so a trade
 * that lasted seventy seconds can still be run back point by point when it closes (an hourly or even a
 * five-minute candle shows nothing of it). Kept in localStorage so a reload in the middle of a trade keeps
 * its path. Nothing here is sent anywhere.
 */

export type Sample = { t: number; p: number }

const KEY = 'nv-samples'
const KEEP_MS = 60 * 60_000
/** Two readings closer than this are one: the price polls every two seconds. */
const MIN_GAP_MS = 900

type Store = Record<string, Sample[]>
let mem: Store | null = null
let dirty = false
let flushAt: ReturnType<typeof setTimeout> | null = null

function load(): Store {
  if (mem) return mem
  mem = {}
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(KEY) : null
    if (raw) mem = JSON.parse(raw) as Store
  } catch {}
  return mem
}

function flushSoon() {
  dirty = true
  if (flushAt || typeof window === 'undefined') return
  flushAt = setTimeout(() => {
    flushAt = null
    if (!dirty || !mem) return
    dirty = false
    try {
      window.localStorage.setItem(KEY, JSON.stringify(mem))
    } catch {}
  }, 4000)
}

/** Keeps one reading of a market's price. */
export function keepSample(marketId: string, p: number | null, t = Date.now()) {
  if (p == null || !Number.isFinite(p) || p <= 0 || !marketId) return
  const s = load()
  const list = (s[marketId] ??= [])
  const last = list[list.length - 1]
  if (last && t - last.t < MIN_GAP_MS) {
    last.p = p
    return
  }
  list.push({ t, p })
  const cut = t - KEEP_MS
  if (list.length && list[0].t < cut) s[marketId] = list.filter(x => x.t >= cut)
  flushSoon()
}

/** The readings between two moments (ms), oldest first. */
export function samplesBetween(marketId: string, from: number, to: number): Sample[] {
  return (load()[marketId] ?? []).filter(x => x.t >= from && x.t <= to)
}

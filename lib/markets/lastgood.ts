/**
 * The last good answer, for what the market screens show (the market list, one market, candles): an answer
 * younger than `freshMs` is served as it is; an older one is served at once while one refresh runs behind
 * it; a refresh that fails or comes back worse (`good` says no) keeps the last good one. Only with no answer
 * yet does a request wait for Pacifica, and only then can it fail. One refresh per key at a time, shared by
 * every request in this process. Never for orders: they read fresh prices (lib/live/real.ts).
 *
 * With `old`, an answer older than `old.afterMs` is too old to show as it is: a price from an hour ago,
 * served first, reads as live and then jumps. The request waits up to `old.waitMs` for the refresh, and
 * serves the old answer, marked stale, only when the refresh fails or doesn't come in time.
 */

export type LastGood<T> = { value: T; at: number; stale: boolean }
/** When a kept answer is too old to serve at once, and how long a request waits for the refresh instead. */
export type TooOld = { afterMs: number; waitMs: number }

type Entry = { at: number; value: unknown }
type Running = { p: Promise<unknown>; at: number }
type Shared = { store: Map<string, Entry>; loading: Map<string, Running>; retrying: Map<string, Promise<unknown>> }
// One store per process, kept on globalThis: Next compiles the start-up warm-up (instrumentation.ts) apart
// from the routes, so this module can load more than once in a process, and every copy must share it.
const g = globalThis as typeof globalThis & { __nacvikLastGood?: Shared }
const shared = (g.__nacvikLastGood ??= { store: new Map(), loading: new Map(), retrying: new Map() })
shared.retrying ??= new Map()
const store = shared.store
const loading = shared.loading
const retrying = shared.retrying
/** Keys kept at most; the longest unused go first. */
const MAX_KEYS = 2_000
/** A refresh still running after this long is given up for a new one, so one hung request can't freeze a key. */
const STUCK_MS = 20_000

function keep(key: string, value: unknown) {
  store.delete(key)
  store.set(key, { at: Date.now(), value })
  if (store.size > MAX_KEYS) store.delete(store.keys().next().value as string)
}

function refresh<T>(key: string, load: () => Promise<T>, good: (v: T) => boolean): Promise<T> {
  const running = loading.get(key)
  if (running && Date.now() - running.at < STUCK_MS) return running.p as Promise<T>
  const p: Promise<T> = load()
    .then(value => {
      const had = store.get(key)
      if (had && !good(value)) return had.value as T
      keep(key, value)
      return value
    })
    .finally(() => {
      if (loading.get(key)?.p === p) loading.delete(key)
    })
  loading.set(key, { p, at: Date.now() })
  return p
}

export async function lastGood<T>(key: string, freshMs: number, load: () => Promise<T>, good: (v: T) => boolean = () => true, old?: TooOld): Promise<LastGood<T>> {
  const hit = store.get(key)
  const age = hit ? Date.now() - hit.at : Infinity
  if (hit && age < freshMs) {
    // Used: it stays among the kept keys.
    store.delete(key)
    store.set(key, hit)
    return { value: hit.value as T, at: hit.at, stale: false }
  }
  const next = refresh(key, load, good)
  if (hit) {
    next.catch(() => {})
    if (old && age >= old.afterMs) {
      // Too old to show as it is: wait a moment for the refresh. A refresh that came back worse keeps the
      // old answer and its time, so it's still marked stale.
      const value = await within(old.waitMs, next).catch(() => hit.value as T)
      const at = store.get(key)?.at ?? hit.at
      return { value, at, stale: Date.now() - at >= freshMs }
    }
    return { value: hit.value as T, at: hit.at, stale: true }
  }
  const value = await next
  return { value, at: store.get(key)?.at ?? Date.now(), stale: false }
}

/** What's kept for a key right now, asking nobody: null with nothing kept, or when it's older than `maxAgeMs`. */
export function kept<T>(key: string, maxAgeMs: number): LastGood<T> | null {
  const hit = store.get(key)
  return hit && Date.now() - hit.at < maxAgeMs ? { value: hit.value as T, at: hit.at, stale: false } : null
}

/** How long the one more try waits, when there's nothing to serve yet and the first load failed. */
export const RETRY_MS = 4_000

/** Gives up waiting after `ms`; the promise itself carries on. */
function within<T>(ms: number, p: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`No answer within ${ms / 1000} s`)), ms)
    p.then(
      v => {
        clearTimeout(t)
        resolve(v)
      },
      e => {
        clearTimeout(t)
        reject(e)
      },
    )
  })
}

/**
 * The last good answer, and when there's none yet and the load fails, one more try within the same request
 * (waiting at most RETRY_MS) before it gives up. Requests failing together share that one try, and an answer
 * that comes after the wait is still kept, for the next request.
 */
export async function lastGoodOrRetry<T>(key: string, freshMs: number, load: () => Promise<T>, good: (v: T) => boolean = () => true, old?: TooOld): Promise<LastGood<T>> {
  try {
    return await lastGood(key, freshMs, load, good, old)
  } catch {
    let late = retrying.get(key) as Promise<T> | undefined
    if (!late) {
      const once = load()
      late = once
      retrying.set(key, once)
      once
        .then(
          v => {
            if (!store.has(key) || good(v)) keep(key, v)
          },
          () => {},
        )
        .finally(() => {
          if (retrying.get(key) === once) retrying.delete(key)
        })
    }
    const wait = late
    return lastGood(key, freshMs, () => within(RETRY_MS, wait), good, old)
  }
}

/** For tests: forget every answer. */
export function forgetLastGood() {
  store.clear()
  loading.clear()
  retrying.clear()
}

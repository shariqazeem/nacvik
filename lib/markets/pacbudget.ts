/**
 * Pacifica's rate limit, as Pacifica itself reports it. Every answer carries a `ratelimit` header
 * ("credits";r=990;t=59: r is the credits left, times ten, and t the seconds until the window refreshes).
 * The limit is per IP, so this server's web app and engine share it. What you do (approving trading,
 * placing or closing a trade) always goes; screens keep a small reserve; background reads (your history,
 * equity curves, old charts) wait while the window is low, so they never take the credits your next tap
 * needs.
 */

import { AsyncLocalStorage } from 'node:async_hooks'

export type Priority = 'user' | 'view' | 'background'

const lane = new AsyncLocalStorage<Priority>()

/** Runs `fn` with every Pacifica request inside it at this priority (a trade's checks: 'user'; history: 'background'). */
export function withPriority<T>(kind: Priority, fn: () => Promise<T>): Promise<T> {
  return lane.run(kind, fn)
}

/** The priority of the request being made now, if a caller set one. */
export function priorityNow(): Priority | undefined {
  return lane.getStore()
}

/** Credits each kind leaves untouched for the kinds above it. */
const RESERVE: Record<Priority, number> = { user: 0, view: 12, background: 40 }

/**
 * About what one read takes from Pacifica's window (measured 17 Dec): a page of candles or history, a portfolio
 * or account settings ten to twelve credits; prices, an account or open orders about one. A background read
 * waits for room for all of it plus the reserve, so a round of pages never spends what the screens need.
 */
export function costOf(path: string): number {
  return /\/(kline[/?]|trades\/history|orders\/history|positions\/history|funding\/history|portfolio|account\/settings|account\/balance\/history)/.test(path) ? 12 : 1
}

type State = { left: number | null; until: number; limited: number }
const g = globalThis as unknown as { __pacBudget?: State }
const s = (g.__pacBudget ??= { left: null, until: 0, limited: 0 })

/** Reads Pacifica's own count from an answer's headers. */
export function noteRate(h: Headers, status: number) {
  const m = /r=(\d+(?:\.\d+)?)\s*;\s*t=(\d+)/.exec(h.get('ratelimit') ?? '')
  if (m) {
    s.left = Number(m[1]) / 10
    s.until = Date.now() + Number(m[2]) * 1000
  }
  if (status === 429) {
    s.left = 0
    s.limited = Date.now()
    // No header: assume a few seconds, the way a short burst clears.
    if (!m) s.until = Date.now() + 5_000
  }
}

/** Whether a request of this kind may go now. */
export function mayCall(kind: Priority, cost = 1): boolean {
  if (kind === 'user') return true
  if (s.left == null || Date.now() >= s.until) return true
  return s.left - cost >= RESERVE[kind]
}

/** Milliseconds until the window refreshes (0 when it's open). */
export function refreshIn(): number {
  return Math.max(0, s.until - Date.now())
}

/** Waits until a request of this kind may go, up to `maxMs`. False when it still may not. */
export async function waitTurn(kind: Priority, maxMs: number, cost = 1): Promise<boolean> {
  const end = Date.now() + maxMs
  while (!mayCall(kind, cost)) {
    const wait = Math.min(refreshIn() + 250, end - Date.now())
    if (wait <= 0) return false
    await new Promise(r => setTimeout(r, wait))
  }
  return true
}

// ---- what we spend: every Pacifica request, counted by kind and path, summed in the log once a minute ----
type Tally = { n: number; limited: number; by: Map<string, number> }
const gt = globalThis as unknown as { __pacTally?: Tally; __pacTallyTimer?: ReturnType<typeof setInterval> }
const tally = (gt.__pacTally ??= { n: 0, limited: 0, by: new Map() })

/** Counts one request to Pacifica: its kind, its path without the query or a wallet, and whether it was limited. */
export function countCall(kind: Priority, path: string, status: number) {
  const key = `${kind} ${path.split('?')[0].replace(/[1-9A-HJ-NP-Za-km-z]{32,44}/g, ':w')}`
  tally.n++
  if (status === 429) tally.limited++
  tally.by.set(key, (tally.by.get(key) ?? 0) + 1)
}

/** The last minute's requests in one line, then a fresh count; null when there were none. */
export function tallyLine(): string | null {
  if (!tally.n) return null
  const top = [...tally.by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k} ${n}`).join(', ')
  const line = `pacifica 60s: ${tally.n} calls${tally.limited ? `, ${tally.limited} limited` : ''}, ${s.left ?? '?'} credits left · ${top}`
  tally.n = 0
  tally.limited = 0
  tally.by.clear()
  return line
}

if (typeof setInterval === 'function' && !gt.__pacTallyTimer && process.env.NODE_ENV !== 'test') {
  gt.__pacTallyTimer = setInterval(() => {
    const line = tallyLine()
    if (line) console.log(`${new Date().toISOString()} ${line}`)
  }, 60_000)
  gt.__pacTallyTimer.unref?.()
}

/** A fresh window, as after a restart (for the tests). */
export function resetBudget() {
  s.left = null
  s.until = 0
  s.limited = 0
}

/** For the health line and the tests. */
export function budgetNow(): { left: number | null; refreshInMs: number; limitedAgoMs: number | null } {
  return { left: s.left, refreshInMs: refreshIn(), limitedAgoMs: s.limited ? Date.now() - s.limited : null }
}

/** Pacifica is busy for screens: a read that would dip into the reserve is skipped, and the last good answer shown. */
export class BusyError extends Error {
  constructor() {
    super('Pacifica is busy for a moment')
    this.name = 'BusyError'
  }
}

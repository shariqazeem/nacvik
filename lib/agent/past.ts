import { createHash } from 'node:crypto'
import { db, now } from '@/lib/db'
import type { Candle } from '@/lib/markets/types'
import { pacCandlesBetween } from '@/lib/markets/pacifica'
import { mayCall } from '@/lib/markets/pacbudget'
import { REAL_LIMITS } from '@/lib/live/limits'
import { pastRun, PAST_DAYS, type PastMarket, type PastRun } from './backtest'
import { coached } from './coach'
import type { Strategy } from './learn'
import { allMarks, yourLevels, type MarkRow } from './marks'
import { agentOf } from './trader'

/**
 * Its rules on past prices, kept per agent: the engine tests them whenever the strategy (with your rules laid
 * over it) or your marks change, and again every 6 hours as the window moves; the result is a row every screen,
 * the unlock gate and the ready check read the same way. Candles are fetched once per market for everyone (two
 * requests: 15-minute and hourly), in the background lane, so a test never takes the credits a trade needs.
 */

/** A test this old is run again on the newer days. */
const STALE_S = 6 * 3600
/** After a test that couldn't run, the next try waits this long. */
const RETRY_S = 30 * 60
const CANDLES_MS = 20 * 60_000

export type PastState = { state: 'ok'; run: PastRun; at: number } | { state: 'testing' } | { state: 'failed'; at: number } | { state: 'none' }

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS agent_past (
      wallet TEXT PRIMARY KEY,
      sig TEXT NOT NULL,
      at INTEGER NOT NULL,
      run TEXT,
      error TEXT
    );
  `)
  ready = true
}

/** The size every past trade is: its starting real size, $25 at its leverage (3× at most). */
export const pastSize = (s: Strategy) => ({ marginUsd: REAL_LIMITS.perTradeUsd, leverage: Math.max(1, Math.min(REAL_LIMITS.maxLeverage, Math.floor(s.leverage) || 1)) })

/** What the test depends on: the decision's numbers and your marks, so a change to either runs it again. */
function sigOf(s: Strategy, marks: MarkRow[]): string {
  const k = { m: s.markets.map(m => m.id), sides: s.sides, t: s.withTrendOnly, e: s.entry, mv: s.maxMove1h, lev: s.leverage, st: s.stopPct, tg: s.targetPct, cd: s.cooldownMin, d: s.maxPerDay, marks: marks.map(m => [m.id, m.gone]) }
  return createHash('sha1').update(JSON.stringify(k)).digest('hex').slice(0, 16)
}

/** The strategy it trades now (yours, with your rules laid over it) and your marks; null without a strategy. */
function inputsOf(wallet: string): { s: Strategy; marks: MarkRow[]; sig: string } | null {
  const learned = agentOf(wallet)?.learned?.strategy
  if (!learned) return null
  const s = coached(wallet, learned, 'practice').strategy
  const marks = allMarks(wallet)
  return { s, marks, sig: sigOf(s, marks) }
}

type Row = { sig: string; at: number; run: string | null; error: string | null }
const rowOf = (wallet: string) => (table(), db().prepare('SELECT sig, at, run, error FROM agent_past WHERE wallet = ?').get(wallet) as Row | undefined)

/** Its test as every screen reads it: the result for the rules it trades now, testing, couldn't, or no strategy yet. */
export function pastStateOf(wallet: string): PastState {
  const i = inputsOf(wallet)
  if (!i) return { state: 'none' }
  const r = rowOf(wallet)
  if (!r || r.sig !== i.sig) return { state: 'testing' }
  if (r.run) return { state: 'ok', run: JSON.parse(r.run) as PastRun, at: r.at }
  return { state: 'failed', at: r.at }
}

/** Due for a test: never tested on these rules, tested over 6 hours ago, or a failed try over 30 minutes ago. */
function due(wallet: string): boolean {
  const i = inputsOf(wallet)
  if (!i) return false
  const r = rowOf(wallet)
  return !r || r.sig !== i.sig || now() - r.at > (r.run ? STALE_S : RETRY_S)
}

const cache = new Map<string, { at: number; m15: Candle[]; h1: Candle[] }>()
const loading = new Map<string, Promise<{ m15: Candle[]; h1: Candle[] }>>()

/** A market's last 31 days of 15-minute candles and 38 days of hourly ones (the read needs 160 hours before day one). */
async function candlesOf(symbol: string): Promise<{ m15: Candle[]; h1: Candle[] }> {
  const hit = cache.get(symbol)
  if (hit && Date.now() - hit.at < CANDLES_MS) return hit
  const going = loading.get(symbol)
  if (going) return going
  const p = (async () => {
    const end = Date.now()
    const [m15, h1] = await Promise.all([
      pacCandlesBetween(symbol, '15m', end - (PAST_DAYS + 1.5) * 86_400_000, end, 'background'),
      pacCandlesBetween(symbol, '1h', end - (PAST_DAYS + 8) * 86_400_000, end, 'background'),
    ])
    const v = { at: Date.now(), m15, h1 }
    cache.set(symbol, v)
    return v
  })().finally(() => loading.delete(symbol))
  loading.set(symbol, p)
  return p
}

/** Its markets' candles, for the test and for trying a change (lib/agent/adapt.ts). Markets with none are left out. */
export async function pastMarketsOf(s: Strategy): Promise<PastMarket[]> {
  const out: PastMarket[] = []
  for (const m of s.markets.filter(x => x.id.startsWith('pac-'))) {
    const c = await candlesOf(m.id.slice(4)).catch(() => null)
    if (c && c.m15.length > 200 && c.h1.length > 200) out.push({ id: m.id, symbol: m.symbol, maxLeverage: m.maxLeverage, m15: c.m15, h1: c.h1 })
  }
  return out
}

/** Your marks on a market as they stood at a moment: drawn by then, not yet moved or removed. */
export const marksAt = (marks: MarkRow[]) => (symbol: string, price: number, sec: number) => yourLevels(marks.filter(m => m.symbol === symbol && m.at <= sec && (m.gone == null || m.gone > sec)), price, sec)

const running = new Set<string>()

/** Tests its rules on the last 30 days and keeps the result. Null when it couldn't (no candles, or no strategy). */
export async function testPast(wallet: string): Promise<PastRun | null> {
  const i = inputsOf(wallet)
  if (!i || running.has(wallet)) return null
  running.add(wallet)
  try {
    const markets = await pastMarketsOf(i.s)
    const run = markets.length ? pastRun({ s: i.s, markets, to: Date.now(), ...pastSize(i.s), yours: marksAt(i.marks) }) : null
    savePast(wallet, run, i.sig)
    return run
  } catch (e) {
    savePast(wallet, null, i.sig, e instanceof Error ? e.message : String(e))
    return null
  } finally {
    running.delete(wallet)
  }
}

/** Keeps a test's result for the rules it ran on (the current ones when `sig` is left out: tests). */
export function savePast(wallet: string, run: PastRun | null, sig?: string, error?: string) {
  table()
  const s = sig ?? inputsOf(wallet)?.sig
  if (!s) return
  db()
    .prepare('INSERT INTO agent_past (wallet, sig, at, run, error) VALUES (?, ?, ?, ?, ?) ON CONFLICT(wallet) DO UPDATE SET sig = excluded.sig, at = excluded.at, run = excluded.run, error = excluded.error')
    .run(wallet, s, now(), run ? JSON.stringify(run) : null, run ? null : (error ?? 'no candles'))
}

/** Starts a test when one is due and none is running; the screen reads the result once it lands. */
export function testPastSoon(wallet: string) {
  if (due(wallet) && !running.has(wallet)) void testPast(wallet)
}

/** The engine's turn: tests up to `max` agents that are due one, while Pacifica's window has room for background reads. */
export async function pastAll(max = 2): Promise<number> {
  const rows = db().prepare("SELECT wallet FROM agents WHERE json_extract(learned, '$.strategy') IS NOT NULL AND substr(wallet, 1, 6) != 'guest_' ORDER BY updated_at DESC").all() as { wallet: string }[]
  let n = 0
  for (const r of rows) {
    if (n >= max || !mayCall('background', 4)) break
    if (!due(r.wallet)) continue
    n++
    await testPast(r.wallet)
  }
  return n
}

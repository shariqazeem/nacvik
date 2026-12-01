import crypto from 'node:crypto'
import { db, now } from '@/lib/db'
import type { Candle } from '@/lib/markets/types'
import { completeResult, getDay, type DayResult } from './days'
import { EVENTS } from './events'

/**
 * Sharing a finished Hard Day: an unguessable link to the day's result (the coin, the dates, what you did
 * and what every leverage went through), with a card for X. Nothing about who played it.
 */

let ready = false
function table() {
  if (ready) return
  db().exec('CREATE TABLE IF NOT EXISTS day_shares (token TEXT PRIMARY KEY, run_id INTEGER NOT NULL UNIQUE, created_at INTEGER NOT NULL)')
  ready = true
}

/** The share token for one of your finished days, made the first time you share it. */
export function shareToken(wallet: string, runId: number): string {
  table()
  const run = db().prepare("SELECT wallet, who, finished_at FROM day_runs WHERE id = ?").get(runId) as { wallet: string; who: string; finished_at: number | null } | undefined
  if (!run || run.wallet !== wallet || run.who !== 'you') throw new Error('That day isn’t yours.')
  if (run.finished_at == null) throw new Error('Finish the day first.')
  const had = db().prepare('SELECT token FROM day_shares WHERE run_id = ?').get(runId) as { token: string } | undefined
  if (had) return had.token
  const token = crypto.randomBytes(9).toString('base64url')
  db().prepare('INSERT INTO day_shares (token, run_id, created_at) VALUES (?, ?, ?)').run(token, runId, now())
  return token
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function range(a: number, b: number): string {
  const x = new Date(a * 1000)
  const y = new Date(b * 1000)
  if (x.getUTCMonth() !== y.getUTCMonth()) return `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]} – ${y.getUTCDate()} ${MONTHS[y.getUTCMonth()]} ${y.getUTCFullYear()}`
  return `${x.getUTCDate()}–${y.getUTCDate()} ${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}`
}
const money = (n: number) => `${n < 0 ? '−' : n > 0 ? '+' : ''}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export type Shared = {
  symbol: string
  name: string
  dates: string
  event: string | null
  headline: string
  tone: 'up' | 'down' | 'ink'
  sub: string
  lanes: { lev: number; liquidated: boolean; frac: number; pnl: number; own: boolean }[]
  side: 'long' | 'short'
  line: number[]
}

/** What a shared day shows: public, and about the day and the trade only. */
export function shared(token: string): Shared | null {
  table()
  const r = db()
    .prepare('SELECT r.result, d.id AS day_id, d.symbol, d.name, d.kind, d.candles, d.warmup FROM day_shares s JOIN day_runs r ON r.id = s.run_id JOIN days d ON d.id = r.day_id WHERE s.token = ?')
    .get(token) as { result: string; day_id: string; symbol: string; name: string; kind: string; candles: string; warmup: number } | undefined
  if (!r) return null
  const x = completeResult(JSON.parse(r.result) as DayResult, getDay(r.day_id)!)
  const cs = JSON.parse(r.candles) as Candle[]
  const day = cs.slice(r.warmup - 1)
  const liq = x.trades.filter(t => t.reason === 'liquidated')
  const first = x.trades[0]
  const survivors = x.lanes.rows.filter(l => !l.liquidated)
  const headline = !first ? 'Sat it out.' : x.pnl >= 0.005 ? `${money(x.pnl)} on the day.` : liq.length ? `Liquidated at ${liq[0].leverage}×.` : `${money(x.pnl)} on the day.`
  const dead = x.lanes.rows.filter(l => l.liquidated)
  const sub = dead.length
    ? survivors.length
      ? `On this day, only ${survivors.map(l => `${l.lev}×`).join(' and ')} survived a ${x.lanes.side} from ${first ? 'that entry' : 'the open'}.`
      : `On this day, every leverage was liquidated.`
    : `Every leverage survived this day. Fees did the damage.`
  const span = Math.max(1, day.length - 2 - x.lanes.from)
  const step = Math.max(1, Math.floor(day.length / 60))
  return {
    symbol: r.symbol,
    name: r.name,
    dates: range(Math.floor(cs[r.warmup - 1].ts / 1000), Math.floor(cs[cs.length - 1].ts / 1000)),
    event: EVENTS[r.day_id] ?? null,
    headline,
    tone: x.pnl >= 0.005 ? 'up' : liq.length ? 'down' : 'ink',
    sub,
    side: x.lanes.side,
    lanes: x.lanes.rows.map(l => ({ lev: l.lev, liquidated: l.liquidated, frac: l.liquidated && l.when != null ? Math.max(0.03, Math.min(1, (l.when - x.lanes.from) / span)) : 1, pnl: l.pnl, own: l.lev === x.lanes.own })),
    line: day.filter((_, i) => i % step === 0).map(c => c.c),
  }
}

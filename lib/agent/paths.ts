import { db, keeps } from '@/lib/db'
import type { Strand, Strands } from '@/lib/client/agent'
import { itsTrades, lessonsOf, realTrades } from '@/lib/live/realtrades'
import { keptCandles } from '@/lib/markets/history'
import { FRAME_MS } from '@/lib/markets/types'
import { positionsOf, type Position } from '@/lib/practice/book'
import { lineTo, pathBetween, type PathOf } from './path'

/**
 * Every closed trade your agent is made of, as it went (./path.ts): yours that it learned from, its own practice, and
 * its own trades with your money. A real trade's candles are read once, in the background, after it closes (readRuns in lib/live/realtrades.ts); a
 * practice trade's are already kept for its looks. Nothing here asks the exchange for anything, and a path never changes.
 */

let ready = false
function table() {
  if (ready) return
  db().exec('CREATE TABLE IF NOT EXISTS practice_paths (id INTEGER PRIMARY KEY, path TEXT NOT NULL)')
  ready = keeps()
}

export type Paths = {
  you: Record<number, number[]>
  agent: Record<number, number[]>
  real: Record<number, number[]>
  /** How many real ones nobody has read the candles of yet: a straight line until then. */
  waits: number
}

/** The newest hundred of each, by the id the trade has everywhere else. */
export function pathsOf(wallet: string): Paths {
  const { you, real } = realOnes(wallet)
  const by = (ps: Went[]) => Object.fromEntries(ps.map(x => [x.p.id, x.path]))
  return { you: by(you), agent: practicePaths(wallet), real: by(real), waits: [...you, ...real].filter(x => x.waits).length }
}

/** Your own closed trades' paths alone, by id: what's shared with the person you passed your agent to. */
export const yourPaths = (wallet: string): Map<number, number[]> => new Map(realOnes(wallet).you.map(x => [x.p.id, x.path]))

export type Went = { p: Position; path: number[]; waits?: boolean }
/** The newest hundred real trades on the account, yours and your agent's, each with its path: the straight line until its candles are read. */
function realOnes(wallet: string): { you: Went[]; real: Went[] } {
  const trades = realTrades(wallet)
  const ranOf = new Map(trades.map(t => [t.fillIds[0], t.ran]))
  const went = (p: Position): Went => ({ p, path: ranOf.get(p.id)?.path || lineTo(p as PathOf), waits: ranOf.get(p.id) === undefined })
  return { you: lessonsOf(wallet, trades).slice(0, 100).map(went), real: itsTrades(wallet, trades).slice(0, 100).map(went) }
}

export const strand = (p: Pick<Position, 'symbol' | 'side' | 'closed_at' | 'pnl'>, path: number[]): Strand => ({ symbol: p.symbol, side: p.side, at: p.closed_at ?? 0, pnl: Math.round((p.pnl ?? 0) * 100) / 100, path })

/** The same, without prices, sizes or ids, oldest first: what goes with an agent you pass on. */
export function strandsOf(wallet: string): Strands {
  const { you, real } = realOnes(wallet)
  const old = (ps: Went[]) => ps.map(x => strand(x.p, x.path)).reverse()
  return { you: old(you), agent: practiceStrands(wallet), real: old(real) }
}

/** The newest hundred of its practice trades, each with its path, oldest first. */
export function practiceWent(wallet: string): Went[] {
  const paths = practicePaths(wallet)
  return positionsOf(wallet, 'agent', 'closed', 100)
    .filter(p => paths[p.id])
    .sort((a, b) => (a.closed_at ?? 0) - (b.closed_at ?? 0) || a.id - b.id)
    .map(p => ({ p, path: paths[p.id] }))
}
export const practiceStrands = (wallet: string): Strand[] => practiceWent(wallet).map(x => strand(x.p, x.path))

/** Its practice, by id. */
export function practicePaths(wallet: string): Record<number, number[]> {
  table()
  const out: Record<number, number[]> = {}
  const closed = positionsOf(wallet, 'agent', 'closed', 100)
  const kept = new Map((db().prepare(`SELECT id, path FROM practice_paths WHERE id IN (${closed.map(() => '?').join(',') || 'NULL'})`).all(...closed.map(p => p.id)) as { id: number; path: string }[]).map(r => [r.id, r.path]))
  const candles = new Map<string, ReturnType<typeof keptCandles>>()
  const put = db().prepare('INSERT OR REPLACE INTO practice_paths (id, path) VALUES (?, ?)')
  for (const p of closed) {
    const had = kept.get(p.id)
    if (had) {
      out[p.id] = JSON.parse(had) as number[]
      continue
    }
    if (p.closed_at == null || p.exit == null) continue
    if (!candles.has(p.symbol)) candles.set(p.symbol, keptCandles(p.symbol))
    const path = pathBetween({ side: p.side, entry: p.entry, exit: p.exit, stop: p.stop, openedAt: p.opened_at * 1000, closedAt: p.closed_at * 1000 }, candles.get(p.symbol)!, FRAME_MS['15m'])
    out[p.id] = path
    // One that closed a moment ago gets its last candles later; after that it's the same for good.
    if (Date.now() - p.closed_at * 1000 > 20 * 60_000) put.run(p.id, JSON.stringify(path))
  }
  return out
}

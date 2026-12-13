import { db } from '@/lib/db'

/**
 * Your marks on the chart: levels you draw yourself, in ink, beside the agent's own in magenta. Each one keeps
 * when it was made and when it went, so every trade is read against the marks that stood on the chart when you
 * took it, and the agent learns whether your own levels work for you (lib/agent/learn.ts, "own-levels").
 * Moving a mark ends the old one and starts a new one, so that history stays true.
 */

export type Mark = { id: number; symbol: string; price: number; at: number }
export type MarkRow = Mark & { gone: number | null }

/** The most live marks on one market: a trader's plan, not a fence of lines. */
export const MAX_MARKS = 12

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS chart_marks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      symbol TEXT NOT NULL,
      price REAL NOT NULL,
      at INTEGER NOT NULL,
      gone INTEGER
    );
    CREATE INDEX IF NOT EXISTS chart_marks_by_owner ON chart_marks (wallet, symbol);
  `)
  ready = true
}

const symbolOf = (s: string) => s.trim().toUpperCase()
const priced = (p: unknown): p is number => typeof p === 'number' && Number.isFinite(p) && p > 0

/** The marks standing on one market now, highest first. */
export function marksOf(wallet: string, symbol: string): Mark[] {
  table()
  return db()
    .prepare('SELECT id, symbol, price, at FROM chart_marks WHERE wallet = ? AND symbol = ? AND gone IS NULL ORDER BY price DESC')
    .all(wallet, symbolOf(symbol)) as Mark[]
}

export function addMark(wallet: string, symbol: string, price: number, t = Date.now()): Mark {
  if (!priced(price)) throw new Error('A mark needs a price.')
  if (!symbolOf(symbol)) throw new Error('A mark needs a market.')
  if (marksOf(wallet, symbol).length >= MAX_MARKS) throw new Error(`${MAX_MARKS} marks on one market at most. Remove one first.`)
  const id = Number(db().prepare('INSERT INTO chart_marks (wallet, symbol, price, at) VALUES (?, ?, ?, ?)').run(wallet, symbolOf(symbol), price, t).lastInsertRowid)
  return { id, symbol: symbolOf(symbol), price, at: t }
}

/** Moves a mark: the old place ends now and a new mark starts, so trades taken before still read it where it stood. */
export function moveMark(wallet: string, id: number, price: number, t = Date.now()): Mark {
  if (!priced(price)) throw new Error('A mark needs a price.')
  table()
  const d = db()
  const cur = d.prepare('SELECT symbol FROM chart_marks WHERE id = ? AND wallet = ? AND gone IS NULL').get(id, wallet) as { symbol: string } | undefined
  if (!cur) throw new Error('That mark is gone.')
  const next = d.transaction(() => {
    d.prepare('UPDATE chart_marks SET gone = ? WHERE id = ?').run(t, id)
    return Number(d.prepare('INSERT INTO chart_marks (wallet, symbol, price, at) VALUES (?, ?, ?, ?)').run(wallet, cur.symbol, price, t).lastInsertRowid)
  })()
  return { id: next, symbol: cur.symbol, price, at: t }
}

export function removeMark(wallet: string, id: number, t = Date.now()): boolean {
  table()
  return db().prepare('UPDATE chart_marks SET gone = ? WHERE id = ? AND wallet = ? AND gone IS NULL').run(t, id, wallet).changes > 0
}

/** Every mark you ever made, live or gone: for reading many trades at once. */
export function allMarks(wallet: string): MarkRow[] {
  table()
  return db().prepare('SELECT id, symbol, price, at, gone FROM chart_marks WHERE wallet = ? ORDER BY at').all(wallet) as MarkRow[]
}

/** The prices of the marks that stood on a market at a moment (ms). */
export function marksAt(all: MarkRow[], symbol: string, atMs: number): number[] {
  const s = symbolOf(symbol)
  return all.filter(m => m.symbol === s && m.at <= atMs && (m.gone == null || m.gone > atMs)).map(m => m.price)
}

/** How close counts as "at your mark": a third of the market's usual hourly move, between 0.3% and 1.2%. */
export function markTolerance(atr1h: number | null | undefined): number {
  return atr1h != null && Number.isFinite(atr1h) && atr1h > 0 ? Math.min(0.012, Math.max(0.003, atr1h / 3)) : 0.006
}

/** Which of your marks a trade used: the one at its entry, at its stop (stops sit a little past a level) and at its target. */
export type NearMarks = { had: number; entry?: number; stop?: number; target?: number }

export function nearMarks(marks: number[], t: { entry: number; stop: number | null; target: number | null }, tol: number): NearMarks | null {
  if (!marks.length) return null
  const closest = (px: number | null, within: number): number | undefined => {
    if (px == null || !(px > 0)) return undefined
    let best: number | undefined
    let gap = Infinity
    for (const m of marks) {
      const d = Math.abs(m - px) / px
      if (d <= within && d < gap) {
        gap = d
        best = m
      }
    }
    return best
  }
  const out: NearMarks = { had: marks.length }
  const entry = closest(t.entry, tol)
  const stop = closest(t.stop, 2 * tol)
  const target = closest(t.target, tol)
  if (entry != null) out.entry = entry
  if (stop != null) out.stop = stop
  if (target != null) out.target = target
  return out
}

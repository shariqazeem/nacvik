import { db, keeps } from '@/lib/db'
import { zoneWrong } from '@/lib/markrule'
import { pacCandles } from '@/lib/markets/pacifica'
import { FIB_AT, fibAt } from './fib'
import { heldOf, levelBand, lineBand, touchTol, zoneBand, type Bar, type Held } from './held'
import { styleOf, zoneWidthWords, type MarkStyle } from './style'
import { step } from './steps'

/**
 * Your marks on the chart, drawn in ink beside the agent's own in magenta:
 *   a level   one price where you'd act;
 *   a zone    a band of price, between two edges;
 *   a line    a trendline through two points on the chart, running on to the right;
 *   a Fib     how much of a move price has taken back, from where the move began to where it ended;
 *   a note    your words, pinned to a candle.
 * Each one keeps when it was made and when it went, so every trade is read against the marks that stood on the
 * chart when you took it, and the agent learns whether your own levels work for you (lib/agent/learn.ts,
 * "own-levels"). Moving a mark ends the old one and starts a new one, so that history stays true.
 * Levels, zones, lines and the 0.5 and 0.618 of a Fib are also where it trades: a bounce at one is a setup for its calls
 * and trades, before its own levels (yourLevels, read by lib/agent/market-read.ts). Notes are yours alone.
 */

export type MarkKind = 'level' | 'zone' | 'trend' | 'fib' | 'note'
export const MARK_KINDS: readonly MarkKind[] = ['level', 'zone', 'trend', 'fib', 'note']

/**
 * `price` is the level, a zone's low edge, the first point of a line or a Fib, or a note's price. `price2` is a zone's
 * high edge or the second point. `t1` and `t2` are the moments of the two points, and `t1` a note's candle, in seconds.
 * `at` and the row's `gone` are in milliseconds.
 */
export type Mark = { id: number; symbol: string; kind: MarkKind; price: number; price2: number | null; t1: number | null; t2: number | null; text: string | null; at: number }
export type MarkRow = Mark & { gone: number | null }
/** What a new mark needs, by kind. */
export type MarkInput = { kind?: MarkKind; price: number; price2?: number | null; t1?: number | null; t2?: number | null; text?: string | null }

/** The most live marks on one market, of every kind. */
export const MAX_MARKS = 50
/** A note is a line or two, not a journal entry. */
export const NOTE_MAX = 140

let ready = false
function table() {
  if (ready) return
  const d = db()
  d.exec(`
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
  // Zones, lines and notes came after levels: the columns they need are added to a table that has only levels. The
  // web app and the engine share the file, so the other one may add a column first.
  const has = new Set((d.prepare('PRAGMA table_info(chart_marks)').all() as { name: string }[]).map(c => c.name))
  const add = (col: string, def: string) => {
    if (has.has(col)) return
    try {
      d.exec(`ALTER TABLE chart_marks ADD COLUMN ${col} ${def}`)
    } catch (e) {
      if (!(e instanceof Error && /duplicate column/i.test(e.message))) throw e
    }
  }
  add('kind', "TEXT NOT NULL DEFAULT 'level'")
  add('price2', 'REAL')
  add('t1', 'INTEGER')
  add('t2', 'INTEGER')
  add('text', 'TEXT')
  ready = keeps()
}

const COLS = 'id, symbol, kind, price, price2, t1, t2, text, at'
const symbolOf = (s: string) => s.trim().toUpperCase()
const priced = (p: unknown): p is number => typeof p === 'number' && Number.isFinite(p) && p > 0
const moment = (t: unknown): t is number => typeof t === 'number' && Number.isInteger(t) && t > 1_000_000_000 && t < 10_000_000_000

/** A mark as it is stored: its kind checked, a zone's edges low then high, a line's points in time order, a Fib's as they were drawn. */
function shapeOf(m: MarkInput): Omit<Mark, 'id' | 'symbol' | 'at'> {
  const kind: MarkKind = m.kind ?? 'level'
  if (!MARK_KINDS.includes(kind)) throw new Error('A mark is a level, a zone, a line, a Fib or a note.')
  if (!priced(m.price)) throw new Error('A mark needs a price.')
  if (kind === 'level') return { kind, price: m.price, price2: null, t1: null, t2: null, text: null }
  if (kind === 'zone') {
    if (!priced(m.price2)) throw new Error('A zone needs two prices.')
    const lo = Math.min(m.price, m.price2)
    const hi = Math.max(m.price, m.price2)
    const wrong = zoneWrong(lo, hi)
    if (wrong) throw new Error(wrong)
    return { kind, price: lo, price2: hi, t1: null, t2: null, text: null }
  }
  if (kind === 'trend') {
    if (!priced(m.price2)) throw new Error('A line needs two points.')
    if (!moment(m.t1) || !moment(m.t2)) throw new Error('A line needs two points on the chart.')
    if (m.t1 === m.t2) throw new Error('A line needs two points at different times.')
    const first = m.t1 < m.t2
    return { kind, price: first ? m.price : m.price2, price2: first ? m.price2 : m.price, t1: Math.min(m.t1, m.t2), t2: Math.max(m.t1, m.t2), text: null }
  }
  if (kind === 'fib') {
    if (!priced(m.price2)) throw new Error('A Fib needs two points.')
    if (!moment(m.t1) || !moment(m.t2)) throw new Error('A Fib needs two points on the chart.')
    if (Math.abs(m.price2 / m.price - 1) < 0.0005) throw new Error('A Fib needs two different prices.')
    return { kind, price: m.price, price2: m.price2, t1: m.t1, t2: m.t2, text: null }
  }
  const text = typeof m.text === 'string' ? m.text.replace(/\s+/g, ' ').trim() : ''
  if (!text) throw new Error('A note needs words.')
  if (text.length > NOTE_MAX) throw new Error(`A note is ${NOTE_MAX} characters at most.`)
  if (!moment(m.t1)) throw new Error('A note needs a place on the chart.')
  return { kind, price: m.price, price2: null, t1: m.t1, t2: null, text }
}

/** The marks standing on one market now, highest first. */
export const marksOf = (wallet: string, symbol: string): Mark[] => marksReader()(wallet, symbol)
/** The same for many accounts one after another: the question is put together once. */
export function marksReader(): typeof marksOf {
  table()
  const q = db().prepare(`SELECT ${COLS} FROM chart_marks WHERE wallet = ? AND symbol = ? AND gone IS NULL ORDER BY price DESC`)
  return (wallet, symbol) => q.all(wallet, symbolOf(symbol)) as Mark[]
}

/** One of yours that stands now. */
export function markOf(wallet: string, id: number): Mark | null {
  table()
  return (db().prepare(`SELECT ${COLS} FROM chart_marks WHERE id = ? AND wallet = ? AND gone IS NULL`).get(id, wallet) as Mark | undefined) ?? null
}

/** Marks a level (a price), or a zone, a line, a Fib or a note (`{ kind, … }`). */
export function addMark(wallet: string, symbol: string, input: number | MarkInput, t = Date.now()): Mark {
  const shape = shapeOf(typeof input === 'number' ? { price: input } : input)
  if (!symbolOf(symbol)) throw new Error('A mark needs a market.')
  if (marksOf(wallet, symbol).length >= MAX_MARKS) throw new Error(`${MAX_MARKS} marks on one market at most. Remove one first.`)
  const s = symbolOf(symbol)
  const id = Number(
    db()
      .prepare('INSERT INTO chart_marks (wallet, symbol, kind, price, price2, t1, t2, text, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(wallet, s, shape.kind, shape.price, shape.price2, shape.t1, shape.t2, shape.text, t).lastInsertRowid,
  )
  return { id, symbol: s, ...shape, at: t }
}

/** One that a browser kept until a wallet connected there. It's here once, also when that's said twice, or when you had drawn the same here already. */
export function bringMark(wallet: string, symbol: string, input: MarkInput): Mark {
  const shape = shapeOf(input)
  const parts = ['kind', 'price', 'price2', 't1', 't2', 'text'] as const
  return marksOf(wallet, symbol).find(m => parts.every(k => m[k] === shape[k])) ?? addMark(wallet, symbol, input)
}

/**
 * Moves a mark: a level or a note to a new price (`number`), or any part of a zone, a line or a Fib (`{ price, price2,
 * t1, t2 }`). The old place ends now and a new mark starts, so trades taken before still read it where it stood.
 */
export function moveMark(wallet: string, id: number, to: number | Partial<Omit<MarkInput, 'kind' | 'text'>>, t = Date.now()): Mark {
  const d = db()
  const cur = markOf(wallet, id)
  if (!cur) throw new Error('That mark is gone.')
  const patch = typeof to === 'number' ? { price: to } : to
  if (typeof to === 'number' && !priced(to)) throw new Error('A mark needs a price.')
  const shape = shapeOf({
    kind: cur.kind,
    price: patch.price ?? cur.price,
    price2: patch.price2 ?? cur.price2,
    t1: patch.t1 ?? cur.t1,
    t2: patch.t2 ?? cur.t2,
    text: cur.text,
  })
  const next = d.transaction(() => {
    d.prepare('UPDATE chart_marks SET gone = ? WHERE id = ?').run(t, id)
    return Number(
      d
        .prepare('INSERT INTO chart_marks (wallet, symbol, kind, price, price2, t1, t2, text, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(wallet, cur.symbol, shape.kind, shape.price, shape.price2, shape.t1, shape.t2, shape.text, t).lastInsertRowid,
    )
  })()
  return { id: next, symbol: cur.symbol, ...shape, at: t }
}

export function removeMark(wallet: string, id: number, t = Date.now()): boolean {
  table()
  return db().prepare('UPDATE chart_marks SET gone = ? WHERE id = ? AND wallet = ? AND gone IS NULL').run(t, id, wallet).changes > 0
}

export type MarksHeld = Held & { marks: number }

/**
 * Whether your marks hold after you draw them: each level, zone and line on your charts now, read on its market's
 * last 200 hourly candles from the hour you drew it. Each time price came to one, it turned or went through
 * (lib/agent/held.ts). Null with no marks to read.
 */
export async function heldFor(wallet: string, hourly: (symbol: string) => Promise<Bar[]> = s => pacCandles(s, '1h', 200)): Promise<MarksHeld | null> {
  const live = allMarks(wallet).filter(m => m.gone == null && m.kind !== 'note' && m.kind !== 'fib')
  if (!live.length) return null
  const sum: MarksHeld = { came: 0, turned: 0, through: 0, now: false, marks: 0 }
  // Its first six markets, newest marks first: enough to tell, and light on Pacifica.
  const symbols = [...new Set([...live].reverse().map(m => m.symbol))].slice(0, 6)
  for (const symbol of symbols) {
    const bars = await hourly(symbol).catch(() => [] as Bar[])
    if (bars.length < 6) continue
    const tol = touchTol(bars)
    for (const m of live.filter(x => x.symbol === symbol)) {
      const band =
        m.kind === 'zone' && m.price2 != null
          ? zoneBand(m.price, m.price2)
          : m.kind === 'trend' && m.t1 != null && m.t2 != null
            ? lineBand(sec => lineAt(m, sec), Math.min(m.t1, m.t2), tol)
            : levelBand(m.price, tol)
      const h = heldOf(bars, band, { from: m.at, away: tol })
      sum.marks++
      sum.came += h.came
      sum.turned += h.turned
      sum.through += h.through
      sum.now ||= h.now
    }
  }
  return sum.marks ? sum : null
}

/** How you analyse, from every mark you made (lib/agent/style.ts). */
export const styleFor = (wallet: string): MarkStyle => styleOf(allMarks(wallet))

/** When zones are how you analyse, or their usual width moves, your agent says so once and draws its levels that way. */
export function styleNews(wallet: string) {
  try {
    const s = styleFor(wallet)
    if (s.tool !== 'zone' || s.zoneHalf == null) return
    step(wallet, 'practice', 'learn', `You draw zones, about ${zoneWidthWords(s.zoneHalf)}. I draw my levels the same way now, on every pair, and I trade a dip into one of my zones the way you mark yours.`, { key: `style:zone:${Math.round(s.zoneHalf * 1000)}` })
  } catch {
    // Said at the next mark.
  }
}

/** Every mark you ever made, live or gone: for reading many trades at once. */
export function allMarks(wallet: string): MarkRow[] {
  table()
  return db().prepare(`SELECT ${COLS}, gone FROM chart_marks WHERE wallet = ? ORDER BY at`).all(wallet) as MarkRow[]
}

/** A line's price at a moment (seconds), on and past its two points. */
export function lineAt(m: Pick<Mark, 'price' | 'price2' | 't1' | 't2'>, sec: number): number | null {
  if (m.price2 == null || m.t1 == null || m.t2 == null || m.t2 === m.t1) return null
  const p = m.price + ((m.price2 - m.price) * (sec - m.t1)) / (m.t2 - m.t1)
  return p > 0 ? p : null
}

/** The prices a mark stands for at a moment: a level its price, a zone its two edges, a line its price then, a Fib its 0.5 and 0.618. Notes, none. */
export function pricesOf(m: Mark, sec: number): number[] {
  if (m.kind === 'zone') return m.price2 != null ? [m.price, m.price2] : [m.price]
  if (m.kind === 'trend') {
    const p = lineAt(m, sec)
    return p != null ? [p] : []
  }
  if (m.kind === 'fib') return FIB_AT.map(k => fibAt(m, k))
  if (m.kind === 'note') return []
  return [m.price]
}

const standing = (all: MarkRow[], symbol: string, atMs: number) => {
  const s = symbolOf(symbol)
  return all.filter(m => m.symbol === s && m.at <= atMs && (m.gone == null || m.gone > atMs))
}

/** The prices of the marks that stood on a market at a moment (ms): levels, zone edges and lines where they were. */
export function marksAt(all: MarkRow[], symbol: string, atMs: number): number[] {
  const sec = Math.floor(atMs / 1000)
  return standing(all, symbol, atMs).flatMap(m => pricesOf(m, sec))
}

/** The zones that stood on a market at a moment (ms), as [low, high]. */
export function zonesAt(all: MarkRow[], symbol: string, atMs: number): [number, number][] {
  return standing(all, symbol, atMs)
    .filter(m => m.kind === 'zone' && m.price2 != null)
    .map(m => [m.price, m.price2!] as [number, number])
}

/** How close counts as "at your mark": a third of the market's usual hourly move, between 0.3% and 1.2%. */
export function markTolerance(atr1h: number | null | undefined): number {
  return atr1h != null && Number.isFinite(atr1h) && atr1h > 0 ? Math.min(0.012, Math.max(0.003, atr1h / 3)) : 0.006
}

/** Which of your marks a trade used: the one at its entry, at its stop (stops sit a little past a level) and at its target. */
export type NearMarks = { had: number; entry?: number; stop?: number; target?: number }

/** A trade read against your marks; an entry inside one of your zones is at it too (its nearer edge). */
export function nearMarks(marks: number[], t: { entry: number; stop: number | null; target: number | null }, tol: number, zones: [number, number][] = []): NearMarks | null {
  if (!marks.length && !zones.length) return null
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
  let entry = closest(t.entry, tol)
  if (entry == null && t.entry > 0) {
    const z = zones.find(([lo, hi]) => t.entry >= lo * (1 - tol) && t.entry <= hi * (1 + tol))
    if (z) entry = Math.abs(t.entry - z[0]) <= Math.abs(t.entry - z[1]) ? z[0] : z[1]
  }
  const stop = closest(t.stop, 2 * tol)
  const target = closest(t.target, tol)
  if (entry != null) out.entry = entry
  if (stop != null) out.stop = stop
  if (target != null) out.target = target
  return out
}

/**
 * Your marks as places it trades, now: a level, the near edge of a zone (its top below price, its bottom above),
 * a line where it runs now, and the 0.5 and 0.618 of a Fib. `to` is how its reason names it: "to your mark at $57.62".
 */
export type YourLevel = { price: number; kind: 'level' | 'zone' | 'trend'; to: string }

const usd = (p: number) => (p >= 1 ? `$${p.toFixed(p >= 10 ? 2 : 3)}` : `$${Number(p.toPrecision(4))}`)

export function yourLevels(marks: Mark[], price: number, sec = Math.floor(Date.now() / 1000)): YourLevel[] {
  const out: YourLevel[] = []
  for (const m of marks) {
    if (m.kind === 'level') out.push({ price: m.price, kind: 'level', to: `to your mark at ${usd(m.price)}` })
    else if (m.kind === 'zone' && m.price2 != null) {
      const words = `your zone ${usd(m.price)}–${usd(m.price2)}`
      // Price inside the zone is neither above nor below it: nothing to bounce from until it leaves.
      if (price > m.price2) out.push({ price: m.price2, kind: 'zone', to: `into ${words}` })
      else if (price < m.price) out.push({ price: m.price, kind: 'zone', to: `into ${words}` })
    } else if (m.kind === 'trend') {
      const p = lineAt(m, sec)
      if (p != null && m.price2 != null) out.push({ price: p, kind: 'trend', to: `to your ${m.price2 >= m.price ? 'rising' : 'falling'} line at ${usd(p)}` })
    } else if (m.kind === 'fib') for (const k of FIB_AT) out.push({ price: fibAt(m, k), kind: 'level', to: `to the ${k} of your Fib at ${usd(fibAt(m, k))}` })
  }
  return out
}

/** Your marks on a market as places it trades now; none if they can't be read, so a look never stops on them. */
export function yourLevelsFor(wallet: string, symbol: string, price: number): YourLevel[] {
  try {
    return yourLevels(marksOf(wallet, symbol), price)
  } catch {
    return []
  }
}

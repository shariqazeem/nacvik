import { db, keeps } from '@/lib/db'
import { pacEquityRange, pacFillsPage, pacLeverages, pacOrdersPage, type PacFillRow, type PacOrderRow } from './pacifica'
import { fillFromPacifica, type Fill } from './roundtrips'

/**
 * Your Pacifica history, kept here: every fill and every order, read from Pacifica by your wallet's address
 * (public, no signature). It includes trades you made on Pacifica's own app, so your agent learns from
 * your whole record, not only what you did on Nacvik. The first read goes back up to 2,000 fills; after
 * that each sync reads only what's new. Running it twice changes nothing.
 */

/** Pages read on the first import: up to 2,000 fills. */
const FIRST_PAGES = 20
/** Pages read on a later sync before it stops looking for what's new. */
const NEXT_PAGES = 5
/** Between pages: history reads are heavy for Pacifica's rate limit, so they go one at a time. */
const GAP_MS = Number(process.env.PAC_HISTORY_GAP_MS ?? 1_200)
/** A sync that started this long ago and never finished is given up, so a crash can't block the next. */
const STUCK_MS = 3 * 60_000

const g = globalThis as unknown as { __historySchema?: number }
const SCHEMA = 1

function ensure() {
  if (g.__historySchema === SCHEMA) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS pac_fills (
      id INTEGER PRIMARY KEY,
      wallet TEXT NOT NULL,
      order_id INTEGER,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      amount REAL NOT NULL,
      price REAL NOT NULL,
      entry REAL NOT NULL,
      fee REAL NOT NULL,
      pnl REAL NOT NULL,
      cause TEXT NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS pac_fills_wallet ON pac_fills (wallet, at);
    CREATE TABLE IF NOT EXISTS pac_orders (
      order_id INTEGER PRIMARY KEY,
      wallet TEXT NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      type TEXT NOT NULL,
      status TEXT NOT NULL,
      price REAL,
      stop REAL,
      amount REAL NOT NULL,
      filled REAL NOT NULL,
      reduce_only INTEGER NOT NULL,
      parent INTEGER,
      at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS pac_orders_wallet ON pac_orders (wallet, at);
    CREATE TABLE IF NOT EXISTS pac_equity (
      wallet TEXT NOT NULL,
      at INTEGER NOT NULL,
      equity REAL NOT NULL,
      PRIMARY KEY (wallet, at)
    );
    CREATE TABLE IF NOT EXISTS pac_reads (
      key TEXT PRIMARY KEY,
      wallet TEXT NOT NULL,
      read TEXT,
      at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pac_ran (
      key TEXT PRIMARY KEY,
      wallet TEXT NOT NULL,
      hi REAL,
      lo REAL,
      path TEXT,
      at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pac_sync (
      wallet TEXT PRIMARY KEY,
      newest_fill INTEGER,
      newest_order INTEGER,
      fills INTEGER NOT NULL DEFAULT 0,
      complete INTEGER NOT NULL DEFAULT 0,
      running_since INTEGER,
      synced_at INTEGER,
      error TEXT,
      leverages TEXT
    );
  `)
  if (keeps()) g.__historySchema = SCHEMA
}

export type SyncState = {
  /** Fills kept for this wallet. */
  fills: number
  /** The whole history is here, not just the latest 2,000 fills. */
  complete: boolean
  running: boolean
  syncedAt: number | null
  error: string | null
}

export function syncState(wallet: string): SyncState {
  ensure()
  const r = db().prepare('SELECT fills, complete, running_since, synced_at, error FROM pac_sync WHERE wallet = ?').get(wallet) as
    | { fills: number; complete: number; running_since: number | null; synced_at: number | null; error: string | null }
    | undefined
  if (!r) return { fills: 0, complete: false, running: false, syncedAt: null, error: null }
  return { fills: r.fills, complete: r.complete === 1, running: r.running_since != null && Date.now() - r.running_since < STUCK_MS, syncedAt: r.synced_at, error: r.error }
}

/** Takes the wallet's sync for this process, or says another one has it. */
function claim(wallet: string): boolean {
  const now = Date.now()
  db().prepare('INSERT OR IGNORE INTO pac_sync (wallet) VALUES (?)').run(wallet)
  const r = db().prepare('UPDATE pac_sync SET running_since = ? WHERE wallet = ? AND (running_since IS NULL OR running_since < ?)').run(now, wallet, now - STUCK_MS)
  return r.changes === 1
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

/**
 * Keeps fills by Pacifica's history id. From the live stream they're added if new; from a history read
 * (`replace`) they're written over, so the history read stays the record. Returns how many were new.
 */
export function keepFills(wallet: string, rows: PacFillRow[], o: { replace?: boolean } = {}): number {
  ensure()
  const has = db().prepare('SELECT 1 FROM pac_fills WHERE id = ?')
  const put = db().prepare(
    `INSERT OR ${o.replace ? 'REPLACE' : 'IGNORE'} INTO pac_fills (id, wallet, order_id, symbol, side, amount, price, entry, fee, pnl, cause, at) VALUES (@id, @wallet, @orderId, @symbol, @side, @amount, @price, @entry, @fee, @pnl, @cause, @at)`,
  )
  let added = 0
  db().transaction(() => {
    for (const r of rows) {
      const f = fillFromPacifica(r)
      if (!f) continue
      const fresh = !has.get(f.id)
      put.run({ ...f, wallet })
      if (fresh) added++
    }
  })()
  return added
}

function keepOrders(wallet: string, rows: PacOrderRow[]) {
  // An order's status changes (open, then filled or cancelled), so the newest answer replaces the old.
  const put = db().prepare(
    `INSERT INTO pac_orders (order_id, wallet, symbol, side, type, status, price, stop, amount, filled, reduce_only, parent, at, updated_at)
     VALUES (@order_id, @wallet, @symbol, @side, @type, @status, @price, @stop, @amount, @filled, @reduce_only, @parent, @at, @updated_at)
     ON CONFLICT(order_id) DO UPDATE SET status = excluded.status, filled = excluded.filled, price = excluded.price, stop = excluded.stop, updated_at = excluded.updated_at`,
  )
  const num = (v: string | null | undefined) => (v == null || v === '' ? null : Number(v))
  db().transaction(() => {
    for (const r of rows) {
      put.run({
        order_id: Number(r.order_id),
        wallet,
        symbol: r.symbol,
        side: r.side,
        type: r.order_type,
        status: r.order_status,
        price: num(r.average_filled_price) ?? num(r.initial_price),
        stop: num(r.stop_price),
        amount: Number(r.amount),
        filled: Number(r.filled_amount),
        reduce_only: r.reduce_only ? 1 : 0,
        parent: r.stop_parent_order_id == null ? null : Number(r.stop_parent_order_id),
        at: Number(r.created_at),
        updated_at: Number(r.updated_at ?? r.created_at),
      })
    }
  })()
}

export type SyncResult = { added: number; fills: number; complete: boolean; skipped?: 'running' }

/**
 * Reads what's new in the wallet's Pacifica history. The first time, it goes back up to 2,000 fills; later,
 * it reads newest first and stops at the first page that holds a fill it already has. Errors are kept on
 * the wallet's row and thrown, so a caller can say "Pacifica didn't answer" and try again later.
 */
export async function syncHistory(wallet: string): Promise<SyncResult> {
  ensure()
  if (!claim(wallet)) {
    const s = syncState(wallet)
    return { added: 0, fills: s.fills, complete: s.complete, skipped: 'running' }
  }
  const before = db().prepare('SELECT newest_fill, complete FROM pac_sync WHERE wallet = ?').get(wallet) as { newest_fill: number | null; complete: number }
  const first = before.newest_fill == null
  let added = 0
  let complete = before.complete === 1
  let newestFill = before.newest_fill
  try {
    // Fills, newest first.
    let cursor: string | null = null
    for (let i = 0; i < (first ? FIRST_PAGES : NEXT_PAGES); i++) {
      if (i > 0) await wait(GAP_MS)
      const p = await pacFillsPage(wallet, cursor)
      keepFills(wallet, p.rows, { replace: true })
      // New to this read, even when the live stream kept it a moment ago: its orders still need reading.
      added += first ? p.rows.length : p.rows.filter(r => Number(r.history_id) > (before.newest_fill ?? 0)).length
      for (const r of p.rows) newestFill = Math.max(newestFill ?? 0, Number(r.history_id))
      const reachedKnown = !first && p.rows.some(r => before.newest_fill != null && Number(r.history_id) <= before.newest_fill)
      if (!p.more) {
        if (first) complete = true
        break
      }
      if (reachedKnown) break
      cursor = p.next
    }

    // Nothing new since the last sync: one read was enough. The same for an account with no fills at all:
    // its orders, equity and leverage only matter around trades, and reading them every round for an empty
    // account took most of Pacifica's window (three of them did, 17 Dec). Its first fill brings the full read.
    if (added === 0) {
      db().prepare('UPDATE pac_sync SET running_since = NULL, synced_at = ?, error = NULL WHERE wallet = ?').run(Date.now(), wallet)
      return { added, fills: syncState(wallet).fills, complete }
    }

    // Orders: the stops and take profits around each trade, and how each one ended. The newest two pages
    // are read on every sync that found a new fill, so a stop that triggered shows its new status.
    let oc: string | null = null
    for (let i = 0; i < (first ? FIRST_PAGES : 2); i++) {
      await wait(GAP_MS)
      const p = await pacOrdersPage(wallet, oc)
      keepOrders(wallet, p.rows)
      if (!p.more) break
      oc = p.next
    }

    // The account's size over time (so each trade's risk is measured against what was there when it
    // opened), and its leverage per market (Pacifica's fills don't carry it).
    // The whole curve once; after that the last week is enough for a new trade.
    for (const range of first ? (['7d', '30d', 'all'] as const) : (['7d'] as const)) {
      await wait(GAP_MS)
      keepEquity(wallet, await pacEquityRange(wallet, range).catch(() => []))
    }
    await wait(GAP_MS)
    const lev = await pacLeverages(wallet).catch(() => null)
    if (lev) db().prepare('UPDATE pac_sync SET leverages = ? WHERE wallet = ?').run(JSON.stringify(Object.fromEntries([...lev].map(([k, v]) => [k, v.leverage]))), wallet)

    const fills = (db().prepare('SELECT COUNT(*) AS n FROM pac_fills WHERE wallet = ?').get(wallet) as { n: number }).n
    db()
      .prepare('UPDATE pac_sync SET newest_fill = ?, fills = ?, complete = ?, running_since = NULL, synced_at = ?, error = NULL WHERE wallet = ?')
      .run(newestFill, fills, complete ? 1 : 0, Date.now(), wallet)
    return { added, fills, complete }
  } catch (e) {
    db().prepare('UPDATE pac_sync SET running_since = NULL, error = ? WHERE wallet = ?').run(String(e instanceof Error ? e.message : e).slice(0, 200), wallet)
    throw e
  }
}

/** Every fill kept for the wallet, oldest first. */
export function fillsOf(wallet: string): Fill[] {
  ensure()
  const rows = db().prepare('SELECT id, order_id, symbol, side, amount, price, entry, fee, pnl, cause, at FROM pac_fills WHERE wallet = ? ORDER BY at, id').all(wallet) as {
    id: number
    order_id: number | null
    symbol: string
    side: Fill['side']
    amount: number
    price: number
    entry: number
    fee: number
    pnl: number
    cause: string
    at: number
  }[]
  return rows.map(r => ({ id: r.id, orderId: r.order_id, symbol: r.symbol, side: r.side, amount: r.amount, price: r.price, entry: r.entry, fee: r.fee, pnl: r.pnl, cause: r.cause, at: r.at }))
}

export type KeptOrder = { orderId: number; symbol: string; side: string; type: string; status: string; price: number | null; stop: number | null; amount: number; filled: number; reduceOnly: boolean; parent: number | null; at: number; updatedAt: number }

/** An order as Pacifica lists it, shaped like a kept one, for a read that keeps nothing (./readaddress.ts). */
export function orderFromPacifica(r: PacOrderRow): KeptOrder {
  const num = (v: string | null | undefined) => (v == null || v === '' ? null : Number(v))
  return {
    orderId: Number(r.order_id),
    symbol: r.symbol,
    side: r.side,
    type: r.order_type,
    status: r.order_status,
    price: num(r.average_filled_price) ?? num(r.initial_price),
    stop: num(r.stop_price),
    amount: Number(r.amount),
    filled: Number(r.filled_amount),
    reduceOnly: Boolean(r.reduce_only),
    parent: r.stop_parent_order_id == null ? null : Number(r.stop_parent_order_id),
    at: Number(r.created_at),
    updatedAt: Number(r.updated_at ?? r.created_at),
  }
}

/** The account's equity at a moment, from points held in memory: the last at or before it, else the first after it. */
export function equityFrom(points: { equity: number; at: number }[]): (at: number) => number | null {
  const ps = points.filter(p => Number.isFinite(p.equity) && p.equity > 0).sort((a, b) => a.at - b.at)
  return at => {
    let before: number | null = null
    for (const p of ps) {
      if (p.at > at) return before ?? p.equity
      before = p.equity
    }
    return before
  }
}

/** Every order kept for the wallet, oldest first. */
export function ordersOf(wallet: string): KeptOrder[] {
  ensure()
  const rows = db().prepare('SELECT * FROM pac_orders WHERE wallet = ? ORDER BY at, order_id').all(wallet) as {
    order_id: number
    symbol: string
    side: string
    type: string
    status: string
    price: number | null
    stop: number | null
    amount: number
    filled: number
    reduce_only: number
    parent: number | null
    at: number
    updated_at: number
  }[]
  return rows.map(r => ({ orderId: r.order_id, symbol: r.symbol, side: r.side, type: r.type, status: r.status, price: r.price, stop: r.stop, amount: r.amount, filled: r.filled, reduceOnly: r.reduce_only === 1, parent: r.parent, at: r.at, updatedAt: r.updated_at }))
}

/** Accounts the engine reads now instead of at its next round: a trade of your agent's has just closed there, and its notice opens it. */
export const soon = new Set<string>()

function keepEquity(wallet: string, points: { equity: number; at: number }[]) {
  const put = db().prepare('INSERT OR REPLACE INTO pac_equity (wallet, at, equity) VALUES (?, ?, ?)')
  db().transaction(() => {
    for (const p of points) if (Number.isFinite(p.equity) && p.equity > 0) put.run(wallet, p.at, p.equity)
  })()
}

/** The account's equity at a moment: the last point at or before it, else the first after it. */
export function equityAt(wallet: string, at: number): number | null {
  ensure()
  const before = db().prepare('SELECT equity FROM pac_equity WHERE wallet = ? AND at <= ? ORDER BY at DESC LIMIT 1').get(wallet, at) as { equity: number } | undefined
  if (before) return before.equity
  const after = db().prepare('SELECT equity FROM pac_equity WHERE wallet = ? AND at > ? ORDER BY at LIMIT 1').get(wallet, at) as { equity: number } | undefined
  return after?.equity ?? null
}

/** The leverage set for each market on the account, as Pacifica last said. */
export function leveragesOf(wallet: string): Record<string, number> {
  ensure()
  const r = db().prepare('SELECT leverages FROM pac_sync WHERE wallet = ?').get(wallet) as { leverages: string | null } | undefined
  try {
    return r?.leverages ? (JSON.parse(r.leverages) as Record<string, number>) : {}
  } catch {
    return {}
  }
}

/** A trade's chart read at entry, computed once: undefined means not yet, null means it couldn't be. */
export function readOf(key: string): string | null | undefined {
  ensure()
  const r = db().prepare('SELECT read FROM pac_reads WHERE key = ?').get(key) as { read: string | null } | undefined
  return r ? r.read : undefined
}

/** What a trade saw while it was open: its best and worst price, and its path (lib/agent/path.ts). */
export type Ran = { hi: number; lo: number; path: number[] | null }

/** Null when its candles couldn't say, undefined when nobody asked yet. */
export function ranOf(key: string): Ran | null | undefined {
  ensure()
  const r = db().prepare('SELECT hi, lo, path FROM pac_ran WHERE key = ?').get(key) as { hi: number | null; lo: number | null; path: string | null } | undefined
  return r ? (r.hi != null && r.lo != null ? { hi: r.hi, lo: r.lo, path: r.path ? (JSON.parse(r.path) as number[]) : null } : null) : undefined
}

export function keepRan(wallet: string, key: string, ran: Ran | null) {
  ensure()
  db().prepare('INSERT OR REPLACE INTO pac_ran (key, wallet, hi, lo, path, at) VALUES (?, ?, ?, ?, ?, ?)').run(key, wallet, ran?.hi ?? null, ran?.lo ?? null, ran?.path ? JSON.stringify(ran.path) : null, Date.now())
}

export function keepRead(wallet: string, key: string, read: string | null) {
  ensure()
  db().prepare('INSERT OR REPLACE INTO pac_reads (key, wallet, read, at) VALUES (?, ?, ?, ?)').run(key, wallet, read, Date.now())
}

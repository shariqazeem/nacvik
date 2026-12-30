import { db, keeps } from '@/lib/db'

/**
 * Where real money is remembered (the money itself is on Pacifica): one row per account with its trading
 * key (encrypted, lib/live/keys.ts) and agent mode, every order with who placed it, your agent's proposals,
 * your deposits and withdrawals, when keys were approved and taken back, and each stop or take profit you moved (with
 * what the trade could lose more there, `extra`, which counts until the exchange shows it). Every change here is
 * additive, so older rows read as they did: an old order reads as your agent's.
 */

export type AccountRow = {
  wallet: string
  agent_wallet: string
  /** The trading key, encrypted; '' once you take it back. */
  agent_sealed: string
  bound_at: number | null
  /** 'off' | 'ask' | 'auto' (older rows: 'on' and 'paused'; see modeOf). */
  status: string
  limits: string
  day: number | null
  day_start_equity: number | null
  /** When the day's starting equity was read (ms), so deposits Pacifica credited before it are never counted again. */
  day_start_ms: number | null
  /** The day your agent's daily stop was hit (−$10, or yours when tighter): it opens nothing more that day. */
  stopped_day: number | null
  /** Your limits, as kept (lib/live/limits.ts MyLimitsKept); null until you change them. */
  mine: string | null
  /** The day your own daily stop was hit: the account opens nothing more that day, yours or your agent's. */
  mine_stopped_day: number | null
  taken_back_at: number | null
  /** When the account was first seen past a day stop: a second look, a little later, has to agree before the day stops (./real.ts, todayOf). */
  crossed_at?: number | null
  /** When you first said you're 18 or older and don't live where Pacifica isn't available (the bind needs it). */
  declared_at: number | null
  /** Nacvik's fee as your wallet approved it (`code:rate`, lib/live/builder.ts); null before, or once Pacifica refused it. */
  builder_ok?: string | null
  builder_at?: number | null
  /** When you unlocked your agent while it was ready; null while it's off. */
  unlocked_at?: number | null
  created_at: number
  updated_at: number
}

export type OrderRow = {
  id: number
  wallet: string
  who: 'you' | 'agent'
  symbol: string
  side: 'long' | 'short'
  amount: string
  notional: number
  leverage: number
  stop: string | null
  target: string | null
  why: string | null
  order_id: number | null
  error: string | null
  reduce_only: number
  /** 'unknown': the exchange didn't answer, so it may have gone through (lib/live/closes.ts reconciles it). */
  state: 'sending' | 'sent' | 'failed' | 'unknown' | null
  fill: number | null
  proposal_id: number | null
  by: 'claude' | 'rules' | null
  /** How your agent's trade ended on Pacifica, once its position is gone (lib/live/closes.ts). */
  closed_at: number | null
  exit: number | null
  /** Fees included, from Pacifica's trade history. */
  pnl: number | null
  /** 'rule': the way out you gave it came true. On your agent's own close (reduce_only), why it sent it. */
  close_reason: 'stop' | 'target' | 'rule' | 'liquidated' | 'settled' | 'you' | 'closed' | 'unfilled' | null
  /** "Would you have taken it?" on your agent's trade: 1 yes, 0 no, null not asked. */
  would: number | null
  would_at: number | null
  /** When its open trade was first seen with no stop on the exchange. */
  nostop_seen?: number | null
  /** When its position was last seen open on the exchange. */
  open_seen?: number | null
  /** When its position opened (ms), as the exchange gave it the first time it was seen: from then on only that one is its own. */
  pos_ms?: number | null
  /** The id the order was sent with, which the exchange puts on every fill of it. */
  client_id?: string | null
  /** On your agent's own close: how much of the position was open as it went out (./own.ts, leftToClose). */
  held?: string | null
  /** And how much of what it was sent to close was still open right after, when a read answered; 0 once the position was seen smaller by all of it. */
  rest?: number | null
  /** The live test this trade belongs to (lib/live/livetest.ts); null for every other order. */
  test_id?: number | null
  /** The way out its strategy gave it as it went in (JSON OwnLeave, lib/agent/own.ts): it leaves by that one, whatever its rules are by then. */
  leave_by?: string | null
  /** What of it came true, and when that was seen (JSON { at, words }): from then on it's to be closed, however many looks that takes. */
  leave_now?: string | null
  at: number
}

/**
 * Open trades of its own on which something changed that the exchange's history doesn't explain yet: some of it may have
 * closed, at a loss, so it makes no other trade on its own before that's read (./real.ts, closingNow). Known where they're
 * followed (./closes.ts), and found again on the first look after a restart.
 */
export const unread = new Set<number>()

export type ProposalRow = {
  id: number
  wallet: string
  symbol: string
  market_id: string
  side: 'long' | 'short'
  margin_usd: number
  leverage: number
  stop: number
  target: number | null
  worst_usd: number
  why: string
  read: string | null
  status: 'pending' | 'placing' | 'placed' | 'skipped' | 'expired'
  by: 'claude' | 'rules' | null
  best_usd: number | null
  /** JSON { marginUsd, leverage }: the size before your last correction. */
  was: string | null
  /** JSON Meter[]: every limit it had to fit, when it was proposed or last corrected. */
  meters: string | null
  /** The rule of yours the call keeps, in words (lib/course/rules.ts callRule). */
  rule: string | null
  /** The way out its trade would go in with (OrderRow.leave_by). */
  leave_by?: string | null
  order_row: number | null
  at: number
  expires_at: number
  answered_at: number | null
}

export type ActivityRow = {
  id: number
  wallet: string
  kind: 'deposit' | 'withdraw'
  amount: number
  tx: string | null
  sig: string | null
  ref: string | null
  /** The Pacifica balance-history entry (its time in ms) this one matched, so no entry counts twice. */
  matched: string | null
  status: 'pending' | 'done' | 'failed'
  error: string | null
  at: number
  updated_at: number
}

/** Bump when the schema below changes: a running process (a dev server's hot reload) then runs it again once. */
const SCHEMA = 15
const g = globalThis as unknown as { __liveSchema?: number | boolean }

function addColumn(table: string, column: string, spec: string) {
  const have = (db().prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some(c => c.name === column)
  if (have) return
  try {
    db().exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${spec}`)
  } catch (e) {
    // The engine and the web app share the file; the other one may have just added it.
    if (!/duplicate column/i.test(String(e))) throw e
  }
}

export function ensure() {
  if (g.__liveSchema === SCHEMA) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS live_accounts (
      wallet TEXT PRIMARY KEY,
      agent_wallet TEXT NOT NULL,
      agent_sealed TEXT NOT NULL,
      bound_at INTEGER,
      status TEXT NOT NULL DEFAULT 'off',
      limits TEXT NOT NULL,
      day INTEGER,
      day_start_equity REAL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS live_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      amount TEXT NOT NULL,
      notional REAL NOT NULL,
      leverage INTEGER NOT NULL,
      stop TEXT,
      target TEXT,
      why TEXT,
      order_id INTEGER,
      error TEXT,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS live_orders_by_wallet ON live_orders (wallet, at);
    CREATE TABLE IF NOT EXISTS live_proposals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      symbol TEXT NOT NULL,
      market_id TEXT NOT NULL,
      side TEXT NOT NULL,
      margin_usd REAL NOT NULL,
      leverage INTEGER NOT NULL,
      stop REAL NOT NULL,
      target REAL,
      worst_usd REAL NOT NULL,
      why TEXT NOT NULL,
      read TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      order_row INTEGER,
      at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      answered_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS live_proposals_by_wallet ON live_proposals (wallet, status, at);
    CREATE TABLE IF NOT EXISTS live_activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      kind TEXT NOT NULL,
      amount REAL NOT NULL,
      tx TEXT,
      sig TEXT,
      ref TEXT,
      matched TEXT,
      status TEXT NOT NULL,
      error TEXT,
      at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS live_activity_tx ON live_activity (tx) WHERE tx IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS live_activity_sig ON live_activity (sig) WHERE sig IS NOT NULL;
    CREATE INDEX IF NOT EXISTS live_activity_by_wallet ON live_activity (wallet, at);
    CREATE TABLE IF NOT EXISTS live_key_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      agent_wallet TEXT NOT NULL,
      action TEXT NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS live_tests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      started_at INTEGER NOT NULL,
      until INTEGER NOT NULL,
      ended_at INTEGER,
      why TEXT,
      note TEXT,
      note_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS live_tests_running ON live_tests (wallet) WHERE ended_at IS NULL;
    CREATE TABLE IF NOT EXISTS live_moves (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      symbol TEXT NOT NULL,
      part TEXT NOT NULL,
      was TEXT,
      price TEXT NOT NULL,
      extra REAL NOT NULL DEFAULT 0,
      state TEXT NOT NULL,
      error TEXT,
      at INTEGER NOT NULL,
      done_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS live_moves_by_wallet ON live_moves (wallet, at);
  `)
  addColumn('live_orders', 'who', "TEXT NOT NULL DEFAULT 'agent'")
  addColumn('live_orders', 'reduce_only', 'INTEGER NOT NULL DEFAULT 0')
  addColumn('live_orders', 'state', 'TEXT')
  addColumn('live_orders', 'fill', 'REAL')
  addColumn('live_orders', 'log', 'TEXT')
  addColumn('live_orders', 'proposal_id', 'INTEGER')
  addColumn('live_accounts', 'stopped_day', 'INTEGER')
  addColumn('live_accounts', 'taken_back_at', 'INTEGER')
  // Your declaration (18 or older, not living where Pacifica isn't available): the first time it arrived.
  addColumn('live_accounts', 'declared_at', 'INTEGER')
  // Nacvik's fee: the builder code and rate your wallet approved, and when.
  addColumn('live_accounts', 'builder_ok', 'TEXT')
  addColumn('live_accounts', 'builder_at', 'INTEGER')
  // When you unlocked your agent, as it said it was ready (lib/agent/readiness.ts); cleared when you take it back.
  // A mode stored without an unlock (an older row) acts as off until you unlock it.
  addColumn('live_accounts', 'unlocked_at', 'INTEGER')
  addColumn('live_activity', 'matched', 'TEXT')
  // Who made the call on your agent's orders and proposals (Claude or the strategy's rules), what the target
  // makes, the size before your last correction, and the limits the proposal had to fit.
  addColumn('live_orders', 'by', 'TEXT')
  addColumn('live_proposals', 'by', 'TEXT')
  addColumn('live_proposals', 'best_usd', 'REAL')
  addColumn('live_proposals', 'was', 'TEXT')
  addColumn('live_proposals', 'meters', 'TEXT')
  // The rule of yours the call keeps, in words: "Your rule, from trade 3: go in at a level price has respected."
  addColumn('live_proposals', 'rule', 'TEXT')
  // How your agent's trade ended, read from Pacifica's trade history once its position is gone.
  addColumn('live_orders', 'closed_at', 'INTEGER')
  addColumn('live_orders', 'exit', 'REAL')
  addColumn('live_orders', 'pnl', 'REAL')
  addColumn('live_orders', 'close_reason', 'TEXT')
  // Your yes or no on your agent's trade ("Would you have taken it?").
  addColumn('live_orders', 'would', 'INTEGER')
  addColumn('live_orders', 'would_at', 'INTEGER')
  // When its open trade was first seen with no stop on the exchange (lib/live/closes.ts); cleared when the stop shows.
  addColumn('live_orders', 'nostop_seen', 'INTEGER')
  // When its position was last seen open there: it's followed for as long as that keeps moving.
  addColumn('live_orders', 'open_seen', 'INTEGER')
  addColumn('live_orders', 'pos_ms', 'INTEGER')
  addColumn('live_orders', 'client_id', 'TEXT')
  addColumn('live_orders', 'held', 'TEXT')
  addColumn('live_orders', 'rest', 'REAL')
  // The live test it was placed in (lib/live/livetest.ts).
  addColumn('live_orders', 'test_id', 'INTEGER')
  // The way out you gave your agent, as its trade went in with it, and what of it came true (lib/live/closes.ts).
  addColumn('live_orders', 'leave_by', 'TEXT')
  addColumn('live_orders', 'leave_now', 'TEXT')
  addColumn('live_proposals', 'leave_by', 'TEXT')
  // The other line of the trade, as it went out again with this one, or null when it had none.
  addColumn('live_moves', 'beside', 'TEXT')
  // What a running test is waiting on, as of its last look (JSON TestNote), and when it looked.
  addColumn('live_tests', 'note', 'TEXT')
  addColumn('live_tests', 'note_at', 'INTEGER')
  // Your limits (JSON MyLimitsKept; null is the defaults), and the day your own daily stop was hit.
  addColumn('live_accounts', 'mine', 'TEXT')
  addColumn('live_accounts', 'mine_stopped_day', 'INTEGER')
  addColumn('live_accounts', 'day_start_ms', 'INTEGER')
  addColumn('live_accounts', 'crossed_at', 'INTEGER')
  // The agent's three modes replace on/paused. Both old ones read as off: trading on its own waits for your
  // agent to say it's ready and for you to unlock it (lib/agent/readiness.ts), never carried over.
  db().exec("UPDATE live_accounts SET status = 'off' WHERE status IN ('on', 'paused');")
  if (keeps()) g.__liveSchema = SCHEMA
}

/**
 * Where a line of a trade was last put from here, at this time (seconds) or since, as it was written: moved itself, or
 * sent again beside the other one, as every move does (./real.ts, moveLine). `at`: when it was seen standing there.
 */
export const lastMove = (wallet: string, symbol: string, part: 'stop' | 'target', since: number) =>
  db()
    .prepare("SELECT CASE part WHEN ? THEN price ELSE beside END AS price, done_at AS at FROM live_moves WHERE wallet = ? AND symbol = ? AND (part = ? OR beside IS NOT NULL) AND state = 'sent' AND at >= ? ORDER BY id DESC LIMIT 1")
    .get(part, wallet, symbol, part, since) as { price: string; at: number } | undefined

export function accountRow(wallet: string): AccountRow | undefined {
  ensure()
  return db().prepare('SELECT * FROM live_accounts WHERE wallet = ?').get(wallet) as AccountRow | undefined
}

/** A trading key exists and Pacifica was told about it. */
export const isBound = (r: AccountRow | undefined | null): r is AccountRow => Boolean(r && r.bound_at && r.agent_sealed)

import { db } from '@/lib/db'

/**
 * Where real money is remembered (the money itself is on Pacifica): one row per account with its trading
 * key (encrypted, lib/live/keys.ts) and agent mode, every order with who placed it, your agent's proposals,
 * your deposits and withdrawals, and when keys were approved and taken back. Every change here is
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
  close_reason: 'stop' | 'target' | 'liquidated' | 'settled' | 'you' | 'closed' | 'unfilled' | null
  /** "Would you have taken it?" on your agent's trade: 1 yes, 0 no, null not asked. */
  would: number | null
  would_at: number | null
  /** When its open trade was first seen with no stop on the exchange. */
  nostop_seen?: number | null
  at: number
}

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
const SCHEMA = 9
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
  // Your limits (JSON MyLimitsKept; null is the defaults), and the day your own daily stop was hit.
  addColumn('live_accounts', 'mine', 'TEXT')
  addColumn('live_accounts', 'mine_stopped_day', 'INTEGER')
  addColumn('live_accounts', 'day_start_ms', 'INTEGER')
  // The agent's three modes replace on/paused. Both old ones read as off: trading on its own waits for your
  // agent to say it's ready and for you to unlock it (lib/agent/readiness.ts), never carried over.
  db().exec("UPDATE live_accounts SET status = 'off' WHERE status IN ('on', 'paused');")
  g.__liveSchema = SCHEMA
}

export function accountRow(wallet: string): AccountRow | undefined {
  ensure()
  return db().prepare('SELECT * FROM live_accounts WHERE wallet = ?').get(wallet) as AccountRow | undefined
}

/** A trading key exists and Pacifica was told about it. */
export const isBound = (r: AccountRow | undefined | null): r is AccountRow => Boolean(r && r.bound_at && r.agent_sealed)

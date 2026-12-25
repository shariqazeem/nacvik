import Database from 'better-sqlite3'
import fs from 'node:fs'
import path from 'node:path'

/**
 * One SQLite file shared by the web app and the engine (WAL, so both can read while one writes).
 * Practice money lives here: what you and your agent hold, every trade, and what the agent learned.
 */

const FILE = process.env.DB_FILE ?? path.join(process.cwd(), 'var', 'parallaxpay.db')

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  wallet TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS nonces (
  nonce TEXT PRIMARY KEY,
  wallet TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  wallet TEXT NOT NULL,
  who TEXT NOT NULL CHECK (who IN ('you', 'agent')),
  balance REAL NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS positions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wallet TEXT NOT NULL,
  who TEXT NOT NULL CHECK (who IN ('you', 'agent')),
  market_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  kind TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('long', 'short')),
  leverage REAL NOT NULL,
  max_leverage REAL NOT NULL,
  margin REAL NOT NULL,
  size REAL NOT NULL,
  qty REAL NOT NULL,
  entry REAL NOT NULL,
  liq REAL NOT NULL,
  stop REAL,
  target REAL,
  fee_open REAL NOT NULL,
  funding REAL NOT NULL DEFAULT 0,
  funded_at INTEGER NOT NULL,
  liquidity REAL,
  status TEXT NOT NULL CHECK (status IN ('open', 'closed')),
  opened_at INTEGER NOT NULL,
  closed_at INTEGER,
  exit REAL,
  fee_close REAL,
  pnl REAL,
  reason TEXT,
  hi REAL NOT NULL,
  lo REAL NOT NULL,
  context TEXT,
  note TEXT
);
CREATE INDEX IF NOT EXISTS positions_by_owner ON positions (wallet, who, status);
CREATE INDEX IF NOT EXISTS positions_open ON positions (status);
CREATE TABLE IF NOT EXISTS agents (
  wallet TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  learned TEXT,
  trained_on INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wallet TEXT NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  text TEXT NOT NULL,
  data TEXT
);
CREATE INDEX IF NOT EXISTS events_by_wallet ON events (wallet, at);
-- Phoenix lab (docs/phoenix-test.md): one agent key per wallet. 'sealed' is the secret, encrypted with
-- LIVE_KEY_SECRET (lib/live/keys.ts); it never leaves the server.
CREATE TABLE IF NOT EXISTS phoenix_agents (
  wallet TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  sealed TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
`

const g = globalThis as unknown as { __ppdb?: Database.Database }

export function db(): Database.Database {
  if (g.__ppdb) return g.__ppdb
  fs.mkdirSync(path.dirname(FILE), { recursive: true })
  const d = new Database(FILE)
  d.pragma('journal_mode = WAL')
  d.pragma('busy_timeout = 5000')
  d.exec(SCHEMA)
  g.__ppdb = d
  return d
}

export const now = () => Math.floor(Date.now() / 1000)

/**
 * Whether what was just made here stays. A module makes its tables the first time it needs them, which can be inside a
 * write that fails: they go with it then, so they only count as made (its `ready`) outside of one.
 */
export const keeps = () => !db().inTransaction

/** Records something that happened to this wallet; returns the event's id. */
export function event(wallet: string, kind: string, text: string, data?: unknown): number {
  return Number(db().prepare('INSERT INTO events (wallet, at, kind, text, data) VALUES (?, ?, ?, ?, ?)').run(wallet, now(), kind, text, data == null ? null : JSON.stringify(data)).lastInsertRowid)
}

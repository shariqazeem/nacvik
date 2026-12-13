import { db, now } from '@/lib/db'
import type { Side } from '@/lib/practice/math'
import type { Because } from '@/lib/practice/draft'
import type { Learned, Strategy } from './learn'
import { theirSource } from './learn'

/**
 * An agent passed on: a parent's or a teacher's skill, received by someone they chose. What passes is the
 * strategy as it traded (their own rules laid over it), a dated record and their closed trades as lessons.
 * What never passes: money, the wallet, the account, and readiness. The new owner's agent practises the inherited
 * strategy with practice money and says it's ready on their own account before they can unlock it
 * (lib/agent/readiness.ts), inside their own limits. The skill passes on; readiness is shown again.
 */

/** One of the teacher's closed real trades, kept as a lesson. Times in Unix seconds, as positions keep them. */
export type PassTrade = {
  symbol: string
  side: Side
  entry: number
  exit: number
  stop: number | null
  target: number | null
  opened_at: number
  closed_at: number
  pnl: number
  /** What closed it: stop, target, manual, liquidated. */
  reason: string | null
  /** Taken with the snapshot from 13 Dec on; older snapshots don't have them. */
  leverage?: number
  margin?: number
  size?: number
  /** Why they went in, as they said it: with the trend, at a level, on a hunch… */
  because?: Because | null
  atLevel?: boolean | null
  withTrend?: boolean | null
  chased?: boolean | null
}

export type Snapshot = {
  id: number
  /** The name it passes under: the teacher's public name for their agent. */
  name: string
  /** When it was taken, Unix seconds. Nothing after it passes. */
  at: number
  strategy: Strategy
  record: { trades: number; wins: number; pnl: number; since: number | null }
  best: { title: string; detail: string; impact: number }[]
  mistakes: { title: string; detail: string; impact: number }[]
  /** Newest first, at most 60. */
  trades: PassTrade[]
}

export type Keep = 'theirs' | 'mine'

/** What the new owner sees about where their agent's skill came from. */
export type Inherited = { name: string; at: number; trades: number; wins: number; pnl: number; keep: Keep; since: number }

let ready = false
export function ensureInherit() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS agent_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      name TEXT NOT NULL,
      at INTEGER NOT NULL,
      body TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_passes (
      code TEXT PRIMARY KEY,
      snapshot INTEGER NOT NULL,
      wallet TEXT NOT NULL,
      made_at INTEGER NOT NULL,
      used_by TEXT,
      used_at INTEGER,
      revoked_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS agent_passes_by_owner ON agent_passes (wallet);
    CREATE TABLE IF NOT EXISTS agent_inherits (
      wallet TEXT PRIMARY KEY,
      snapshot INTEGER NOT NULL,
      code TEXT,
      at INTEGER NOT NULL,
      keep TEXT NOT NULL DEFAULT 'theirs'
    );
  `)
  // Whether the person who took a link also sees its maker's later trades: off unless the maker turns it on.
  const cols = new Set((db().prepare('PRAGMA table_info(agent_passes)').all() as { name: string }[]).map(c => c.name))
  if (!cols.has('follow'))
    try {
      db().exec('ALTER TABLE agent_passes ADD COLUMN follow INTEGER NOT NULL DEFAULT 0')
    } catch (e) {
      if (!(e instanceof Error && /duplicate column/i.test(e.message))) throw e
    }
  ready = true
}

export function snapshotById(id: number): Snapshot | null {
  ensureInherit()
  const r = db().prepare('SELECT id, name, at, body FROM agent_snapshots WHERE id = ?').get(id) as { id: number; name: string; at: number; body: string } | undefined
  if (!r) return null
  try {
    return { ...(JSON.parse(r.body) as Omit<Snapshot, 'id' | 'name' | 'at'>), id: r.id, name: r.name, at: r.at }
  } catch {
    return null
  }
}

type InheritRow = { wallet: string; snapshot: number; code: string | null; at: number; keep: Keep }

function rowOf(wallet: string): InheritRow | null {
  ensureInherit()
  return (db().prepare('SELECT * FROM agent_inherits WHERE wallet = ?').get(wallet) as InheritRow | undefined) ?? null
}

/** Where your agent's skill came from, if it was passed on to you; null if it is all yours. */
export function inheritedOf(wallet: string): Inherited | null {
  const r = rowOf(wallet)
  const s = r ? snapshotById(r.snapshot) : null
  if (!r || !s) return null
  return { name: s.name, at: s.at, trades: s.record.trades, wins: s.record.wins, pnl: s.record.pnl, keep: r.keep, since: r.at }
}

/** The inherited snapshot itself, for its lessons and its rules. */
export function inheritedSnapshot(wallet: string): Snapshot | null {
  const r = rowOf(wallet)
  return r ? snapshotById(r.snapshot) : null
}

/**
 * What your agent knows, with an inherited skill laid in: while you keep theirs, it trades by the inherited
 * strategy; your own record, findings and skills stay yours either way. Pure apart from the one read.
 */
export function withInherited(learned: Learned, wallet: string): Learned {
  const r = rowOf(wallet)
  const s = r ? snapshotById(r.snapshot) : null
  if (!r || !s) return learned
  const inherited: Inherited = { name: s.name, at: s.at, trades: s.record.trades, wins: s.record.wins, pnl: s.record.pnl, keep: r.keep, since: r.at }
  if (r.keep === 'mine') return { ...learned, inherited }
  const lines = s.strategy.lines?.map(l => (l.from ? { ...l, from: theirSource(l.from, s.name) } : l))
  return { ...learned, strategy: { ...s.strategy, ...(lines ? { lines } : {}) }, needed: 0, inherited }
}

/** Trade by the inherited strategy, or by the one written from your own trades (it needs five of them). */
export function setKeep(wallet: string, keep: Keep) {
  if (!rowOf(wallet)) throw new Error('Your agent’s skill is all yours: nothing was passed on to it.')
  db().prepare('UPDATE agent_inherits SET keep = ? WHERE wallet = ?').run(keep, wallet)
}

/** Lets an inherited skill go. Its lessons go with it; your own trades and record stay. */
export function dropInherited(wallet: string): boolean {
  ensureInherit()
  return db().prepare('DELETE FROM agent_inherits WHERE wallet = ?').run(wallet).changes > 0
}

export function inheritRow(wallet: string, snapshot: number, code: string | null) {
  ensureInherit()
  db()
    .prepare("INSERT INTO agent_inherits (wallet, snapshot, code, at, keep) VALUES (?, ?, ?, ?, 'theirs') ON CONFLICT(wallet) DO UPDATE SET snapshot = excluded.snapshot, code = excluded.code, at = excluded.at, keep = 'theirs'")
    .run(wallet, snapshot, code, now())
}

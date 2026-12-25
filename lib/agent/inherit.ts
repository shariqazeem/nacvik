import { db, keeps, now } from '@/lib/db'
import type { Side } from '@/lib/practice/math'
import type { Because } from '@/lib/practice/draft'
import type { Strands } from '@/lib/client/agent'
import type { Learned, Strategy } from './learn'
import { theirSource } from './learn'
import { countFromNow } from './since'
import { givenOf, setTaughtKeep } from './taught'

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
  /** How it went (./path.ts), as it is on its maker's own ring; older links don't have it. */
  path?: number[]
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
  /** What its ring was wound from, and its odds against luck after each practice trade (from 23 Dec on). */
  ring?: Strands
  climb?: { steps: number[]; pot: number; need: number }
}

export type Keep = 'theirs' | 'mine'

/** What the new owner sees about where their agent's skill came from. */
export type Inherited = { name: string; at: number; trades: number; wins: number; pnl: number; keep: Keep; since: number; words?: boolean }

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
  ready = keeps()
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

/** `words`: the strategy was given to it in its teacher's own words, not written from their trades. */
const infoOf = (s: Snapshot, r: InheritRow): Inherited => ({ name: s.name, at: s.at, trades: s.record.trades, wins: s.record.wins, pnl: s.record.pnl, keep: r.keep, since: r.at, ...(s.strategy.by === 'you' ? { words: true } : {}) })

/** Where your agent's skill came from, if it was passed on to you; null if it is all yours. */
export function inheritedOf(wallet: string): Inherited | null {
  const r = rowOf(wallet)
  const s = r ? snapshotById(r.snapshot) : null
  if (!r || !s) return null
  return infoOf(s, r)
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
  const inherited = infoOf(s, r)
  if (r.keep === 'mine') return { ...learned, inherited }
  // One its teacher gave it in words was theirs to say, never yours: its notes read in their name.
  const words = s.strategy.by === 'you'
  // The trades behind a rule stay with whoever made them.
  const lines = s.strategy.lines?.map(({ trades: _, ...l }) => ({ ...l, ...(l.from ? { from: theirSource(l.from, s.name) } : {}), ...(words && l.why ? { why: l.why.replace(/\byou\b/gi, s.name).replace(/\byour\b/gi, 'the') } : {}) }))
  return { ...learned, strategy: { ...s.strategy, ...(lines ? { lines } : {}), ...(words ? { by: 'rules' as const } : {}) }, needed: 0, inherited }
}

/** Whose strategy it trades by now: one you gave it in words, one passed on to you, or the one from your trades. */
export function tradesBy(wallet: string): 'given' | 'theirs' | 'trades' {
  return givenOf(wallet) ? 'given' : inheritedOf(wallet)?.keep === 'theirs' ? 'theirs' : 'trades'
}

/**
 * Trade by the inherited strategy, or by the one written from your own trades (it needs five of them). Its practice
 * counts from the switch: what it practised on the other one says nothing about this one.
 */
export function setKeep(wallet: string, keep: Keep) {
  const r = rowOf(wallet)
  if (!r) throw new Error('Your agent’s strategy is all yours: nothing was passed on to it.')
  if (r.keep !== keep) {
    db().prepare('UPDATE agent_inherits SET keep = ? WHERE wallet = ?').run(keep, wallet)
    countFromNow(wallet)
  }
  // Theirs again: a strategy you gave it in words steps aside, or it would still be the one in force.
  if (keep === 'theirs') setTaughtKeep(wallet, 'trades')
}

/** Lets an inherited skill go. Its lessons go with it; your own trades and record stay. */
export function dropInherited(wallet: string): boolean {
  const r = rowOf(wallet)
  if (!r) return false
  db().prepare('DELETE FROM agent_inherits WHERE wallet = ?').run(wallet)
  // It traded by theirs until now, so its practice on your own strategy starts here.
  if (r.keep === 'theirs') countFromNow(wallet)
  return true
}

export function inheritRow(wallet: string, snapshot: number, code: string | null) {
  ensureInherit()
  db()
    .prepare("INSERT INTO agent_inherits (wallet, snapshot, code, at, keep) VALUES (?, ?, ?, ?, 'theirs') ON CONFLICT(wallet) DO UPDATE SET snapshot = excluded.snapshot, code = excluded.code, at = excluded.at, keep = 'theirs'")
    .run(wallet, snapshot, code, now())
  countFromNow(wallet)
  setTaughtKeep(wallet, 'trades')
}

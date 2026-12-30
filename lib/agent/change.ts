import { db, keeps, now } from '@/lib/db'
import type { Strategy } from './learn'
import type { Change, Found } from './adapt'
import { withEnds } from './chartstop'
import { AGENT_LIMITS } from './limits'

/**
 * A change to your rules your agent found on past prices and you took (lib/agent/adapt.ts): kept per account, laid
 * over the strategy wherever it trades (practice and real, lib/agent/coach.ts), until you go back to yours. Your
 * next trades still rewrite the strategy under it.
 */

export type Taken = { change: Change; words: string; found: Found; at: number }

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS agent_change (
      wallet TEXT PRIMARY KEY,
      found TEXT NOT NULL,
      at INTEGER NOT NULL
    );
  `)
  ready = keeps()
}

/** The change you took, if any. */
export function takenOf(wallet: string): Taken | null {
  table()
  const r = db().prepare('SELECT found, at FROM agent_change WHERE wallet = ?').get(wallet) as { found: string; at: number } | undefined
  if (!r) return null
  const found = JSON.parse(r.found) as Found
  return { change: found.change, words: found.words, found, at: r.at }
}

/** The accounts whose agent trades by an edit of theirs. */
export function editWallets(): string[] {
  table()
  return (db().prepare("SELECT wallet FROM agent_change WHERE json_extract(found, '$.by') = 'you'").all() as { wallet: string }[]).map(r => r.wallet)
}

/** Rewrites what is kept with your edit (what it had learned, and when you kept it), not when you made it. */
export function restampTaken(wallet: string, found: Found) {
  table()
  db().prepare('UPDATE agent_change SET found = ? WHERE wallet = ?').run(JSON.stringify(found), wallet)
}

export function takeChange(wallet: string, found: Found) {
  table()
  db().prepare('INSERT INTO agent_change (wallet, found, at) VALUES (?, ?, ?) ON CONFLICT(wallet) DO UPDATE SET found = excluded.found, at = excluded.at').run(wallet, JSON.stringify(found), now())
}

/** Back to your rules: true when there was a change to drop. */
export function dropChange(wallet: string): boolean {
  table()
  return db().prepare('DELETE FROM agent_change WHERE wallet = ?').run(wallet).changes > 0
}

/** The strategy with the change you took laid over it, inside the agent's limits. */
export function withTaken(s: Strategy, t: Pick<Taken, 'change'> | null): Strategy {
  if (!t) return s
  const c = t.change
  const clamp = (x: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, x))
  return { ...s, sides: c.sides.length ? c.sides : s.sides, entry: c.entry, withTrendOnly: c.withTrendOnly, ...withEnds(s, { ...c, stopPct: clamp(c.stopPct, AGENT_LIMITS.stopPct), targetPct: clamp(c.targetPct, AGENT_LIMITS.targetPct) }) }
}

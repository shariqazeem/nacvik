import { db, keeps, now } from '@/lib/db'

/**
 * The record behind every rule: one append-only row for each decision that teaches either of you. A rule
 * made from a trade, each later trade that kept or broke it, each time you waited at the ticket because of
 * it, and each of its calls you judged before you saw the result. The debrief's third line, the ticket's check, each rule's count and the trigger that has your agent
 * rewrite its strategy all read from here. Rows are only ever added, never changed.
 */

export type EvidenceKind = 'rule_made' | 'rule_kept' | 'rule_broken' | 'hint_waited' | 'call_judged'
export const EVIDENCE_KINDS: readonly EvidenceKind[] = ['rule_made', 'rule_kept', 'rule_broken', 'hint_waited', 'call_judged']

export type Evidence = { id: number; wallet: string; at: number; kind: EvidenceKind; skill: string | null; ref: string | null; dollars: number | null; context: string | null }

let ready = false
function table() {
  if (ready) return
  db().exec(`
CREATE TABLE IF NOT EXISTS evidence (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wallet TEXT NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  skill TEXT,
  ref TEXT,
  dollars REAL,
  context TEXT
);
CREATE INDEX IF NOT EXISTS evidence_by_wallet ON evidence (wallet, kind, at);
CREATE UNIQUE INDEX IF NOT EXISTS evidence_once ON evidence (wallet, kind, skill, ref) WHERE kind IN ('rule_kept', 'rule_broken');
`)
  ready = keeps()
}

/**
 * Adds one row. A trade keeps or breaks a rule once, so those two kinds are written at most once per rule
 * and trade; returns whether a row was added.
 */
export function record(wallet: string, kind: EvidenceKind, o: { skill?: string | null; ref?: string | number | null; dollars?: number | null; context?: unknown; at?: number } = {}): boolean {
  table()
  const r = db()
    .prepare('INSERT OR IGNORE INTO evidence (wallet, at, kind, skill, ref, dollars, context) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(wallet, o.at ?? now(), kind, o.skill ?? null, o.ref == null ? null : String(o.ref), o.dollars == null ? null : Math.round(o.dollars * 10_000) / 10_000, o.context == null ? null : JSON.stringify(o.context))
  return r.changes > 0
}

/** The wallet's rows of these kinds since `since` (Unix seconds), oldest first. */
export function evidenceOf(wallet: string, kinds: readonly EvidenceKind[] = EVIDENCE_KINDS, since = 0): Evidence[] {
  table()
  const q = `SELECT * FROM evidence WHERE wallet = ? AND at >= ? AND kind IN (${kinds.map(() => '?').join(',')}) ORDER BY at, id`
  return db().prepare(q).all(wallet, since, ...kinds) as Evidence[]
}

/** Times you waited at the ticket because of each rule, since each `since` (Unix seconds) by rule key. */
export function waitsOf(wallet: string, since: Record<string, number> = {}): Record<string, number> {
  const out: Record<string, number> = {}
  for (const e of evidenceOf(wallet, ['hint_waited'])) {
    if (!e.skill) continue
    if (e.at < (since[e.skill] ?? 0)) continue
    out[e.skill] = (out[e.skill] ?? 0) + 1
  }
  return out
}

/** The last time you waited at the ticket because of this rule, or null. */
export function lastWait(wallet: string, skill: string): number | null {
  table()
  const r = db().prepare("SELECT at FROM evidence WHERE wallet = ? AND kind = 'hint_waited' AND skill = ? ORDER BY at DESC LIMIT 1").get(wallet, skill) as { at: number } | undefined
  return r?.at ?? null
}

/** How many decisions since `t` should count toward your agent rewriting its strategy: rules made, waits. */
export function decisionsSince(wallet: string, t: number): number {
  return evidenceOf(wallet, ['rule_made', 'hint_waited'], t + 1).length
}

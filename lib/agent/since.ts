import { db, keeps, now } from '@/lib/db'

/**
 * Its practice speaks for the rules it was made on. When the strategy it trades by becomes another one (a passed-on
 * one taken up or let go, its own written again with another way in, its rules changed by you), the practice from
 * before no longer counts toward ready: the count starts here. lib/agent/pairs.ts (practiceFrom) reads it. Nothing but
 * the database is imported, so anything that changes a strategy can call it.
 */

/** What a change of yours did to it: it starts again, it goes on from where it stood before, or nothing. */
export type Count = 'again' | 'back' | null

let ready = false
function table() {
  if (ready) return
  db().exec('CREATE TABLE IF NOT EXISTS agent_from (wallet TEXT PRIMARY KEY, since INTEGER NOT NULL)')
  // What the count stands on (Stands): added to a table without it.
  if (!(db().prepare('PRAGMA table_info(agent_from)').all() as { name: string }[]).some(c => c.name === 'stands'))
    try {
      db().exec('ALTER TABLE agent_from ADD COLUMN stands TEXT')
    } catch (e) {
      // The web app and the engine share the file: the other one may add it first.
      if (!(e instanceof Error && /duplicate column/i.test(e.message))) throw e
    }
  ready = keeps()
}

/** Its practice counts from this moment. */
export function countFromNow(wallet: string, t = now()) {
  table()
  db().prepare('INSERT INTO agent_from (wallet, since) VALUES (?, ?) ON CONFLICT(wallet) DO UPDATE SET since = MAX(since, excluded.since), stands = NULL').run(wallet, t)
}

/** It has gone in with practice money since `t`, on your strategy (the basics never count). */
const practisedSince = (wallet: string, t: number) =>
  Boolean(db().prepare("SELECT 1 FROM positions WHERE wallet = ? AND who = 'agent' AND opened_at >= ? AND COALESCE(CASE WHEN json_valid(context) THEN json_extract(context, '$.basics') END, 0) = 0 LIMIT 1").get(wallet, t))

/**
 * What its count stands on: the rules it was made on (null: the ones it trades by), and the count from before your last
 * change (`left`: the rules you left, made of `on`), for as long as it hasn't practised by the new ones.
 */
export type CountsFor<R> = { on: R | null; back: { on: R; left: R } | null }
/** As it's kept: `start` is when that count began, so it's never taken for a later one's. */
type Stands<R> = { start: number; on: R; back?: { since: number; start: number; on: R; left: R } }

function standing<R>(wallet: string, start: number): Stands<R> | null {
  table()
  const r = db().prepare('SELECT stands FROM agent_from WHERE wallet = ?').get(wallet) as { stands: string | null } | undefined
  const s = r?.stands ? (JSON.parse(r.stands) as Stands<R>) : null
  if (!s || s.start !== start) return null
  return s.back && practisedSince(wallet, start) ? { start, on: s.on } : s
}

/** What the count that began at `start` (./pairs.ts, practiceFrom) stands on. */
export function countsFor<R>(wallet: string, start: number): CountsFor<R> {
  const s = standing<R>(wallet, start)
  return { on: s?.on ?? null, back: s?.back ? { on: s.back.on, left: s.back.left } : null }
}

/**
 * You changed its rules, from `before` to `after`, and `what` says what that does to its count (./edit.ts, countAfter):
 * it starts here ('again'); it goes on from where it stood before your last change ('back'), since it hasn't practised by
 * the ones between; or it just goes on.
 */
export function countChange<R>(wallet: string, start: number, before: R, after: R, what: (c: CountsFor<R>, from: R, to: R) => Count, t = now()): Count {
  const s = standing<R>(wallet, start)
  const did = what(countsFor<R>(wallet, start), before, after)
  const since = countedFrom(wallet)
  const keep = (from: number, stands: Stands<R>) =>
    db().prepare('INSERT INTO agent_from (wallet, since, stands) VALUES (?, ?, ?) ON CONFLICT(wallet) DO UPDATE SET since = excluded.since, stands = excluded.stands').run(wallet, from, JSON.stringify(stands))
  if (did === 'again') keep(t, { start: t, on: after, back: s?.back ?? { since, start, on: s?.on ?? before, left: before } })
  else if (did === 'back' && s?.back) keep(s.back.since, { start: s.back.start, on: s.back.on })
  else if (!s) keep(since, { start, on: before })
  return did
}

/** The last time the count was started again, Unix seconds; 0 when it never was. */
export function countedFrom(wallet: string): number {
  table()
  return (db().prepare('SELECT since FROM agent_from WHERE wallet = ?').get(wallet) as { since: number } | undefined)?.since ?? 0
}

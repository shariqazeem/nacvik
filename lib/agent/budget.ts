import { db, now } from '@/lib/db'

/**
 * Claude's daily budget, to keep the founder's credits safe: one counter for every call to Claude on this
 * server (Ask, the yes or no on a setup, writing a strategy, the day's sentence), shared by the web app and
 * the engine through the DB, CLAUDE_DAILY_CALLS a UTC day (1,500 by default). Past it nothing calls Claude
 * until 00:00 UTC: Ask answers from your record, strategies and summaries use their plain versions, and no
 * setup gets a yes, so no agent trades or proposes, practice or real. Guests are free to make, so this is
 * the cap that holds whatever the per-wallet and per-address caps miss.
 *
 * Shares, so the busiest part can never stop the part that matters most: Ask stops at 80% of the day, so
 * questions alone never stop the agents; practice (its verdicts, strategies and the day's sentence) stops
 * at 85%, so a crowd of practice agents never pauses an agent trading real money; a real-money verdict may
 * use the whole day. CLAUDE_DAILY_CALLS=0 switches Claude off with the key still in place.
 */

export type ClaudeKind = 'ask' | 'verdict' | 'strategy' | 'summary' | 'read'
export const KINDS: readonly ClaudeKind[] = ['ask', 'verdict', 'strategy', 'summary', 'read']

export const DEFAULT_DAILY_CALLS = 1500
/** Ask across everyone in one hour, so one busy hour can't spend the day. */
export const DEFAULT_ASK_HOURLY = 150
/** The share of the day Ask may use; the rest is kept for the agents' calls. */
export const ASK_SHARE = 0.8
/** The share of the day practice may use; the rest is kept for agents trading real money. */
export const PRACTICE_SHARE = 0.85
/** Reading an address someone pasted (lib/live/readaddress.ts) stops earlier than anything an agent needs. */
export const READ_SHARE = 0.7
/** Address reads across everyone in one hour. */
export const DEFAULT_READ_HOURLY = 40

/** The most calls in today's total at which `kind` may still call: Ask, reads and practice their shares, a real-money verdict the whole day. */
export function capFor(kind: ClaudeKind, limit: number, real = false): number {
  if (kind === 'ask') return Math.floor(limit * ASK_SHARE)
  if (kind === 'read') return Math.floor(limit * READ_SHARE)
  if (kind === 'verdict' && real) return limit
  return Math.floor(limit * PRACTICE_SHARE)
}

const intEnv = (name: string, fallback: number) => {
  const raw = process.env[name]
  const n = raw == null || raw.trim() === '' ? NaN : Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback
}
export const dailyCalls = () => intEnv('CLAUDE_DAILY_CALLS', DEFAULT_DAILY_CALLS)
export const askHourly = () => intEnv('CLAUDE_ASK_HOURLY', DEFAULT_ASK_HOURLY)
export const readHourly = () => intEnv('CLAUDE_READ_HOURLY', DEFAULT_READ_HOURLY)

const HOUR = 3_600
const DAY = 86_400

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS claude_calls (hour INTEGER NOT NULL, kind TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (hour, kind));
    CREATE TABLE IF NOT EXISTS claude_budget_days (day INTEGER PRIMARY KEY, spent_at INTEGER NOT NULL);
  `)
  ready = true
}

let prunedDay = -1
function prune(day: number) {
  if (prunedDay === day) return
  prunedDay = day
  db().prepare('DELETE FROM claude_calls WHERE hour < ?').run((day - 30) * 24)
  db().prepare('DELETE FROM claude_budget_days WHERE day < ?').run(day - 30)
}

const usedOn = (day: number) => (db().prepare('SELECT COALESCE(SUM(calls), 0) AS n FROM claude_calls WHERE hour >= ? AND hour < ?').get(day * 24, day * 24 + 24) as { n: number }).n

/**
 * One call to Claude, counted before it's made: 'ok', or why not: 'day' when today's budget is spent (for
 * Ask and practice, their share of it; `real` marks a verdict for real money), 'hour' when `hourCap` calls
 * of this kind already went out this hour. The check and the count are one write transaction, so the web
 * app and the engine can't both take the last call.
 */
export function spend(kind: ClaudeKind, o: { hourCap?: number; real?: boolean } = {}): 'ok' | 'day' | 'hour' {
  table()
  const d = db()
  return d
    .transaction((): 'ok' | 'day' | 'hour' => {
      const t = now()
      const day = Math.floor(t / DAY)
      const hour = Math.floor(t / HOUR)
      prune(day)
      const limit = dailyCalls()
      const used = usedOn(day)
      if (used >= capFor(kind, limit, o.real)) {
        if (used >= limit) d.prepare('INSERT OR IGNORE INTO claude_budget_days (day, spent_at) VALUES (?, ?)').run(day, t)
        return 'day'
      }
      if (o.hourCap != null) {
        const n = (d.prepare('SELECT calls FROM claude_calls WHERE hour = ? AND kind = ?').get(hour, kind) as { calls: number } | undefined)?.calls ?? 0
        if (n >= o.hourCap) return 'hour'
      }
      d.prepare('INSERT INTO claude_calls (hour, kind, calls) VALUES (?, ?, 1) ON CONFLICT(hour, kind) DO UPDATE SET calls = calls + 1').run(hour, kind)
      if (used + 1 >= limit) d.prepare('INSERT OR IGNORE INTO claude_budget_days (day, spent_at) VALUES (?, ?)').run(day, t)
      return 'ok'
    })
    .immediate()
}

export type Budget = { day: number; used: number; limit: number; left: number; byKind: Record<ClaudeKind, number>; spentAt: number | null; resetsAt: number }

/** Today's budget: calls used of the limit, by kind, and when it ran out (null while there's some left). */
export function budget(): Budget {
  table()
  const t = now()
  const day = Math.floor(t / DAY)
  const rows = db().prepare('SELECT kind, SUM(calls) AS n FROM claude_calls WHERE hour >= ? AND hour < ? GROUP BY kind').all(day * 24, day * 24 + 24) as { kind: string; n: number }[]
  const byKind = { ask: 0, verdict: 0, strategy: 0, summary: 0, read: 0 } as Record<ClaudeKind, number>
  for (const r of rows) if ((KINDS as readonly string[]).includes(r.kind)) byKind[r.kind as ClaudeKind] = r.n
  const used = rows.reduce((s, r) => s + r.n, 0)
  const limit = dailyCalls()
  const spent = db().prepare('SELECT spent_at FROM claude_budget_days WHERE day = ?').get(day) as { spent_at: number } | undefined
  return { day, used, limit, left: Math.max(0, limit - used), byKind, spentAt: used >= limit ? (spent?.spent_at ?? t) : null, resetsAt: (day + 1) * DAY }
}

/** Whether an agent can still ask Claude today, for practice (its share) or for real money (the whole day). A read: the call itself is counted by spend(). */
export function budgetLeft(account: 'practice' | 'real' = 'practice'): boolean {
  table()
  return usedOn(Math.floor(now() / DAY)) < capFor('verdict', dailyCalls(), account === 'real')
}

/** When Claude is back (the next 00:00 UTC) for practice or real money while its part of today's budget is spent; null while there's some left. */
export const claudeBackAt = (account: 'practice' | 'real' = 'practice'): number | null => {
  const b = budget()
  return b.used < capFor('verdict', b.limit, account === 'real') ? null : b.resetsAt
}

/**
 * The engine's lines about the budget, or null: once per UTC day per process, the day the agents' calls
 * reach their share and the day the whole budget runs out.
 */
let toldDay = -1
let toldPracticeDay = -1
export function budgetNotice(): string | null {
  const b = budget()
  const k = b.byKind
  const used = `${b.used} of ${b.limit} requests (Ask ${k.ask}, verdicts ${k.verdict}, strategies ${k.strategy}, summaries ${k.summary})`
  if (b.left <= 0) {
    if (toldDay === b.day) return null
    toldDay = toldPracticeDay = b.day
    return `Claude's budget for today is spent: ${used}. Until 00:00 UTC no agent practises, trades or proposes; Ask, strategies and summaries use their plain versions.`
  }
  const practice = capFor('verdict', b.limit)
  if (b.used < practice || toldPracticeDay === b.day) return null
  toldPracticeDay = b.day
  return `Agents' practice has used its share of Claude for today: ${used}. Until 00:00 UTC agents don't practise; the last ${b.limit - practice} requests are kept for agents trading real money.`
}

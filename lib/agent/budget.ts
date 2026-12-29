import { db, keeps, now } from '@/lib/db'

/**
 * Claude's daily budget, to keep the founder's credits safe: one counter for every call to Claude on this
 * server (Ask, the yes or no on a setup, writing a strategy), shared by the web app and
 * the engine through the DB, CLAUDE_DAILY_CALLS a UTC day (1,500 by default). Past it nothing calls Claude
 * until 00:00 UTC: Ask answers from your record, strategies use their plain version, and no
 * setup gets a yes, so no agent trades or proposes, practice or real. Guests are free to make, so this is
 * the cap that holds whatever the per-wallet and per-address caps miss.
 *
 * Shares, so the busiest part can never stop the part that matters most: Ask stops at 80% of the day, so
 * questions alone never stop the agents; practice (its verdicts and strategies) stops
 * at 85%, so a crowd of practice agents never pauses an agent trading real money; a live test (lib/live/livetest.ts)
 * stops at 92%, because anyone can start one; an unlocked agent's verdict may
 * use the whole day. Practice's share is itself shared out evenly between the agents practising (`practiceShare`).
 * CLAUDE_DAILY_CALLS=0 switches Claude off with the key still in place.
 */

/** `tried`: words read for someone without a wallet (./tryout.ts). */
export type ClaudeKind = 'ask' | 'verdict' | 'strategy' | 'words' | 'tried'
export const KINDS: readonly ClaudeKind[] = ['ask', 'verdict', 'strategy', 'words', 'tried']
/** Who a yes or no is for: practice money, a live test's smallest orders, or an unlocked agent's. */
export type Purse = 'practice' | 'test' | 'real'

export const DEFAULT_DAILY_CALLS = 1500
/** Ask across everyone in one hour, so one busy hour can't spend the day. */
export const DEFAULT_ASK_HOURLY = 150
/** The share of the day Ask may use; the rest is kept for the agents' calls. */
export const ASK_SHARE = 0.8
/** The share of the day practice may use; the rest is kept for agents trading real money. */
export const PRACTICE_SHARE = 0.85
/** However many agents practise, each may ask at least this many times a day. */
export const LEAST_PRACTICE = 24
/** Live tests may go on a little longer than practice; the last part of the day is an unlocked agent's. */
export const TEST_SHARE = 0.92
/** Reading a strategy someone types (lib/agent/teach.ts) stops earlier than anything an agent needs. */
export const WORDS_SHARE = 0.7
/** Strategies read from words, across everyone in one hour. */
export const DEFAULT_WORDS_HOURLY = 60
/** The same for everyone without a wallet, in one hour and in one day: a visitor costs nothing to make, so this holds whatever the caps on an address miss. */
export const DEFAULT_TRIED_HOURLY = 30
export const DEFAULT_TRIED_DAILY = 80

/** The most calls in today's total at which `kind` may still call: Ask, words and practice their shares, a live test's yes or no a little more, an unlocked agent's the whole day. */
export function capFor(kind: ClaudeKind, limit: number, purse: Purse = 'practice'): number {
  if (kind === 'ask') return Math.floor(limit * ASK_SHARE)
  if (kind === 'words' || kind === 'tried') return Math.floor(limit * WORDS_SHARE)
  if (kind === 'verdict' && purse === 'real') return limit
  return Math.floor(limit * (kind === 'verdict' && purse === 'test' ? TEST_SHARE : PRACTICE_SHARE))
}

const intEnv = (name: string, fallback: number) => {
  const raw = process.env[name]
  const n = raw == null || raw.trim() === '' ? NaN : Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback
}
export const dailyCalls = () => intEnv('CLAUDE_DAILY_CALLS', DEFAULT_DAILY_CALLS)
export const askHourly = () => intEnv('CLAUDE_ASK_HOURLY', DEFAULT_ASK_HOURLY)
export const wordsHourly = () => intEnv('CLAUDE_WORDS_HOURLY', DEFAULT_WORDS_HOURLY)
export const triedHourly = () => intEnv('CLAUDE_TRIED_HOURLY', DEFAULT_TRIED_HOURLY)
export const triedDaily = () => intEnv('CLAUDE_TRIED_DAILY', DEFAULT_TRIED_DAILY)

const HOUR = 3_600
const DAY = 86_400

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS claude_calls (hour INTEGER NOT NULL, kind TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (hour, kind));
    CREATE TABLE IF NOT EXISTS claude_budget_days (day INTEGER PRIMARY KEY, spent_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS claude_practice (day INTEGER NOT NULL, wallet TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, wallet));
  `)
  ready = keeps()
}

let prunedDay = -1
function prune(day: number) {
  if (prunedDay === day) return
  prunedDay = day
  db().prepare('DELETE FROM claude_calls WHERE hour < ?').run((day - 30) * 24)
  db().prepare('DELETE FROM claude_budget_days WHERE day < ?').run(day - 30)
  db().prepare('DELETE FROM claude_practice WHERE day < ?').run(day - 1)
}

const usedOn = (day: number) => (db().prepare('SELECT COALESCE(SUM(calls), 0) AS n FROM claude_calls WHERE hour >= ? AND hour < ?').get(day * 24, day * 24 + 24) as { n: number }).n

/**
 * One call to Claude, counted before it's made: 'ok', or why not: 'day' when today's budget is spent (for
 * Ask and practice, their share of it; `purse` is who a verdict is for) or `dayCap` calls of this kind went out today,
 * 'hour' when `hourCap` calls of this kind already went out this hour. The check and the count are one write transaction, so the web
 * app and the engine can't both take the last call.
 */
export function spend(kind: ClaudeKind, o: { hourCap?: number; dayCap?: number; purse?: Purse } = {}): 'ok' | 'day' | 'hour' {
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
      if (used >= capFor(kind, limit, o.purse)) {
        if (used >= limit) d.prepare('INSERT OR IGNORE INTO claude_budget_days (day, spent_at) VALUES (?, ?)').run(day, t)
        return 'day'
      }
      if (o.dayCap != null) {
        const { n } = d.prepare('SELECT COALESCE(SUM(calls), 0) AS n FROM claude_calls WHERE hour >= ? AND hour < ? AND kind = ?').get(day * 24, day * 24 + 24, kind) as { n: number }
        if (n >= o.dayCap) return 'day'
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
  const byKind: Record<ClaudeKind, number> = { ask: 0, verdict: 0, strategy: 0, words: 0, tried: 0 }
  for (const r of rows) if ((KINDS as readonly string[]).includes(r.kind)) byKind[r.kind as ClaudeKind] = r.n
  const used = rows.reduce((s, r) => s + r.n, 0)
  const limit = dailyCalls()
  const spent = db().prepare('SELECT spent_at FROM claude_budget_days WHERE day = ?').get(day) as { spent_at: number } | undefined
  return { day, used, limit, left: Math.max(0, limit - used), byKind, spentAt: used >= limit ? (spent?.spent_at ?? t) : null, resetsAt: (day + 1) * DAY }
}

/**
 * One agent's part of practice's day: the calls practice may use, shared evenly between the agents that practised today
 * or yesterday, so one that finds a setup every minute never leaves the others without a yes or no. Alone, it has all
 * of it.
 */
export function practiceShare(wallet: string): { used: number; cap: number } {
  table()
  const day = Math.floor(now() / DAY)
  const rows = db().prepare('SELECT wallet, SUM(CASE WHEN day = ? THEN calls ELSE 0 END) AS today FROM claude_practice WHERE day >= ? GROUP BY wallet').all(day, day - 1) as { wallet: string; today: number }[]
  const mine = rows.find(r => r.wallet === wallet)
  const agents = rows.length + (mine ? 0 : 1)
  return { used: mine?.today ?? 0, cap: Math.max(LEAST_PRACTICE, Math.floor(capFor('verdict', dailyCalls()) / agents)) }
}

/** One more practice call by this agent. */
export function countPractice(wallet: string) {
  table()
  db().prepare('INSERT INTO claude_practice (day, wallet, calls) VALUES (?, ?, 1) ON CONFLICT(day, wallet) DO UPDATE SET calls = calls + 1').run(Math.floor(now() / DAY), wallet)
}

const ownLeft = (purse: Purse, wallet?: string) => {
  if (purse !== 'practice' || !wallet) return true
  const s = practiceShare(wallet)
  return s.used < s.cap
}

/** Whether an agent can still ask Claude today: for practice (its own part of it, given a wallet) or a live test (their shares), or unlocked (the whole day). A read: the call itself is counted by spend(). */
export function budgetLeft(purse: Purse = 'practice', wallet?: string): boolean {
  table()
  return usedOn(Math.floor(now() / DAY)) < capFor('verdict', dailyCalls(), purse) && ownLeft(purse, wallet)
}

/** When Claude is back (the next 00:00 UTC) for one of them while its part of today's budget is spent; null while there's some left. */
export const claudeBackAt = (purse: Purse = 'practice', wallet?: string): number | null => {
  const b = budget()
  return b.used < capFor('verdict', b.limit, purse) && ownLeft(purse, wallet) ? null : b.resetsAt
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
  const used = `${b.used} of ${b.limit} requests (Ask ${k.ask}, verdicts ${k.verdict}, strategies ${k.strategy})`
  if (b.left <= 0) {
    if (toldDay === b.day) return null
    toldDay = toldPracticeDay = b.day
    return `Claude's budget for today is spent: ${used}. Until 00:00 UTC no agent practises, trades or proposes; Ask and strategies use their plain versions.`
  }
  const practice = capFor('verdict', b.limit)
  if (b.used < practice || toldPracticeDay === b.day) return null
  toldPracticeDay = b.day
  return `Agents' practice has used its share of Claude for today: ${used}. Until 00:00 UTC agents don't practise; the last ${b.limit - practice} requests are kept for agents trading real money.`
}

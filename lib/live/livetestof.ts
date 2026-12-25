import { step } from '@/lib/agent/steps'
import { db, event, now } from '@/lib/db'
import { notify, testNotice } from '@/lib/push/notify'
import { TEST_DAYS, testEndWords, type LiveTest, type TestEnd, type TestNote } from './livetest'
import { FOLLOW_SEC } from './own'
import { accountRow, ensure } from './store'

/**
 * Live tests as kept (lib/live/livetest.ts has the rules): one row a test, at most one running for a wallet, and its
 * trades are the real orders that carry its id. What it made is read from those orders, never kept beside them.
 */

type Row = { id: number; wallet: string; started_at: number; until: number; ended_at: number | null; why: TestEnd | null; note: string | null; note_at: number | null }

/** Its last look is this recent, or what it said then says nothing about now. */
const NOTE_SEC = 180

function noteOf(r: Row): TestNote | null {
  if (r.ended_at != null || !r.note || r.note_at == null || now() - r.note_at > NOTE_SEC) return null
  try {
    return JSON.parse(r.note) as TestNote
  } catch {
    return null
  }
}

function read(r: Row | undefined): LiveTest | null {
  if (!r) return null
  const orders = db().prepare("SELECT closed_at, close_reason, pnl FROM live_orders WHERE test_id = ? AND reduce_only = 0 AND state IN ('sending', 'sent', 'unknown')").all(r.id) as { closed_at: number | null; close_reason: string | null; pnl: number | null }[]
  const filled = orders.filter(o => o.close_reason !== 'unfilled')
  const closed = filled.filter(o => o.closed_at != null)
  return {
    id: r.id,
    startedAt: r.started_at,
    until: r.until,
    endedAt: r.ended_at,
    end: r.why,
    trades: filled.length,
    open: filled.length - closed.length,
    closed: closed.length,
    wins: closed.filter(o => (o.pnl ?? 0) > 0).length,
    pnl: Math.round(closed.reduce((s, o) => s + (o.pnl ?? 0), 0) * 100) / 100,
    note: noteOf(r),
  }
}

/** Who may start one: everyone, or only the wallets in LIVE_TEST_WALLETS while that is set. One already running goes on. */
export function mayTest(wallet: string): boolean {
  const only = (process.env.LIVE_TEST_WALLETS ?? '').split(',').map(w => w.trim()).filter(Boolean)
  return !only.length || only.includes(wallet)
}

/** The test running for this wallet now. */
export function runningTest(wallet: string): LiveTest | null {
  ensure()
  return read(db().prepare('SELECT * FROM live_tests WHERE wallet = ? AND ended_at IS NULL').get(wallet) as Row | undefined)
}

/** The test running now, or the last one that ended. */
export function lastTest(wallet: string): LiveTest | null {
  ensure()
  return read(db().prepare('SELECT * FROM live_tests WHERE wallet = ? ORDER BY id DESC LIMIT 1').get(wallet) as Row | undefined)
}

/**
 * Your agent's real trades that aren't over, in a live test or not: on its way, waiting for the exchange to confirm it,
 * or open. A live test makes one at a time, whichever test the one before it was in.
 */
export function openAgentTrades(wallet: string): { symbol: string; side: 'long' | 'short'; state: 'sending' | 'sent' | 'unknown' }[] {
  ensure()
  return db()
    .prepare("SELECT symbol, side, state FROM live_orders WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 AND state IN ('sending', 'sent', 'unknown') AND closed_at IS NULL AND COALESCE(open_seen, at) > ? ORDER BY id")
    .all(wallet, now() - FOLLOW_SEC) as { symbol: string; side: 'long' | 'short'; state: 'sending' | 'sent' | 'unknown' }[]
}

/** What a running test found on this look: what it's waiting on, or null when it looked for a trade as usual. */
export function noteTest(id: number, note: TestNote | null) {
  ensure()
  db().prepare('UPDATE live_tests SET note = ?, note_at = ? WHERE id = ? AND ended_at IS NULL').run(note ? JSON.stringify(note) : null, now(), id)
}

/** Starts one, or returns the one already running (`fresh` false): two taps start one test. */
export function openTest(wallet: string, t: number): { test: LiveTest; fresh: boolean } {
  ensure()
  const fresh = db().prepare('INSERT OR IGNORE INTO live_tests (wallet, started_at, until) VALUES (?, ?, ?)').run(wallet, t, t + TEST_DAYS * 86_400).changes === 1
  return { test: runningTest(wallet)!, fresh }
}

/**
 * Ends the test running for this wallet, if there is one: from here it places nothing more, and what's open keeps its
 * stop and take profit. Its log says how it went. One that ended on its own is a notice too; what you did, you know.
 * With `only`, that one or none: the engine's look ends the test it read, never one you started since.
 */
export function endTest(wallet: string, why: TestEnd, only?: number): LiveTest | null {
  ensure()
  const ended = db().prepare('UPDATE live_tests SET ended_at = ?, why = ? WHERE wallet = ? AND ended_at IS NULL AND id = COALESCE(?, id)').run(now(), why, wallet, only ?? null).changes
  const test = ended ? lastTest(wallet) : null
  if (!test) return null
  const text = testEndWords(test)
  const id = event(wallet, 'live_test', text)
  step(wallet, 'real', 'manage', text, { key: `e:${id}` })
  if (why === 'trades' || why === 'days' || why === 'loss') notify(wallet, testNotice({ id: test.id, text }))
  return test
}

/**
 * Takes real money away from an agent that trades by another strategy now: it earns its way back on the new one
 * (lib/agent/readiness.ts). Its waiting proposals and its live test end with it. True when it was unlocked.
 */
export function lockAgent(wallet: string, t: number): boolean {
  ensure()
  const was = accountRow(wallet)?.unlocked_at != null
  endTest(wallet, 'strategy')
  db().prepare("UPDATE live_accounts SET status = 'off', unlocked_at = NULL, updated_at = ? WHERE wallet = ?").run(t, wallet)
  db().prepare("UPDATE live_proposals SET status = 'expired' WHERE wallet = ? AND status = 'pending'").run(wallet)
  return was
}

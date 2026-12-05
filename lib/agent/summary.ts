import { db, now } from '@/lib/db'
import type { Summary } from '@/lib/client/agent'
import { REAL_LIMITS } from '@/lib/live/limits'
import { ensure as ensureLive } from '@/lib/live/store'
import { budgetLeft } from './budget'
import { ClaudeBudgetError, claudeOn, writeSummary } from './claude'
import { proposalsFor } from './inbox'
import { lookFor, signed, stepsOf, type Account } from './steps'
import { earnedFor } from '@/lib/live/earnedof'

/**
 * Since you left: what your agent did after a moment the screen gives (your last visit), its calls and real trades.
 * The numbers are counted from the records on every call: the trades it made, the result of those that
 * closed (fees included), what's still open, the worst trade against its day stop with real money,
 * every step with its time, and its latest trade for "Would you have taken it?". The one sentence is
 * Claude's, written at most once per person per UTC day and kept; when the numbers have moved on since it
 * was written, when nothing happened, when Claude isn't on, or when today's Claude budget was spent before
 * it was written, a plain sentence from the same numbers stands in.
 */

const DAY = 86_400
const WEEK = 7 * DAY

/** The call to Claude, kept swappable so tests can answer for it. */
export const summaryDeps = { write: writeSummary }

let ready = false
function table() {
  if (ready) return
  db().exec('CREATE TABLE IF NOT EXISTS agent_summaries (wallet TEXT NOT NULL, day INTEGER NOT NULL, sig TEXT NOT NULL, sentence TEXT, at INTEGER NOT NULL, PRIMARY KEY (wallet, day))')
  ready = true
}

type Trade = { account: Account; symbol: string; side: string; how: string | null; pnl: number; at: number }
type Open = { account: Account; symbol: string; side: string }

const cents = (n: number) => Math.round(n * 100) / 100
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

const HOW: Record<string, string> = {
  target: 'hit its take profit',
  stop: 'hit its stop',
  liquidated: 'was liquidated',
  manual: 'was closed by you',
  you: 'was closed by you',
  settled: 'was closed by auto-deleveraging',
  closed: 'closed',
}

/** Claude's words, made safe to show as they are: no markdown, no exclamation marks, one short line. */
function tidy(s: string): string {
  let out = s.replace(/[*_`#]/g, '').replace(/\s+/g, ' ').replace(/!/g, '.').trim()
  if (out.length > 220) out = `${out.slice(0, 219).replace(/\s+\S*$/, '')}…`
  if (out && !/[.?…]$/.test(out)) out += '.'
  return out
}

export function headlineOf(trades: number, closed: number, open: number, pnl: number): string {
  if (!trades) return 'Your agent made no trades while you were away.'
  const made = `Your agent made ${trades} trade${trades === 1 ? '' : 's'} while you were away.`
  if (!closed) return `${made} ${trades === 1 ? 'It’s' : 'They’re'} still open.`
  if (!open) return `${made} ${signed(pnl)}`
  return `${made} ${signed(pnl)} so far, ${open} still open.`
}

/** The sentence when Claude's isn't there: the same numbers, in the agent's voice. */
export function plainSentence(f: { closed: Trade[]; open: Open[]; pnl: number; waiting: { symbol: string; side: string }[]; unanswered: number; passes: number; stopped: boolean; looked: boolean }): string {
  const parts: string[] = []
  const mine = (t: { account: Account; symbol: string; side: string }) => `my ${t.symbol} ${t.side}${t.account === 'real' ? ' with real money' : ''}`
  if (f.stopped) parts.push('real trading stopped for the day at my day stop')
  if (f.closed.length === 1) parts.push(`${mine(f.closed[0])} ${HOW[f.closed[0].how ?? 'closed'] ?? 'closed'} for ${signed(f.closed[0].pnl)}`)
  else if (f.closed.length > 1) {
    const up = f.closed.filter(t => t.pnl > 0).length
    parts.push(`${f.closed.length} of my trades closed, ${up} up and ${f.closed.length - up} down, ${signed(f.pnl)} in all`)
  }
  if (f.open.length) parts.push(f.open.length === 1 ? `${mine(f.open[0])} is still open` : `${f.open.length} of my trades are still open`)
  if (f.waiting.length) parts.push(f.waiting.length === 1 ? `I’m waiting for your answer on my ${f.waiting[0].symbol} ${f.waiting[0].side}` : `${f.waiting.length} of my asks are waiting for your answer`)
  else if (f.unanswered) parts.push(`${f.unanswered} of my asks went unanswered`)
  if (f.passes) parts.push(`I passed on ${f.passes} setup${f.passes === 1 ? '' : 's'} your strategy found`)
  if (!parts.length) return f.looked ? 'I kept looking and found nothing worth taking.' : 'I was off while you were away.'
  const two = parts.slice(0, 2)
  return `${cap(two.join(two.length === 2 ? ', and ' : ''))}.`
}

/** Since `sinceIn` (Unix seconds; at most a week back), for the signed-in wallet. */
export async function summaryFor(wallet: string, sinceIn: number): Promise<Summary> {
  ensureLive()
  table()
  const d = db()
  const t = now()
  const since = Math.max(t - WEEK, Math.min(t, Math.floor(Number.isFinite(sinceIn) ? sinceIn : t - DAY)))

  const practice = d
    .prepare("SELECT id, symbol, side, status, pnl, reason, opened_at, closed_at FROM positions WHERE wallet = ? AND who = 'agent' AND (opened_at >= ? OR closed_at >= ?) ORDER BY id")
    .all(wallet, since, since) as { id: number; symbol: string; side: string; status: string; pnl: number | null; reason: string | null; opened_at: number; closed_at: number | null }[]
  const real = d
    .prepare("SELECT id, symbol, side, pnl, close_reason, closed_at, at FROM live_orders WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 AND order_id IS NOT NULL AND COALESCE(close_reason, '') != 'unfilled' AND (at >= ? OR closed_at >= ?) ORDER BY id")
    .all(wallet, since, since) as { id: number; symbol: string; side: string; pnl: number | null; close_reason: string | null; closed_at: number | null; at: number }[]

  const closed: Trade[] = [
    ...practice.filter(p => p.status === 'closed' && p.closed_at != null && p.closed_at >= since && p.pnl != null).map(p => ({ account: 'practice' as const, symbol: p.symbol, side: p.side, how: p.reason, pnl: p.pnl as number, at: p.closed_at as number })),
    ...real.filter(o => o.closed_at != null && o.closed_at >= since && o.pnl != null).map(o => ({ account: 'real' as const, symbol: o.symbol, side: o.side, how: o.close_reason, pnl: o.pnl as number, at: o.closed_at as number })),
  ].sort((a, b) => a.at - b.at)
  const open: Open[] = [
    ...practice.filter(p => p.status === 'open').map(p => ({ account: 'practice' as const, symbol: p.symbol, side: p.side })),
    ...real.filter(o => o.closed_at == null).map(o => ({ account: 'real' as const, symbol: o.symbol, side: o.side })),
  ]
  const trades = practice.length + real.length
  const pnl = cents(closed.reduce((s, c) => s + c.pnl, 0))
  const lowest = closed.length ? Math.min(...closed.map(c => c.pnl)) : 0
  const worst = lowest < 0 ? { usd: cents(lowest), limitUsd: earnedFor(wallet).dayStopUsd ?? REAL_LIMITS.dailyLossUsd } : null

  const steps = stepsOf(wallet, { since, limit: 200 })
  const asks = steps.filter(s => s.job === 'propose' && !s.skipped).length
  const passes = steps.filter(s => s.job === 'propose' && s.skipped && s.text.startsWith('I passed on')).length
  const skippedByYou = steps.filter(s => s.job === 'propose' && s.text.startsWith('You skipped')).length
  const unanswered = steps.filter(s => s.job === 'propose' && s.text.startsWith('No answer on')).length
  const stopped = steps.some(s => s.job === 'manage' && s.account === 'real' && /stopped for today/.test(s.text))
  const waiting = proposalsFor(wallet).map(p => ({ symbol: p.symbol, side: p.side }))
  const look = lookFor(wallet)
  const looked = look.lastLookAt != null && look.lastLookAt >= since

  const plain = plainSentence({ closed, open, pnl, waiting, unanswered, passes, stopped, looked })
  let sentence = plain
  const quiet = !trades && !asks && !passes && !waiting.length && !stopped
  if (claudeOn() && !quiet) {
    // The sentence fits these numbers; once they move on, the plain one stands in until tomorrow's.
    const sig = [trades, closed.length, open.length, pnl, asks, passes, skippedByYou, unanswered, waiting.length, stopped ? 1 : 0].join('|')
    const day = Math.floor(t / DAY)
    const kept = d.prepare('SELECT sig, sentence FROM agent_summaries WHERE wallet = ? AND day = ?').get(wallet, day) as { sig: string; sentence: string | null } | undefined
    if (kept) {
      if (kept.sig === sig && kept.sentence) sentence = kept.sentence
    } else if (budgetLeft() && d.prepare('INSERT OR IGNORE INTO agent_summaries (wallet, day, sig, sentence, at) VALUES (?, ?, ?, NULL, ?)').run(wallet, day, sig, t).changes === 1) {
      const facts = {
        awayHours: Math.round(((t - since) / 3600) * 10) / 10,
        trades: { made: trades, closed: closed.length, stillOpen: open.length, resultUsd: pnl },
        closed: closed.slice(-8).map(c => ({ money: c.account === 'real' ? 'real USDC' : 'a call, no money', market: c.symbol, side: c.side, how: c.how, resultUsd: cents(c.pnl) })),
        stillOpen: open.map(o => ({ money: o.account === 'real' ? 'real USDC' : 'a call, no money', market: o.symbol, side: o.side })),
        askedYouFirst: { count: asks, youSkipped: skippedByYou, unanswered, waitingForYouNow: waiting.length },
        passedOn: passes,
        realTradingStoppedForTheDay: stopped,
        log: steps.slice(0, 30).map(s => s.text),
      }
      try {
        const written = tidy(await summaryDeps.write(facts))
        if (written) {
          d.prepare('UPDATE agent_summaries SET sentence = ? WHERE wallet = ? AND day = ?').run(written, wallet, day)
          sentence = written
        }
      } catch (e) {
        // Today's one call is spent; the plain sentence stands in.
        if (!(e instanceof ClaudeBudgetError)) console.error('summary', e instanceof Error ? e.message : e)
      }
    }
  }

  return { since, trades, pnl, headline: headlineOf(trades, closed.length, open.length, pnl), sentence, worst, steps, latest: latestOf(wallet) }
}

/** Its latest trade, practice or real, with your answer to "Would you have taken it?" so far. */
export function latestOf(wallet: string): Summary['latest'] {
  ensureLive()
  const d = db()
  const p = d.prepare("SELECT id, symbol, side, status, pnl, opened_at, context FROM positions WHERE wallet = ? AND who = 'agent' ORDER BY opened_at DESC, id DESC LIMIT 1").get(wallet) as
    | { id: number; symbol: string; side: 'long' | 'short'; status: string; pnl: number | null; opened_at: number; context: string | null }
    | undefined
  const o = d
    .prepare("SELECT id, symbol, side, pnl, closed_at, would, at FROM live_orders WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 AND order_id IS NOT NULL AND COALESCE(close_reason, '') != 'unfilled' ORDER BY at DESC, id DESC LIMIT 1")
    .get(wallet) as { id: number; symbol: string; side: 'long' | 'short'; pnl: number | null; closed_at: number | null; would: number | null; at: number } | undefined
  if (o && (!p || o.at >= p.opened_at)) {
    return { account: 'real', orderId: o.id, symbol: o.symbol, side: o.side, pnl: o.pnl == null ? null : cents(o.pnl), open: o.closed_at == null, would: o.would == null ? null : o.would === 1 }
  }
  if (!p) return null
  let verdict: string | undefined
  try {
    verdict = (p.context ? (JSON.parse(p.context) as { review?: { verdict?: string } }) : null)?.review?.verdict
  } catch {
    verdict = undefined
  }
  return { account: 'practice', positionId: p.id, symbol: p.symbol, side: p.side, pnl: p.pnl == null ? null : cents(p.pnl), open: p.status === 'open', would: verdict === 'yes' ? true : verdict === 'no' ? false : null }
}

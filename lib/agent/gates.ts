import { inheritedOf } from './inherit'
import { db, event, now } from '@/lib/db'
import { notify, readyNotice } from '@/lib/push/notify'
import { signed, step } from './steps'
import { allMarks } from './marks'
import { agentOf } from './trader'
import { LUCK_ODDS, luckOf, oddsWords, PAST_TO_JUDGE, readinessOf, riskAtEntry, type LuckStep, type PastResult, type PracticeTrade, type Readiness } from './readiness'
import { pastStateOf } from './past'
import { practiceFrom } from './pairs'

/**
 * The gate for real money: your agent's readiness, read from this account (lib/agent/readiness.ts holds the
 * arithmetic). Its practice counts from the moment it had the strategy it trades by: written from your trades, passed
 * on to you, or given in your own words (never its practice on the basics before that). An agent given another strategy
 * becomes ready again on your account, from its practice here. Unlock is open once it's
 * ready (lib/live/real.ts setAgentMode); taking it back is always open. Its rules on past prices are read as last
 * tested (lib/agent/past.ts); pass `past` to judge a given result instead (tests).
 */
export function readinessFor(wallet: string, past?: PastResult | null): Readiness {
  const a = agentOf(wallet)
  const L = a?.learned ?? null
  const inh = inheritedOf(wallet)
  const theirs = inh && inh.keep === 'theirs' ? inh : null
  const { practice, opens } = countedPractice(wallet)
  const strategy = Boolean(L?.strategy)
  return readinessOf({
    strategy,
    given: L?.taught?.keep === 'given',
    yours: L?.trades ?? 0,
    need: strategy ? 0 : Math.max(1, L?.needed ?? 5),
    marks: allMarks(wallet).length,
    practice,
    open: opens.length,
    opens,
    ...pastIn(wallet, past),
    from: theirs ? { name: theirs.name, trades: theirs.trades, words: theirs.words } : null,
  })
}

/**
 * How it got to where it is: its odds against luck after each of its practice trades, oldest first (the newest hundred),
 * and where they stand now. The same trades and the same arithmetic the gate reads.
 */
export function climbFor(wallet: string): { steps: LuckStep[]; pot: number; need: number } {
  const { practice, opens } = countedPractice(wallet)
  const { steps, pot } = luckOf(practice, opens)
  const r = (x: number) => Math.round(x * 100) / 100
  return { steps: steps.slice(-100).map(s => ({ id: s.id, pot: r(s.pot) })), pot: r(pot), need: LUCK_ODDS }
}

/**
 * Every practice trade since it had your strategy, newest first, each with what it risked at entry, and when each one
 * open now went in: what its bet against luck counts.
 */
function countedPractice(wallet: string): { practice: PracticeTrade[]; opens: number[] } {
  const from = practiceFrom(wallet)
  const rows = db()
    .prepare(
      "SELECT id, pnl, reason, size, fee_open, margin, entry, stop, opened_at, closed_at, CASE WHEN json_valid(context) THEN json_extract(context, '$.stopPct') END AS stop_pct FROM positions WHERE wallet = ? AND who = 'agent' AND status = 'closed' AND opened_at >= ? AND COALESCE(CASE WHEN json_valid(context) THEN json_extract(context, '$.basics') END, 0) = 0 ORDER BY closed_at DESC, id DESC LIMIT 5000",
    )
    .all(wallet, from) as { id: number; pnl: number | null; reason: string | null; size: number; fee_open: number; margin: number; entry: number; stop: number | null; opened_at: number; closed_at: number | null; stop_pct: number | null }[]
  const practice: PracticeTrade[] = rows.map(r => {
    // Its stop at entry, as a share of price, as recorded when it went in (a row from before that record: its stop);
    // a trade without one risked its whole margin.
    const stopPct = r.stop_pct != null && r.stop_pct > 0 ? r.stop_pct : r.stop != null && r.entry > 0 ? Math.abs(r.entry - r.stop) / r.entry : 0
    return { id: r.id, pnl: r.pnl, reason: r.reason, risk: stopPct >= 0.002 ? riskAtEntry(r.size, stopPct, r.fee_open) : r.margin + r.fee_open, at: r.opened_at, closed: r.closed_at }
  })
  const opens = (db().prepare("SELECT opened_at AS at FROM positions WHERE wallet = ? AND who = 'agent' AND status = 'open' AND opened_at >= ? AND COALESCE(CASE WHEN json_valid(context) THEN json_extract(context, '$.basics') END, 0) = 0").all(wallet, from) as { at: number }[]).map(r => r.at)
  return { practice, opens }
}

/** Its last word on being ready, from its own log: 'ready', 'not' or null when it hasn't said. */
function lastSaid(wallet: string): { kind: 'ready' | 'not'; at: number } | null {
  const r = db().prepare("SELECT kind, at FROM events WHERE wallet = ? AND kind IN ('agent_says_ready', 'agent_not_ready') ORDER BY id DESC LIMIT 1").get(wallet) as { kind: string; at: number } | undefined
  return r ? { kind: r.kind === 'agent_says_ready' ? 'ready' : 'not', at: r.at } : null
}

/** Unlocked: it trades your money now, so there's nothing to announce. */
function isUnlocked(wallet: string): boolean {
  try {
    return Boolean((db().prepare('SELECT unlocked_at FROM live_accounts WHERE wallet = ?').get(wallet) as { unlocked_at: number | null } | undefined)?.unlocked_at)
  } catch {
    return false
  }
}

/**
 * It tells you itself. The first time its practice beats luck, it says "I'm ready" with the evidence: a line in its
 * work, and a notice to your phone (at most one a day, in case its practice crosses $0 back and forth). If it
 * stops holding up before you unlock it, it says that too, quietly, so it can tell you again later. Nothing is
 * unlocked here: that is always your tap. Never throws.
 */
export function announceReady(wallet: string): 'ready' | 'not' | null {
  try {
    if (wallet.startsWith('guest_') || isUnlocked(wallet)) return null
    const r = readinessFor(wallet)
    const was = lastSaid(wallet)
    if (r.ready && was?.kind !== 'ready') {
      const past = r.past && r.past.trades >= PAST_TO_JUDGE ? ` On the last ${r.past.days} days of prices my rules made ${signed(r.past.pnl)}.` : ''
      const text = `I’m ready. I practised your strategy ${r.practice.n} times, and luck alone takes practice this far ${oddsWords(r.luck.pot).replace('1 in', 'at most 1 time in')}.${past} Unlock me when you want me to trade your balance.`
      const id = event(wallet, 'agent_says_ready', text)
      step(wallet, 'practice', 'learn', text, { key: `e:${id}` })
      const lastTold = (db().prepare("SELECT MAX(at) AS at FROM events WHERE wallet = ? AND kind = 'agent_says_ready' AND id < ?").get(wallet, id) as { at: number | null }).at
      if (!lastTold || now() - lastTold > 86_400) notify(wallet, readyNotice({ at: now(), n: r.practice.n, odds: oddsWords(r.luck.pot).replace('1 in', 'at most 1 time in') }))
      return 'ready'
    }
    if (!r.ready && was?.kind === 'ready') {
      const text = r.next ?? 'Not ready yet. I keep practising.'
      const id = event(wallet, 'agent_not_ready', text)
      step(wallet, 'practice', 'learn', text, { key: `e:${id}` })
      return 'not'
    }
    return null
  } catch (e) {
    console.error('ready check', e instanceof Error ? e.message : e)
    return null
  }
}

/** Every agent with a strategy, once a look: whether it has something to say about being ready. */
export function announceAll(): number {
  const rows = db().prepare("SELECT wallet FROM agents WHERE status IN ('trading', 'asking') AND json_extract(learned, '$.strategy') IS NOT NULL AND substr(wallet, 1, 6) != 'guest_'").all() as { wallet: string }[]
  let n = 0
  for (const r of rows) if (announceReady(r.wallet) === 'ready') n++
  return n
}

/** Its past-prices line: the given result, or its last test of the rules it trades now (testing, or couldn't). */
function pastIn(wallet: string, past: PastResult | null | undefined): { past: PastResult | null; pastNote?: 'testing' | 'failed' } {
  if (past !== undefined) return { past }
  const p = pastStateOf(wallet)
  if (p.state === 'ok') {
    const { days, trades, wins, pnl, worstDay, markets, from, to } = p.run
    return { past: { days, trades, wins, pnl, worstDay, markets, from, to } }
  }
  return { past: null, pastNote: p.state === 'failed' ? 'failed' : 'testing' }
}

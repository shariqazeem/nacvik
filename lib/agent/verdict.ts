import crypto from 'node:crypto'
import { db, keeps, now } from '@/lib/db'
import { marketContext } from '@/lib/coingecko'
import type { Side } from '@/lib/practice/math'
import { budgetLeft, countPractice, type Purse } from './budget'
import { callTrade, ClaudeBudgetError, claudeOn } from './claude'
import type { Strategy } from './learn'
import { answersOf, leftAlone } from './proposals'
import type { MarketRead } from './read'
import { ownSig, rowsSaid } from './own'
import { repeats } from './said'
import { step, type Account } from './steps'
import { givenOf } from './taught'
import { verdictsOf } from './would'

/**
 * Claude's yes or no on a setup your strategy found, practice and real, remembered per wallet, account and
 * market so a setup that lasts doesn't ask Claude every minute: a no stands for half an hour and a yes for
 * ten minutes, unless the setup changes (the side, the trend, the moment it acts on, RSI by ten points), the
 * rules it judged it by do, or the price moves 1%. No Claude means no trade: the strategy's rules find setups, they never take one
 * alone. Your answers come first: two skips in a row of one market and side and it leaves that trade alone
 * for a day without asking Claude, and Claude reads your recent answers before every yes or no.
 */

export const NO_FOR_SEC = 1800
export const YES_FOR_SEC = 600
const MOVED = 0.01

/** A yes is always Claude's; a no is Claude's, or yours when you've been skipping that trade. */
export type Verdict = { take: true; why: string; by: 'claude'; fresh: boolean } | { take: false; why: string; by: 'claude' | 'you'; fresh: boolean }

/** The call to Claude, kept swappable so tests can answer for it without the network. */
export const verdictDeps = { callTrade }

let ready = false
function table() {
  if (ready) return
  db().exec(
    'CREATE TABLE IF NOT EXISTS agent_verdicts (wallet TEXT NOT NULL, account TEXT NOT NULL, market_id TEXT NOT NULL, side TEXT NOT NULL, take INTEGER NOT NULL, why TEXT NOT NULL, sig TEXT NOT NULL, mark REAL NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (wallet, account, market_id))',
  )
  ready = keeps()
}

/** A trade on this market closed: the yes or no it remembered there no longer stands (a new look asks again). */
export function forgetVerdict(wallet: string, account: string, marketId: string) {
  table()
  db().prepare('DELETE FROM agent_verdicts WHERE wallet = ? AND account = ? AND market_id = ?').run(wallet, account, marketId)
}

/** It trades by another strategy now: every yes or no it remembered was about the last one. */
export function forgetVerdicts(wallet: string) {
  table()
  db().prepare('DELETE FROM agent_verdicts WHERE wallet = ?').run(wallet)
}

/** What makes two reads the same setup. Your own conditions coming true is one, however the price moves in the minutes after. */
export function setupSig(side: Side, r: MarketRead, own = false): string {
  if (own) return `${side}|own|${r.own?.at ?? '-'}`
  const moments = [r.bouncedSupport && 'bounce', r.rejectedResistance && 'reject', r.heldPullbackUp && 'held-up', r.heldPullbackDown && 'held-down'].filter(Boolean).join('+')
  return `${side}|${r.trend ?? '-'}|${moments || '-'}|${r.rsi15m == null ? '-' : Math.round(r.rsi15m / 10)}`
}

/** The rules a yes or no was given on: an edit, a change you took or a rule of yours asks again. */
export function rulesSig(s: Strategy, rules: string[]): string {
  const what = [s.sides, s.entry, s.rsi, s.rangeH, s.withTrendOnly, s.stopPct, s.targetPct, s.leverage, s.lines?.map(l => l.text) ?? s.rules, rules, ...(s.own ? [ownSig(s.own)] : [])]
  return crypto.createHash('sha256').update(JSON.stringify(what)).digest('hex').slice(0, 12)
}

export type VerdictAsk = {
  wallet: string
  account: Account
  /** A live test's order (lib/live/livetest.ts), on the real account. */
  test?: boolean
  marketId: string
  symbol: string
  side: Side
  /** What the strategy found, in words. */
  found: string
  strategy: Strategy
  /** Your rules in force, in words. */
  rules: string[]
  read: MarketRead
  /** How far this trade's own stop and take profit are, as shares of the price: the strategy's, but for a stop the chart sets. */
  lines?: { stopPct: number; targetPct: number }
  mark: number
  recentTrades: unknown
  money: unknown
}

/**
 * Take it or pass. Null when Claude can't be asked: none on this server, today's Claude budget spent
 * (./budget.ts), an error or a timeout. Then nothing is traded or proposed, practice or real, and nothing
 * is remembered, so the next look asks again. A spent budget stops a remembered yes too, and says so once
 * a day in the log.
 */
const r4 = (x: number) => Number(x.toFixed(4))
export async function verdictFor(o: VerdictAsk): Promise<Verdict | null> {
  if (!claudeOn()) return null
  const left = leftAlone(o.wallet, o.symbol, o.side)
  if (left) {
    // Said once for each run of skips, in what it learned; the caller logs nothing more.
    const why = `You skipped my last ${left.skips} ${o.symbol} ${o.side}s, so I’m leaving ${o.symbol} ${o.side}s alone until ${untilText(left.until)}.`
    step(o.wallet, o.account, 'learn', why, { key: `leave:${o.symbol}:${o.side}:${left.until}`, skipped: true, ref: { symbol: o.symbol } })
    return { take: false, why, by: 'you', fresh: false }
  }
  const purse: Purse = o.account === 'real' ? (o.test ? 'test' : 'real') : 'practice'
  if (!budgetLeft(purse, o.wallet)) {
    paused(o.wallet, o.account, purse)
    return null
  }
  table()
  const sig = `${setupSig(o.side, o.read, o.strategy.entry === 'own')}|${rulesSig(o.strategy, o.rules)}`
  const t = now()
  const hit = db().prepare('SELECT * FROM agent_verdicts WHERE wallet = ? AND account = ? AND market_id = ?').get(o.wallet, o.account, o.marketId) as
    | { side: string; take: number; why: string; sig: string; mark: number; at: number }
    | undefined
  if (hit && hit.sig === sig && Math.abs(o.mark - hit.mark) / o.mark < MOVED && t - hit.at < (hit.take ? YES_FOR_SEC : NO_FOR_SEC)) {
    return claudeSaid(Boolean(hit.take), hit.why, false)
  }
  const s = o.strategy
  // One you gave it in words: your words come first, with what it told you it can't read (./claude.ts, IN_MY_WORDS).
  const given = s.by === 'you' ? givenOf(o.wallet) : null
  if (purse === 'practice') countPractice(o.wallet)
  const v = await verdictDeps.callTrade({
    strategy: { ...(given ? { inMyWords: given.words, cantCheck: given.leftOut.map(l => l.what) } : {}), headline: s.headline, rules: s.lines?.map(l => l.text) ?? s.rules, sides: s.sides, entry: s.entry, withTrendOnly: s.withTrendOnly, leverage: s.leverage, stopPct: r4(o.lines?.stopPct ?? s.stopPct), targetPct: r4(o.lines?.targetPct ?? s.targetPct) },
    yourCorrections: o.rules,
    setup: { market: o.symbol, side: o.side, found: o.found, account: o.account === 'real' ? 'real USDC' : 'a call: no money, live prices' },
    read: { ...o.read, own: undefined },
    // Only what this setup was found by: conditions that no longer are its way in say nothing about it.
    ...(s.own && (s.entry === 'own' || s.own.also) && o.read.own?.[o.side] ? { myConditions: rowsSaid(o.read.own[o.side]!) } : {}),
    coingecko: await marketContext(o.symbol).catch(() => null),
    yourRecentTrades: o.recentTrades,
    myAnswersToYourProposals: answersOf(o.wallet, 8),
    myVerdictsOnYourTrades: verdictsOf(o.wallet, 5).map(v => ({ account: v.account, symbol: v.symbol, side: v.side, pnl: v.pnl, wouldHaveTaken: v.wouldHaveTaken })),
    account: o.money,
  }, { purse, words: given != null }).catch(e => {
    if (e instanceof ClaudeBudgetError) paused(o.wallet, o.account, purse)
    else console.error('verdict', o.symbol, e instanceof Error ? e.message : e)
    return null
  })
  if (!v) return null
  const plain = v.take ? o.found : 'It doesn’t fit your strategy right now.'
  // Its reason can show on your public page, where the words you typed never do (./said.ts).
  const ours = given ? !repeats(v.why, given.words, [o.found, ...(s.lines?.map(l => l.text) ?? s.rules)]) : true
  const why = (ours ? v.why.trim().slice(0, 240) : plain) || (v.take ? o.found : 'Passed.')
  db()
    .prepare(
      'INSERT INTO agent_verdicts (wallet, account, market_id, side, take, why, sig, mark, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(wallet, account, market_id) DO UPDATE SET side = excluded.side, take = excluded.take, why = excluded.why, sig = excluded.sig, mark = excluded.mark, at = excluded.at',
    )
    .run(o.wallet, o.account, o.marketId, o.side, v.take ? 1 : 0, why, sig, o.mark, t)
  return claudeSaid(v.take, why, true)
}

const claudeSaid = (take: boolean, why: string, fresh: boolean): Verdict => (take ? { take: true, why, by: 'claude', fresh } : { take: false, why, by: 'claude', fresh })

/** 14:05 UTC, with "tomorrow" when it's past today's UTC midnight. */
function untilText(at: number, t = now()): string {
  const d = new Date(at * 1000)
  const hm = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`
  return Math.floor(at / 86_400) > Math.floor(t / 86_400) ? `${hm} tomorrow` : hm
}

/** Once a UTC day for each, why a setup it found went nowhere. Calls stop at their share of the day (./budget.ts). */
const LIMIT: Record<Purse, string> = { practice: 'today’s share of Claude for my practice', test: 'today’s share of Claude for live tests', real: 'today’s limit for Claude calls' }
function paused(wallet: string, account: Account, purse: Purse) {
  step(wallet, account, 'manage', `I’ve reached ${LIMIT[purse]}. I don’t trade without Claude, so I’m paused until 00:00 UTC.`, {
    key: `budget:${Math.floor(now() / 86_400)}:${purse}`,
    skipped: true,
  })
}

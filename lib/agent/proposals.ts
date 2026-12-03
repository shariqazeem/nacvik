import { db, now } from '@/lib/db'
import { px } from '@/lib/client/format'
import type { AnswerResult, Meter, Proposal } from '@/lib/client/agent'
import { getMarket, pricesFor } from '@/lib/markets/universe'
import { equityOf, lastClosed, openPosition, positionsOf } from '@/lib/practice/book'
import { liquidationPrice, stopProblem, TAKER_FEE, type Side } from '@/lib/practice/math'
import { PROPOSAL_TTL_SEC } from '@/lib/live/limits'
import { ensure as ensureLive } from '@/lib/live/store'
import { askNotice, notify } from '@/lib/push/notify'
import { correct, correctionValues, type CoachRule } from './coach'
import { AGENT_LIMITS, MIN_PRACTICE_MARGIN } from './limits'
import { readMarket, tradeContext, type MarketRead } from './read'
import { money, practicePlaceText, proposeText, step } from './steps'

/**
 * Ask first, in practice: when your agent is set to ask you first, it proposes each practice trade instead of
 * placing it. A proposal waits 10 minutes for Place it or Skip, and you can coach it: smaller (×0.6), less
 * leverage (one step down, never below 1×) or wait for the trend. A correction resizes the proposal inside
 * the limits, keeps it waiting, and writes a rule the agent keeps. One market never has two proposals
 * waiting, or a proposal beside an open trade: that check and the insert share one write transaction.
 */

/** "Too big" takes a trade to this share of what it was: $20 becomes $12. */
export const SIZE_DOWN = 0.6

type Row = {
  id: number
  wallet: string
  market_id: string
  symbol: string
  side: Side
  margin_usd: number
  leverage: number
  max_leverage: number
  mark: number
  stop: number
  target: number | null
  worst_usd: number
  best_usd: number | null
  why: string
  by: string
  read: string | null
  was: string | null
  meters: string | null
  status: 'pending' | 'placing' | 'placed' | 'skipped' | 'expired'
  position_id: number | null
  at: number
  expires_at: number
  answered_at: number | null
}

let ready = false
export function ensureProposals() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS agent_proposals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      market_id TEXT NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      margin_usd REAL NOT NULL,
      leverage REAL NOT NULL,
      max_leverage REAL NOT NULL,
      mark REAL NOT NULL,
      stop REAL NOT NULL,
      target REAL,
      worst_usd REAL NOT NULL,
      best_usd REAL,
      why TEXT NOT NULL,
      by TEXT NOT NULL DEFAULT 'rules',
      read TEXT,
      was TEXT,
      meters TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      position_id INTEGER,
      at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      answered_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS agent_proposals_by_wallet ON agent_proposals (wallet, status, at);
  `)
  ready = true
}

const parse = <T>(s: string | null): T | null => {
  try {
    return s ? (JSON.parse(s) as T) : null
  } catch {
    return null
  }
}
const cents = (n: number) => Math.round(n * 100) / 100

/** What the stop costs and the target makes, fees in and out included. */
export function worstBest(o: { side: Side; marginUsd: number; leverage: number; mark: number; stop: number; target: number | null; fee?: number }): { worstUsd: number; bestUsd: number | null } {
  const notional = o.marginUsd * o.leverage
  const fees = notional * (o.fee ?? TAKER_FEE) * 2
  const worstUsd = Math.ceil((notional * (Math.abs(o.mark - o.stop) / o.mark) + fees) * 100) / 100
  const bestUsd = o.target == null ? null : Math.floor((notional * (Math.abs(o.target - o.mark) / o.mark) - fees) * 100) / 100
  return { worstUsd, bestUsd }
}

/** Every limit a practice proposal must fit, as meters. */
export function practiceMeters(o: { side: Side; marginUsd: number; leverage: number; mark: number; stop: number; maxLeverage: number; balance: number; sizeRule: number | null; leverageRule: number | null }): Meter[] {
  const perTrade = Math.min(o.sizeRule ?? Infinity, Math.max(MIN_PRACTICE_MARGIN, o.balance * AGENT_LIMITS.marginPct[1]))
  const levCap = Math.min(o.leverageRule ?? Infinity, AGENT_LIMITS.maxLeverage, Math.max(1, o.maxLeverage))
  const liq = liquidationPrice(o.mark, o.side, o.leverage, o.maxLeverage)
  return [
    { label: 'Per trade', used: cents(o.marginUsd), max: cents(perTrade), unit: 'usd' },
    { label: 'Leverage', used: o.leverage, max: levCap, unit: 'x' },
    { label: 'Stop vs liquidation', used: cents((Math.abs(o.mark - o.stop) / o.mark) * 100), max: cents((Math.abs(o.mark - liq) / o.mark) * 100), unit: 'pct' },
  ]
}

export function practiceOut(r: Row): Proposal {
  return {
    id: r.id,
    account: 'practice',
    symbol: r.symbol,
    marketId: r.market_id,
    side: r.side,
    marginUsd: r.margin_usd,
    leverage: r.leverage,
    stop: r.stop,
    target: r.target,
    worstUsd: r.worst_usd,
    bestUsd: r.best_usd,
    why: r.why,
    by: r.by === 'claude' ? 'claude' : 'rules',
    at: r.at,
    expiresAt: r.expires_at,
    was: parse(r.was),
    meters: parse<Meter[]>(r.meters) ?? [],
  }
}

/** Proposals past their 10 minutes, marked expired (the step log fills in "No answer…"). */
export function expirePractice(wallet?: string) {
  ensureProposals()
  if (wallet) db().prepare("UPDATE agent_proposals SET status = 'expired' WHERE wallet = ? AND status = 'pending' AND expires_at <= ?").run(wallet, now())
  else db().prepare("UPDATE agent_proposals SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?").run(now())
}

/** Waiting practice proposals, newest first. */
export function practiceProposals(wallet: string): Proposal[] {
  ensureProposals()
  const rows = db().prepare("SELECT * FROM agent_proposals WHERE wallet = ? AND status = 'pending' AND expires_at > ? ORDER BY id DESC LIMIT 10").all(wallet, now()) as Row[]
  return rows.map(practiceOut)
}

/** Markets with a practice proposal waiting (or being placed). */
export function practiceWaiting(wallet: string): string[] {
  ensureProposals()
  return (db().prepare("SELECT market_id FROM agent_proposals WHERE wallet = ? AND status IN ('pending', 'placing')").all(wallet) as { market_id: string }[]).map(r => r.market_id)
}

/** A skip keeps it quiet on that market for an hour; an unanswered one for half an hour. */
export function practiceRecentlyAnswered(wallet: string, marketId: string, t = now()): boolean {
  ensureProposals()
  return Boolean(
    db()
      .prepare("SELECT 1 FROM agent_proposals WHERE wallet = ? AND market_id = ? AND ((status = 'skipped' AND answered_at > ?) OR (status = 'expired' AND expires_at > ?)) LIMIT 1")
      .get(wallet, marketId, t - 3_600, t - 1_800),
  )
}

const openAgentTrade = (wallet: string, marketId: string) => Boolean(db().prepare("SELECT 1 FROM positions WHERE wallet = ? AND who = 'agent' AND market_id = ? AND status = 'open' LIMIT 1").get(wallet, marketId))

/** Your agent proposes a practice trade. Null when this market already has a trade open or a proposal waiting. */
export function proposePractice(o: {
  wallet: string
  market: { id: string; symbol: string; maxLeverage: number }
  side: Side
  marginUsd: number
  leverage: number
  mark: number
  stop: number
  target: number | null
  why: string
  by: 'claude' | 'rules'
  read: MarketRead | null
  balance: number
  sizeRule: number | null
  leverageRule: number | null
}): number | null {
  ensureProposals()
  const { worstUsd, bestUsd } = worstBest(o)
  const meters = practiceMeters({ ...o, maxLeverage: o.market.maxLeverage })
  const t = now()
  const id = db()
    .transaction(() => {
      if (openAgentTrade(o.wallet, o.market.id)) return null
      if (db().prepare("SELECT 1 FROM agent_proposals WHERE wallet = ? AND market_id = ? AND status IN ('pending', 'placing') AND expires_at > ? LIMIT 1").get(o.wallet, o.market.id, t)) return null
      return Number(
        db()
          .prepare(
            'INSERT INTO agent_proposals (wallet, market_id, symbol, side, margin_usd, leverage, max_leverage, mark, stop, target, worst_usd, best_usd, why, by, read, meters, at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .run(o.wallet, o.market.id, o.market.symbol, o.side, cents(o.marginUsd), o.leverage, o.market.maxLeverage, o.mark, o.stop, o.target, worstUsd, bestUsd, o.why.slice(0, 300), o.by, o.read ? JSON.stringify(o.read) : null, JSON.stringify(meters), t, t + PROPOSAL_TTL_SEC).lastInsertRowid,
      )
    })
    .immediate()
  if (id != null) {
    step(o.wallet, 'practice', 'propose', proposeText(o.side, o.market.symbol, o.marginUsd, o.leverage, worstUsd, false), { key: `pp:${id}`, at: t, by: o.by, ref: { proposalId: id, symbol: o.market.symbol } })
    notify(o.wallet, askNotice({ account: 'practice', id, symbol: o.market.symbol, side: o.side, marginUsd: cents(o.marginUsd), leverage: o.leverage, worstUsd, expiresAt: t + PROPOSAL_TTL_SEC }))
  }
  return id
}

function rowOf(wallet: string, id: number): Row {
  ensureProposals()
  const r = db().prepare('SELECT * FROM agent_proposals WHERE id = ? AND wallet = ?').get(id, wallet) as Row | undefined
  if (!r) throw new Error('That proposal isn’t here anymore.')
  if (r.status === 'pending' && r.expires_at <= now()) {
    db().prepare("UPDATE agent_proposals SET status = 'expired' WHERE id = ? AND status = 'pending'").run(id)
    throw new Error('That proposal expired. Your agent asks again if the setup comes back.')
  }
  if (r.status !== 'pending') throw new Error(r.status === 'placed' || r.status === 'placing' ? 'You already placed this one.' : r.status === 'skipped' ? 'You skipped this one.' : 'That proposal expired. Your agent asks again if the setup comes back.')
  return r
}

/** The agent's one line after a correction, and the step it logs. */
export const REPLIES = {
  smaller: (m: number) => `Too big. I’ve cut it to ${money(m)} and I’ll size the next ones the same.`,
  lessLeverage: (l: number) => `Too much leverage. I’ve taken it to ${l}× and I’ll keep the next ones there.`,
  waitTrend: 'I’ll wait for the trend. I let this one go, and from now on I only trade with the 1-hour trend.',
  skip: (symbol: string) => `Skipped. I won’t ask about ${symbol} again for an hour.`,
}

/** Place it, skip it, or correct it, for a practice proposal. */
export async function answerPractice(wallet: string, id: number, answer: string): Promise<AnswerResult> {
  const r = rowOf(wallet, id)
  const t = now()
  const ref = { proposalId: r.id, symbol: r.symbol }

  if (answer === 'skip' || answer === 'wait-trend') {
    if (db().prepare("UPDATE agent_proposals SET status = 'skipped', answered_at = ? WHERE id = ? AND status = 'pending'").run(t, id).changes !== 1) throw new Error('You already answered this one.')
    step(wallet, 'practice', 'propose', `You skipped my ${r.symbol} ${r.side}.`, { key: `pp-skip:${id}`, at: t, skipped: true, ref })
    if (answer === 'skip') return { proposal: null, rule: null, reply: REPLIES.skip(r.symbol), placed: null }
    const rule = correct(wallet, 'trend', 1, 'practice')
    step(wallet, 'practice', 'learn', 'You said wait for the trend, so I only trade with the 1-hour trend now.', { ref })
    return { proposal: null, rule, reply: REPLIES.waitTrend, placed: null }
  }

  if (answer === 'smaller' || answer === 'less-leverage') {
    let marginUsd = r.margin_usd
    let leverage = r.leverage
    if (answer === 'smaller') {
      marginUsd = Math.floor(r.margin_usd * SIZE_DOWN * 100) / 100
      if (marginUsd < MIN_PRACTICE_MARGIN) throw new Error('It’s already as small as a practice trade gets.')
    } else {
      if (r.leverage <= 1) throw new Error('It’s already at 1×.')
      leverage = Math.max(1, Math.ceil(r.leverage) - 1)
    }
    const { worstUsd, bestUsd } = worstBest({ side: r.side, marginUsd, leverage, mark: r.mark, stop: r.stop, target: r.target })
    const rule: CoachRule = answer === 'smaller' ? correct(wallet, 'size', marginUsd, 'practice') : correct(wallet, 'leverage', leverage, 'practice')
    const { size: sizeRule, leverage: leverageRule } = correctionValues(wallet)
    const balance = (db().prepare('SELECT balance FROM accounts WHERE id = ?').get(`agent:${wallet}`) as { balance: number } | undefined)?.balance ?? 0
    const meters = practiceMeters({ side: r.side, marginUsd, leverage, mark: r.mark, stop: r.stop, maxLeverage: r.max_leverage, balance, sizeRule, leverageRule })
    const was = { marginUsd: r.margin_usd, leverage: r.leverage }
    const changed = db()
      .prepare("UPDATE agent_proposals SET margin_usd = ?, leverage = ?, worst_usd = ?, best_usd = ?, meters = ?, was = ? WHERE id = ? AND status = 'pending'")
      .run(marginUsd, leverage, worstUsd, bestUsd, JSON.stringify(meters), JSON.stringify(was), id).changes
    if (changed !== 1) throw new Error('You already answered this one.')
    step(wallet, 'practice', 'learn', answer === 'smaller' ? `You said too big, so I cut it to ${money(marginUsd)} and I’ll size the next ones the same.` : `You said too much leverage, so I took it to ${leverage}× and I’ll keep the next ones there.`, { ref })
    const fresh = db().prepare('SELECT * FROM agent_proposals WHERE id = ?').get(id) as Row
    return { proposal: practiceOut(fresh), rule, reply: answer === 'smaller' ? REPLIES.smaller(marginUsd) : REPLIES.lessLeverage(leverage), placed: null }
  }

  if (answer !== 'place') throw new Error('Place it, skip it, or tell your agent what to change.')
  // Claim it first, so two taps can't place it twice.
  if (db().prepare("UPDATE agent_proposals SET status = 'placing', answered_at = ? WHERE id = ? AND status = 'pending'").run(t, id).changes !== 1) throw new Error('You already answered this one.')
  try {
    const market = await getMarket(r.market_id)
    const mark = market?.price
    if (!market || !mark) throw new Error(`No live price for ${r.symbol} right now. Try again in a moment.`)
    const liq = liquidationPrice(mark, r.side, r.leverage, market.maxLeverage)
    if (stopProblem(r.side, mark, liq, r.stop, r.target)) throw new Error('The price moved since your agent asked, so this setup is gone. Skip this one; it asks again if the setup comes back.')
    if (worstBest({ side: r.side, marginUsd: r.margin_usd, leverage: r.leverage, mark, stop: r.stop, target: r.target }).worstUsd > r.worst_usd * 1.25 + 0.05) {
      throw new Error('The price moved since your agent asked, so this trade could now lose more than it said. Skip this one; it asks again if the setup comes back.')
    }
    const open = positionsOf(wallet, 'agent', 'open')
    const prices = await pricesFor(open.map(p => p.market_id))
    const { equity } = equityOf(wallet, 'agent', prices)
    const read = parse<MarketRead>(r.read) ?? (await readMarket(r.market_id, mark))
    if (!read) throw new Error(`No market read for ${r.symbol} right now. Try again in a moment.`)
    const last = lastClosed(wallet, 'agent')
    const p = await openPosition({
      wallet,
      who: 'agent',
      market,
      side: r.side,
      margin: r.margin_usd,
      leverage: r.leverage,
      stop: r.stop,
      target: r.target,
      mark,
      equity,
      context: (entry, eq) => ({ ...tradeContext(read, { side: r.side, leverage: r.leverage, margin: r.margin_usd, equity: eq, entry, stop: r.stop, target: r.target }, last, now()), why: r.why, by: r.by, proposal: r.id }),
      guard: () => (openAgentTrade(wallet, r.market_id) ? `Your agent’s ${r.symbol} trade is already open.` : null),
    })
    db().prepare("UPDATE agent_proposals SET status = 'placed', position_id = ? WHERE id = ?").run(p.id, id)
    step(wallet, 'practice', 'place', practicePlaceText(p, `You said place it. ${r.why}`), { key: `p-open:${p.id}`, at: p.opened_at, by: r.by === 'claude' ? 'claude' : 'rules', ref: { positionId: p.id, proposalId: r.id, symbol: p.symbol } })
    return { proposal: null, rule: null, reply: `Placed my ${p.symbol} ${p.side}: ${money(p.margin)} at ${p.leverage}×, stop ${p.stop != null ? px(p.stop) : 'set'}.`, placed: { positionId: p.id } }
  } catch (e) {
    db().prepare("UPDATE agent_proposals SET status = CASE WHEN expires_at > ? THEN 'pending' ELSE 'expired' END, answered_at = NULL WHERE id = ? AND status = 'placing'").run(now(), id)
    throw e instanceof Error ? e : new Error('That didn’t go through.')
  }
}


/** The setups your agent proposed that you skipped, practice and real, newest first: a signal for its learning. */
export function skippedOf(wallet: string, limit = 10): { account: 'practice' | 'real'; market: string; side: string; agentSaid: string; on: string }[] {
  ensureProposals()
  ensureLive()
  const rows = db()
    .prepare(
      `SELECT 'practice' AS account, market_id AS market, side, why, answered_at FROM agent_proposals WHERE wallet = ? AND status = 'skipped'
       UNION ALL SELECT 'real' AS account, market_id AS market, side, why, answered_at FROM live_proposals WHERE wallet = ? AND status = 'skipped'
       ORDER BY answered_at DESC LIMIT ?`,
    )
    .all(wallet, wallet, limit) as { account: 'practice' | 'real'; market: string; side: string; why: string; answered_at: number | null }[]
  return rows.map(r => ({ account: r.account, market: r.market, side: r.side, agentSaid: r.why, on: r.answered_at ? new Date(r.answered_at * 1000).toISOString().slice(0, 16) : '' }))
}

type AnswerRow = { account: 'practice' | 'real'; symbol: string; side: string; status: string; why: string; at: number }

/** Proposals you answered, practice and real, newest first; "no answer" when one ran out. */
function answeredRows(wallet: string, where: string, args: unknown[], limit: number): AnswerRow[] {
  ensureProposals()
  ensureLive()
  return db()
    .prepare(
      `SELECT * FROM (
         SELECT 'practice' AS account, symbol, side, status, why, COALESCE(answered_at, expires_at) AS at FROM agent_proposals WHERE wallet = ? AND status IN ('placed', 'placing', 'skipped', 'expired') ${where}
         UNION ALL SELECT 'real' AS account, symbol, side, status, why, COALESCE(answered_at, expires_at) AS at FROM live_proposals WHERE wallet = ? AND status IN ('placed', 'placing', 'skipped', 'expired') ${where}
       ) ORDER BY at DESC LIMIT ?`,
    )
    .all(wallet, ...args, wallet, ...args, limit) as AnswerRow[]
}

/**
 * Your answers to your agent's recent proposals, practice and real, newest first: what it proposed, why,
 * and whether you placed it, skipped it or let it run out. Claude reads them before each yes or no, so a
 * kind of setup you keep skipping is one it passes on.
 */
export function answersOf(wallet: string, limit = 8): { account: 'practice' | 'real'; symbol: string; side: string; youSaid: 'placed' | 'skipped' | 'no answer'; agentSaid: string; on: string }[] {
  return answeredRows(wallet, '', [], limit).map(r => ({
    account: r.account,
    symbol: r.symbol,
    side: r.side,
    youSaid: r.status === 'skipped' ? 'skipped' : r.status === 'expired' ? 'no answer' : 'placed',
    agentSaid: r.why,
    on: new Date(r.at * 1000).toISOString().slice(0, 16),
  }))
}

/** Skips in a row of one market and side that make your agent leave that trade alone. */
export const SKIPS_TO_LEAVE = 2

/**
 * When you've skipped your agent's last two proposals of one market and side within a day (practice or real,
 * none of that kind placed since), it leaves that trade alone until the second-newest skip is a day old: the
 * moment it may propose that kind again, and the skips behind it. Null when it may propose it.
 */
export function leftAlone(wallet: string, symbol: string, side: string, t = now()): { until: number; skips: number } | null {
  const rows = answeredRows(wallet, "AND status != 'expired' AND symbol = ? AND side = ? AND COALESCE(answered_at, expires_at) > ?", [symbol, side, t - 86_400], 10)
  const streak: number[] = []
  for (const r of rows) {
    if (r.status !== 'skipped') break
    streak.push(r.at)
  }
  // It may propose that kind again once fewer than two of these skips are inside the day.
  return streak.length >= SKIPS_TO_LEAVE ? { until: streak[SKIPS_TO_LEAVE - 1] + 86_400, skips: streak.length } : null
}

/** How many proposals you skipped since `t` (Unix seconds), practice and real. */
export function skipsSince(wallet: string, t: number): number {
  return answeredRows(wallet, "AND status = 'skipped' AND answered_at > ?", [t], 1000).length
}

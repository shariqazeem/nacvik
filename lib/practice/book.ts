import { db, event, now } from '@/lib/db'
import type { Market } from '@/lib/markets/types'
import type { TradeContext } from '@/lib/agent/read'
import { BUILDER, feeWith } from '@/lib/live/builder'
import {
  START_BALANCE,
  TAKER_FEE,
  TOKEN_FUNDING,
  fillPrice,
  fundingFor,
  grossPnl,
  hitLiquidation,
  hitStop,
  hitTarget,
  liquidationPrice,
  slippage,
  stopProblem,
  type Side,
} from './math'

/**
 * The practice book: what you and your agent hold, opening and closing positions at live prices,
 * stops, take profits, liquidations and funding. The same rules for you and for the agent.
 */

/** What a real order pays each way: the exchange's fee, and Nacvik's on top where this server charges one. Practice pays the same. */
const FEE = feeWith(TAKER_FEE, BUILDER)

export type Who = 'you' | 'agent'

export type Position = {
  id: number
  wallet: string
  who: Who
  market_id: string
  symbol: string
  kind: 'perp' | 'token'
  side: Side
  leverage: number
  max_leverage: number
  margin: number
  size: number
  qty: number
  entry: number
  liq: number
  stop: number | null
  target: number | null
  fee_open: number
  funding: number
  funded_at: number
  liquidity: number | null
  status: 'open' | 'closed'
  opened_at: number
  closed_at: number | null
  exit: number | null
  fee_close: number | null
  pnl: number | null
  /** 'rule': your agent's own way out came true (lib/agent/leaving.ts). */
  reason: 'manual' | 'stop' | 'target' | 'rule' | 'liquidated' | null
  hi: number
  lo: number
  context: string | null
  note: string | null
}

export class TradeError extends Error {}

const accountId = (wallet: string, who: Who) => `${who}:${wallet}`

/** Makes the wallet's practice accounts (yours and your agent's) the first time it signs in. */
export function ensureUser(wallet: string) {
  const d = db()
  const t = now()
  d.transaction(() => {
    d.prepare('INSERT INTO users (wallet, created_at, last_seen) VALUES (?, ?, ?) ON CONFLICT(wallet) DO UPDATE SET last_seen = excluded.last_seen').run(wallet, t, t)
    for (const who of ['you', 'agent'] as const) {
      d.prepare('INSERT OR IGNORE INTO accounts (id, wallet, who, balance, created_at) VALUES (?, ?, ?, ?, ?)').run(accountId(wallet, who), wallet, who, START_BALANCE, t)
    }
    d.prepare("INSERT OR IGNORE INTO agents (wallet, status, updated_at) VALUES (?, 'learning', ?)").run(wallet, t)
  })()
}

export function balanceOf(wallet: string, who: Who): number {
  const row = db().prepare('SELECT balance FROM accounts WHERE id = ?').get(accountId(wallet, who)) as { balance: number } | undefined
  return row?.balance ?? 0
}

/**
 * Sees to it that your agent's practice account covers this much. Its practice trades are the size of its real ones, so the
 * practice money they're made with is never what decides whether there's one: it's topped up, and no page counts it.
 */
export function coverPractice(wallet: string, usd: number) {
  db().prepare('UPDATE accounts SET balance = ? WHERE id = ? AND balance < ?').run(Math.max(START_BALANCE, usd), accountId(wallet, 'agent'), usd)
}

/** What opening a position takes from an account: its margin and the fee on its whole size. */
export const takesToOpen = (margin: number, leverage: number) => margin * (1 + leverage * FEE)

export function positionsOf(wallet: string, who: Who, status: 'open' | 'closed', limit = 200): Position[] {
  const order = status === 'open' ? 'opened_at DESC' : 'closed_at DESC'
  return db().prepare(`SELECT * FROM positions WHERE wallet = ? AND who = ? AND status = ? ORDER BY ${order} LIMIT ?`).all(wallet, who, status, limit) as Position[]
}

/** How many have closed in all and what they came to: a list of them is cut. */
export function closedStats(wallet: string, who: Who): { trades: number; wins: number; pnl: number } {
  return db().prepare("SELECT COUNT(*) AS trades, COALESCE(SUM(pnl > 0), 0) AS wins, COALESCE(SUM(pnl), 0) AS pnl FROM positions WHERE wallet = ? AND who = ? AND status = 'closed'").get(wallet, who) as { trades: number; wins: number; pnl: number }
}

export function allOpen(): Position[] {
  return db().prepare("SELECT * FROM positions WHERE status = 'open'").all() as Position[]
}

export function positionById(id: number): Position | undefined {
  return db().prepare('SELECT * FROM positions WHERE id = ?').get(id) as Position | undefined
}

/** Unrealised profit of an open position at a price, after funding so far (fees not counted until close). */
export const unrealised = (p: Position, price: number) => grossPnl(p.side, p.qty, p.entry, price) - p.funding

/** Free balance plus every open position's margin and unrealised profit. */
export function equityOf(wallet: string, who: Who, prices: Map<string, { price: number }>): { balance: number; equity: number; inPositions: number } {
  const balance = balanceOf(wallet, who)
  let inPositions = 0
  for (const p of positionsOf(wallet, who, 'open')) {
    const mark = prices.get(p.market_id)?.price ?? p.entry
    inPositions += Math.max(0, p.margin + unrealised(p, mark))
  }
  return { balance, equity: balance + inPositions, inPositions }
}

export type OpenInput = {
  wallet: string
  who: Who
  market: Market
  side: Side
  margin: number
  leverage: number
  stop: number | null
  target: number | null
  mark: number
  context: (entry: number, equity: number) => Promise<TradeContext | null> | TradeContext | null
  equity: number
  /**
   * A last check that runs in the same write transaction as the insert (BEGIN IMMEDIATE), so two processes
   * can't both pass it: return a reason to refuse, or null to go ahead.
   */
  guard?: () => string | null
}

/** Opens a position at the live price. Throws a TradeError with a plain reason when it can't. */
export async function openPosition(i: OpenInput): Promise<Position> {
  const { market } = i
  if (!(i.mark > 0)) throw new TradeError('No live price for this market right now.')
  if (!(market.maxLeverage >= 1)) throw new TradeError(`${market.symbol} is too thin to trade safely.`)
  if (!(i.leverage >= 1 && i.leverage <= market.maxLeverage)) throw new TradeError(`${market.symbol} allows 1x to ${market.maxLeverage}x.`)
  if (!(i.margin >= 1)) throw new TradeError('Put in at least $1.')
  const size = i.margin * i.leverage
  const slip = slippage(market.kind, size, market.liquidity)
  const entry = fillPrice(i.mark, i.side, slip, true)
  const liq = liquidationPrice(entry, i.side, i.leverage, market.maxLeverage)
  const problem = stopProblem(i.side, entry, liq, i.stop, i.target)
  if (problem) throw new TradeError(problem)
  const fee = size * FEE
  const balance = balanceOf(i.wallet, i.who)
  if (i.margin + fee > balance + 1e-9) throw new TradeError(`That needs $${(i.margin + fee).toFixed(2)} and you have $${balance.toFixed(2)} free.`)
  const context = await i.context(entry, i.equity)
  const d = db()
  const t = now()
  // The check and the write together, with no await between them: the engine and the web app share this file.
  const id = d.transaction(() => {
    const refused = i.guard?.()
    if (refused) throw new TradeError(refused)
    const free = balanceOf(i.wallet, i.who)
    if (i.margin + fee > free + 1e-9) throw new TradeError(`That needs $${(i.margin + fee).toFixed(2)} and you have $${free.toFixed(2)} free.`)
    d.prepare('UPDATE accounts SET balance = balance - ? WHERE id = ?').run(i.margin + fee, accountId(i.wallet, i.who))
    const r = d
      .prepare(
        `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, liquidity, status, opened_at, hi, lo, context)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'open', ?, ?, ?, ?)`,
      )
      .run(i.wallet, i.who, market.id, market.symbol, market.kind, i.side, i.leverage, market.maxLeverage, i.margin, size, size / entry, entry, liq, i.stop, i.target, fee, t, market.liquidity ?? null, t, entry, entry, context ? JSON.stringify(context) : null)
    return Number(r.lastInsertRowid)
  }).immediate()
  event(i.wallet, i.who === 'you' ? 'open' : 'agent_open', `${i.who === 'you' ? 'You opened your' : 'Your agent opened its'} ${market.symbol} ${i.side} at ${i.leverage}x, entry $${entry.toPrecision(6)}.`, { id })
  return positionById(id)!
}

/** Closes a position at a price. Returns the closed row. Liquidation loses the margin. */
export function closePosition(p: Position, mark: number, reason: NonNullable<Position['reason']>): Position {
  if (p.status !== 'open') return p
  const d = db()
  const t = now()
  let exit: number
  let returned: number
  let feeClose: number
  if (reason === 'liquidated') {
    exit = p.liq
    feeClose = 0
    returned = 0
  } else {
    exit = fillPrice(mark, p.side, slippage(p.kind, p.qty * mark, p.liquidity), false)
    feeClose = p.qty * exit * FEE
    returned = Math.max(0, p.margin + grossPnl(p.side, p.qty, p.entry, exit) - feeClose - p.funding)
  }
  const pnl = returned - p.margin - p.fee_open
  const did = d.transaction(() => {
    const r = d.prepare("UPDATE positions SET status = 'closed', closed_at = ?, exit = ?, fee_close = ?, pnl = ?, reason = ? WHERE id = ? AND status = 'open'").run(t, exit, feeClose, pnl, reason, p.id)
    if (r.changes === 1) d.prepare('UPDATE accounts SET balance = balance + ? WHERE id = ?').run(returned, accountId(p.wallet, p.who))
    return r.changes === 1
  })()
  // Closed a moment ago by someone else looking at it: that one said so.
  if (!did) return positionById(p.id)!
  const how = { manual: 'closed', rule: 'closed', stop: 'stopped out of', target: 'took profit on', liquidated: 'was liquidated on' }[reason]
  const who = p.who === 'you' ? 'You' : 'Your agent'
  event(p.wallet, p.who === 'you' ? 'close' : 'agent_close', `${who} ${how} ${p.symbol}: ${pnl >= 0 ? '+' : '−'}$${Math.abs(pnl).toFixed(2)}.`, { id: p.id })
  return positionById(p.id)!
}

/** Moves or removes a position's stop loss and take profit. */
/** Adds facts to a position's recorded context (what the agent learns from), keeping what's there. */
export function mergeContext(id: number, patch: Record<string, unknown>) {
  const row = db().prepare('SELECT context FROM positions WHERE id = ?').get(id) as { context: string | null } | undefined
  if (!row) return
  let ctx: Record<string, unknown> = {}
  try {
    ctx = row.context ? (JSON.parse(row.context) as Record<string, unknown>) : {}
  } catch {}
  db().prepare('UPDATE positions SET context = ? WHERE id = ?').run(JSON.stringify({ ...ctx, ...patch }), id)
}

/**
 * One price tick for an open position: records how far it went each way, charges funding for every
 * full hour held, and closes it when liquidation, its stop or its take profit is hit (in that order).
 */
export function tick(p: Position, mark: number, fundingRate: number | null): Position | null {
  if (p.status !== 'open' || !(mark > 0)) return null
  if (hitLiquidation(p.side, p.liq, mark)) return closePosition(p, mark, 'liquidated')
  if (hitStop(p.side, p.stop, mark)) return closePosition(p, mark, 'stop')
  if (hitTarget(p.side, p.target, mark)) return closePosition(p, mark, 'target')
  const t = now()
  const hours = Math.floor((t - p.funded_at) / 3600)
  const hi = Math.max(p.hi, mark)
  const lo = Math.min(p.lo, mark)
  if (hours >= 1) {
    const rate = fundingRate ?? TOKEN_FUNDING
    const paid = fundingFor(p.side, p.qty, mark, rate) * hours
    db().prepare('UPDATE positions SET funding = funding + ?, funded_at = funded_at + ?, hi = ?, lo = ? WHERE id = ?').run(paid, hours * 3600, hi, lo, p.id)
  } else if (hi !== p.hi || lo !== p.lo) {
    db().prepare('UPDATE positions SET hi = ?, lo = ? WHERE id = ?').run(hi, lo, p.id)
  }
  return null
}

export function saveNote(id: number, note: unknown) {
  db().prepare('UPDATE positions SET note = ? WHERE id = ?').run(JSON.stringify(note), id)
}

/** When its newest loss closed, one its own rule closed only if that's waited after too (lib/agent/own.ts, onlyStops); null without one. A win on another pair since doesn't end the wait. */
export function lastLoss(wallet: string, who: Who, ruled: boolean): number | null {
  const r = db().prepare(`SELECT closed_at FROM positions WHERE wallet = ? AND who = ? AND status = 'closed' AND pnl < 0${ruled ? '' : " AND reason != 'rule'"} ORDER BY closed_at DESC LIMIT 1`).get(wallet, who) as { closed_at: number } | undefined
  return r?.closed_at ?? null
}

/** The trade before this one, for spotting revenge trades and size jumps. */
export function lastClosed(wallet: string, who: Who): { closedAt: number; pnl: number; margin: number } | null {
  const r = db().prepare("SELECT closed_at, pnl, margin FROM positions WHERE wallet = ? AND who = ? AND status = 'closed' ORDER BY closed_at DESC LIMIT 1").get(wallet, who) as { closed_at: number; pnl: number; margin: number } | undefined
  return r ? { closedAt: r.closed_at, pnl: r.pnl, margin: r.margin } : null
}

import crypto from 'node:crypto'
import { db, keeps, now } from '@/lib/db'
import type { CoachRule, PublicAgent, PublicAgentCard, PublicOrder, PublicSetting, PublicSide, PublicStrategy, Step, Strand, Strands } from '@/lib/client/agent'
import { modeOf } from '@/lib/live/limits'
import { lastTest } from '@/lib/live/livetestof'
import { ranOf } from '@/lib/live/history'
import { realTrades } from '@/lib/live/realtrades'
import { accountRow, ensure as ensureLive } from '@/lib/live/store'
import { positionsOf, type Position } from '@/lib/practice/book'
import { isGuest } from '@/lib/session'
import { sentences } from '@/lib/client/format'
import { coached, rulesFor } from './coach'
import { climbFor, readinessFor } from './gates'
import { lineTo, onRing } from './path'
import { practiceStrands, practiceWent, strand } from './paths'
import { SWITCHED } from './said'
import type { Strategy } from './learn'
import { leaveFrom, shownTarget, type OwnLeave } from './own'
import { mindOf } from './mind'
import { stepsOf } from './steps'
import { agentOf } from './trader'

/**
 * Your agent in public, only when you choose (the founder's idea: no black box, a track record anyone can
 * read). A short name of your choosing makes its page, /r/<name>: its calls beside your real trades, both
 * real records, its Playbook with where each rule came from, its steps with their times, and its real orders with
 * their stops, fills and results. Your wallet shows only if you choose, and your deposits come with that choice: an
 * amount and a time are enough to find one on Solana, and its transaction names your wallet. What's in your account,
 * what's free in it and what a day may cost you never show, and any other address in its words is taken out. A wallet
 * account only: guests have nothing to vouch for a record.
 */

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS agent_public (
      wallet TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      "on" INTEGER NOT NULL DEFAULT 0,
      show_wallet INTEGER NOT NULL DEFAULT 0,
      on_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS agent_public_newest ON agent_public ("on", on_at);
  `)
  ready = keeps()
}

type Row = { wallet: string; slug: string; on: number; show_wallet: number; on_at: number | null; created_at: number; updated_at: number }

const SITE = () => (process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3100').replace(/\/+$/, '')
const urlOf = (name: string) => `${SITE()}/r/${name}`
const settingOf = (r: Row): PublicSetting => ({ on: r.on === 1, name: r.slug, url: urlOf(r.slug), showWallet: r.show_wallet === 1 })

/** 3 to 24 lower-case letters, digits or dashes, starting and ending with a letter or digit. */
export const NAME = /^[a-z0-9][a-z0-9-]{1,22}[a-z0-9]$/
const RESERVED = new Set(['api', 'admin', 'new', 'me', 'my', 'agent', 'agents', 'account', 'live', 'lab', 'markets', 'market', 'trade', 'settings', 'help', 'about', 'support', 'official', 'team', 'nacvik', 'parallaxpay', 'sage', 'solana', 'pacifica', 'coingecko', 'phoenix', 'solflare', 'phantom', 'backpack', 'claude', 'anthropic', 'null', 'undefined'])

export function publicOf(wallet: string): PublicSetting | null {
  table()
  const r = db().prepare('SELECT * FROM agent_public WHERE wallet = ?').get(wallet) as Row | undefined
  return r ? settingOf(r) : null
}

/** On or off, its name, and whether your wallet shows. The name stays yours while it's off. */
export function setPublic(wallet: string, o: { on: boolean; name?: string; showWallet?: boolean }): PublicSetting {
  if (isGuest(wallet)) throw new Error('Connect your Solana wallet to make your agent public.')
  table()
  const d = db()
  const t = now()
  const had = d.prepare('SELECT * FROM agent_public WHERE wallet = ?').get(wallet) as Row | undefined
  let name = had?.slug ?? null
  if (o.name != null) {
    const want = o.name.trim().toLowerCase()
    if (!NAME.test(want)) throw new Error('A name is 3 to 24 letters, numbers or dashes, with none at the ends.')
    if (RESERVED.has(want)) throw new Error('That name is kept for the app. Try another.')
    name = want
  }
  name ??= `agent-${crypto.randomBytes(4).readUInt32BE(0).toString(36).slice(0, 5)}`
  const show = o.showWallet ?? had?.show_wallet === 1
  try {
    d.prepare(
      `INSERT INTO agent_public (wallet, slug, "on", show_wallet, on_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(wallet) DO UPDATE SET slug = excluded.slug, "on" = excluded."on", show_wallet = excluded.show_wallet,
         on_at = CASE WHEN excluded."on" = 1 AND agent_public."on" = 0 THEN excluded.on_at ELSE agent_public.on_at END, updated_at = excluded.updated_at`,
    ).run(wallet, name, o.on ? 1 : 0, show ? 1 : 0, o.on ? t : null, t, t)
  } catch (e) {
    if (e instanceof Error && /UNIQUE constraint failed: agent_public\.slug/.test(e.message)) throw new Error('That name is taken. Try another.')
    throw e
  }
  return publicOf(wallet) as PublicSetting
}

// ---- what the page shows ----

const cents = (n: number) => Math.round(n * 100) / 100
const ADDRESS = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g
/** A Solana transaction signature: Solscan shows the wallet that sent it. */
const SIGNATURE = /\b[1-9A-HJ-NP-Za-km-z]{80,90}\b/g
const HEX = /\b0x[0-9a-fA-F]{8,}\b/g
const GUEST_ID = /\bguest_[0-9a-f]{6,}\b/g
/** Its words with any wallet, key, transaction or guest id taken out. */
export const scrub = (s: string, wallet: string) => (wallet ? s.split(wallet).join('…') : s).replace(SIGNATURE, '…').replace(ADDRESS, '…').replace(HEX, '…').replace(GUEST_ID, '…')

/**
 * A sentence with a number on its trader's account: what's in it, what's free, or what a trade or a day may cost them.
 * What a trade used and made is the record; put beside a share of the account, it would say the rest.
 */
const ACCOUNT = /\b(?:balance|equity|accounts?|available|buying power|free (?:USDC|margin|collateral)|USDC free|da(?:y|ily)[- ](?:stop|loss|limit)|today[’']s (?:p&l|pnl|loss|result)|your limits?)\b|\$[\d.,]+ (?:is )?free\b|\byour \$[\d.,]+ a trade\b/i
export const onAccount = (s: string) => sentences(s).some(x => ACCOUNT.test(x) && /\d|\bhalf\b|\bthird\b|\bquarter\b/i.test(x))
/** Its words as anyone may read them: without those sentences, and without any address. Null when nothing is left. */
export const openly = (s: string | null | undefined, wallet: string): string | null => sentences(scrub(s ?? '', wallet)).filter(x => !onAccount(x)).join(' ').trim() || null

function sideOf(ps: Position[]): PublicSide {
  const closed = ps.filter(p => p.status === 'closed' && p.pnl != null && p.closed_at != null).sort((a, b) => (a.closed_at as number) - (b.closed_at as number) || a.id - b.id)
  let run = 0
  const curve = closed.map(p => ({ at: p.closed_at as number, pnl: cents((run += p.pnl as number)) }))
  const pnls = closed.map(p => p.pnl as number)
  return {
    trades: closed.length,
    wins: pnls.filter(x => x > 0).length,
    pnl: cents(run),
    best: pnls.length ? cents(Math.max(...pnls)) : null,
    worst: pnls.length ? cents(Math.min(...pnls)) : null,
    curve: curve.slice(-200),
  }
}

const brief = (s: PublicSide) => ({ trades: s.trades, wins: s.wins, pnl: s.pnl })

type OrderRow = { order_id: number; who: string; symbol: string; side: string; notional: number; leverage: number; stop: string | null; target: string | null; fill: number | null; exit: number | null; pnl: number | null; close_reason: string | null; closed_at: number | null; why: string | null; test_id: number | null; leave_by: string | null; at: number }

function ordersOf(wallet: string, limit: number): OrderRow[] {
  ensureLive()
  return db()
    .prepare(
      "SELECT order_id, who, symbol, side, notional, leverage, stop, target, fill, exit, pnl, close_reason, closed_at, why, test_id, leave_by, at FROM live_orders WHERE wallet = ? AND reduce_only = 0 AND order_id IS NOT NULL AND COALESCE(close_reason, '') != 'unfilled' ORDER BY at DESC, id DESC LIMIT ?",
    )
    .all(wallet, limit) as OrderRow[]
}

/** One side's closed real orders, oldest first, with the running result after each close. */
function realOf(rows: OrderRow[], who: 'you' | 'agent'): PublicSide {
  const closed = rows.filter(r => r.who === who && r.pnl != null).sort((a, b) => (a.closed_at ?? a.at) - (b.closed_at ?? b.at))
  let run = 0
  const curve = closed.map(r => ({ at: r.closed_at ?? r.at, pnl: cents((run += r.pnl as number)) }))
  const pnls = closed.map(r => r.pnl as number)
  return {
    trades: closed.length,
    wins: pnls.filter(x => x > 0).length,
    pnl: cents(run),
    best: pnls.length ? cents(Math.max(...pnls)) : null,
    worst: pnls.length ? cents(Math.min(...pnls)) : null,
    curve: curve.slice(-200),
  }
}

/** The orders that are over, oldest first, as strands: each with its own path once its candles were read, else where it filled and where it ended. */
function strandsOfOrders(wallet: string, rows: OrderRow[], who: 'you' | 'agent'): Strand[] {
  const over = rows.filter(o => o.who === who && o.fill != null && o.exit != null && o.pnl != null).reverse()
  const keys = over.length ? new Map(realTrades(wallet).flatMap(t => t.openOrders.map(id => [id, t.key] as const))) : null
  return over.map(o => {
    const side = o.side === 'short' ? 'short' : 'long'
    return { symbol: o.symbol, side, at: o.closed_at ?? o.at, pnl: cents(o.pnl!), path: ranOf(keys?.get(Number(o.order_id)) ?? '')?.path ?? lineTo({ side, entry: o.fill!, exit: o.exit!, stop: num(o.stop) }) }
  })
}

const num = (s: string | null) => (s == null || s === '' || !Number.isFinite(Number(s)) ? null : Number(s))

/** One of its practice trades, as a real order is shown: no money was in it, and its prices are the ones it practised on. */
function practiceOrder(p: Position, wallet: string): PublicOrder {
  let c: { why?: unknown; leave?: OwnLeave } | null = null
  try {
    c = p.context ? JSON.parse(p.context) : null
  } catch {}
  const why = c?.why
  return {
    who: 'agent',
    symbol: p.symbol,
    side: p.side,
    marginUsd: cents(p.margin),
    leverage: p.leverage,
    stop: p.stop,
    target: shownTarget(c?.leave, p.entry, p.target),
    fill: p.entry,
    exit: p.exit,
    pnl: p.pnl == null ? null : cents(p.pnl),
    how: p.reason,
    why: typeof why === 'string' ? openly(why, wallet) : null,
    at: p.opened_at,
    closedAt: p.closed_at,
  }
}

/** A strategy as anyone may see it: its numbers and its lines, but for its share of the account. Field by field, so nothing added to one later shows by itself; never its headline (see PublicStrategy). */
export function publicStrategy(s: Strategy, wallet = ''): PublicStrategy {
  const { markets, only, sides, withTrendOnly, entry, rsi, rangeH, own, maxMove1h, leverage, stopPct, targetPct, cooldownMin, anyLoss, maxPerDay, by } = s
  const lines = s.lines
    ?.filter(l => !onAccount(l.text))
    .map(l => {
      const why = openly(l.why, wallet)
      return { key: l.key, text: scrub(l.text, wallet), ...(why ? { why } : {}), ...(l.impact != null ? { impact: l.impact } : {}), ...(l.from ? { from: l.from } : {}) }
    })
  return { markets, only, sides, withTrendOnly, entry, rsi, rangeH, own, maxMove1h, leverage, stopPct, targetPct, cooldownMin, anyLoss, maxPerDay, by, lines }
}

/** The newest `n` of a ring, each path with at most `points` of its points. */
export function small(ring: Strands, n = 40, points = 12): Strands {
  const from = [...ring.you, ...ring.agent, ...ring.real].map(s => s.at).sort((a, b) => b - a)[n - 1] ?? -Infinity
  const thin = (path: number[]) => (path.length <= points ? path : Array.from({ length: points }, (_, i) => path[Math.round((i * (path.length - 1)) / (points - 1))]))
  const of = (list: Strand[]) => list.filter(s => s.at >= from).map(s => ({ ...s, path: thin(s.path) }))
  return { you: of(ring.you), agent: of(ring.agent), real: of(ring.real) }
}

function rowByName(name: unknown): Row | null {
  if (typeof name !== 'string') return null
  const want = name.trim().toLowerCase()
  if (!NAME.test(want)) return null
  table()
  const r = db().prepare('SELECT * FROM agent_public WHERE slug = ? AND "on" = 1').get(want) as Row | undefined
  return r ?? null
}

/**
 * A public agent's page, or null when there's no public agent by that name (or it's switched off, or the
 * name couldn't be one). Read-only and server-side: the /r page's server component calls it directly, and
 * GET /api/r/<name> answers with it.
 */
export function publicAgent(name: string): PublicAgent | null {
  const r = rowByName(name)
  if (!r) return null
  const wallet = r.wallet
  const show = r.show_wallet === 1
  const a = agentOf(wallet)
  const strategy = a?.learned?.strategy ?? null
  const orders = ordersOf(wallet, 200)
  const climb = climbFor(wallet)
  const practice = practiceWent(wallet)
  const test = lastTest(wallet)
  // The marked ones aren't read at all; one from before there was a mark, or that puts it in its own words, is left out here.
  const steps: Step[] = stepsOf(wallet, { limit: 90, anyone: true })
    .filter(s => !onAccount(s.text))
    .slice(0, 60)
    .map(s => ({
      id: s.id,
      at: s.at,
      account: s.account,
      job: s.job,
      text: scrub(s.text, wallet),
      ...(s.money != null ? { money: s.money } : {}),
      ...(s.skipped ? { skipped: true } : {}),
      ...(s.by ? { by: s.by } : {}),
      ...(s.ref?.symbol ? { ref: { symbol: s.ref.symbol } } : {}),
    }))
  ensureLive()
  // Only with the wallet: what went in and when finds the transfer on Solana, and with it who sent it.
  const deposits = !show
    ? []
    : (db().prepare("SELECT amount, tx, at FROM live_activity WHERE wallet = ? AND kind = 'deposit' AND status = 'done' ORDER BY at DESC LIMIT 50").all(wallet) as { amount: number; tx: string | null; at: number }[]).map(x => ({ amount: cents(x.amount), at: x.at, tx: x.tx }))
  return {
    name: r.slug,
    url: urlOf(r.slug),
    wallet: show ? wallet : null,
    publicSince: r.on_at ?? r.updated_at,
    agent: {
      status: a?.status ?? 'learning',
      mode: modeOf(accountRow(wallet)?.status),
      ready: readinessFor(wallet).ready,
      startedAt: a?.started_at ?? null,
      ...lineOf(wallet, strategy),
    },
    test: test && (test.endedAt == null || test.trades) ? { running: test.endedAt == null, startedAt: test.startedAt, trades: test.trades, open: test.open, closed: test.closed, wins: test.wins, pnl: test.pnl } : null,
    calls: sideOf(positionsOf(wallet, 'agent', 'closed', 500)),
    real: { agent: realOf(orders, 'agent'), you: realOf(orders, 'you') },
    // The orders this page already lists, and its practice: a path says no more than public candles and those orders do.
    ring: { you: strandsOfOrders(wallet, orders, 'you'), agent: practice.map(x => strand(x.p, x.path)), real: strandsOfOrders(wallet, orders, 'agent') },
    climb: { ...climb, steps: climb.steps.map(s => s.pot) },
    practice: practice.map(x => practiceOrder(x.p, wallet)),
    strategy: strategy ? publicStrategy(coached(wallet, strategy, 'practice').strategy, wallet) : null,
    playbook: rulesOf(wallet, strategy, a?.updated_at ?? 0)
      .filter(x => !onAccount(x.text))
      .map(x => ({ ...x, text: scrub(x.text, wallet), why: openly(x.why, wallet) ?? '' })),
    steps,
    orders: orders.map(
      (o): PublicOrder => ({
        who: o.who === 'you' ? 'you' : 'agent',
        symbol: o.symbol,
        side: o.side === 'short' ? 'short' : 'long',
        marginUsd: cents(o.notional / Math.max(1, o.leverage)),
        leverage: o.leverage,
        stop: num(o.stop),
        target: shownTarget(leaveFrom(o.leave_by), o.fill ?? 0, num(o.target)),
        fill: o.fill,
        exit: o.exit,
        pnl: o.pnl == null ? null : cents(o.pnl),
        how: o.close_reason,
        why: openly(o.why, wallet),
        ...(o.test_id != null ? { test: true } : {}),
        at: o.at,
        closedAt: o.closed_at,
      }),
    ),
    deposits,
  }
}

/**
 * The rules it trades by. A strategy its trader gave it in words shows whole, as it trades it now (an edit or a rule of
 * theirs laid over it): our own code wrote every line of it from the numbers (lib/agent/taught.ts), so nothing they
 * typed shows here.
 */
function rulesOf(wallet: string, s: Strategy | null, at: number): CoachRule[] {
  const kept = rulesFor(wallet, s, at)
  if (s?.by !== 'you') return kept
  const keys = new Set(kept.map(r => r.key))
  const lines = (coached(wallet, s, 'practice').strategy.lines ?? []).filter(l => !keys.has(SWITCHED[l.key] ?? '')).map((l): CoachRule => ({ key: l.key, text: l.text, why: l.why ?? '', source: 'trades', at, active: true, ...(l.from ? { from: l.from } : {}) }))
  return [...lines, ...kept]
}

/**
 * Its strategy in one line, while that's still how it goes in (./lines.ts). One its trader gave it in words shows as its
 * first rule, which our own code wrote: what someone typed never shows on a public page.
 */
function lineOf(wallet: string, s: Strategy | null): { headline: string | null; by: PublicAgent['agent']['by'] } {
  if (!s) return { headline: null, by: null }
  const { rules, headline } = coached(wallet, s, 'practice').strategy
  if (s.by === 'you') return { headline: rules[0] ?? null, by: 'you' }
  return { headline: openly(headline, wallet), by: s.by ?? (mindOf(wallet) ? 'claude' : 'rules') }
}

/** The newest public agents, for strangers: "See a real agent at work". */
export function publicAgents(limit = 20): PublicAgentCard[] {
  table()
  const rows = db().prepare('SELECT * FROM agent_public WHERE "on" = 1 ORDER BY COALESCE(on_at, updated_at) DESC LIMIT ?').all(Math.min(50, Math.max(1, limit))) as Row[]
  return rows.map(r => {
    const orders = ordersOf(r.wallet, 500)
    const { steps, pot, need } = climbFor(r.wallet)
    const strategy = agentOf(r.wallet)?.learned?.strategy ?? null
    return {
      name: r.slug,
      url: urlOf(r.slug),
      publicSince: r.on_at ?? r.updated_at,
      headline: lineOf(r.wallet, strategy).headline,
      calls: brief(sideOf(positionsOf(r.wallet, 'agent', 'closed', 500))),
      real: { agent: brief(realOf(orders, 'agent')), you: brief(realOf(orders, 'you')) },
      ready: readinessFor(r.wallet).ready,
      mode: modeOf(accountRow(r.wallet)?.status),
      climb: { pot, need },
      ring: small({ you: strandsOfOrders(r.wallet, orders, 'you'), agent: onRing(practiceStrands(r.wallet), steps.length, strategy != null), real: strandsOfOrders(r.wallet, orders, 'agent') }),
    }
  })
}

/** Every public agent's name and when it went public, newest first, for the sitemap. Reads no record. */
export function publicNames(limit = 1000): { name: string; since: number }[] {
  table()
  return db()
    .prepare('SELECT slug AS name, COALESCE(on_at, updated_at) AS since FROM agent_public WHERE "on" = 1 ORDER BY since DESC LIMIT ?')
    .all(Math.min(5000, Math.max(1, limit))) as { name: string; since: number }[]
}

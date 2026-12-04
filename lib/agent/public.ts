import crypto from 'node:crypto'
import { db, now } from '@/lib/db'
import type { PublicAgent, PublicAgentCard, PublicOrder, PublicSetting, PublicSide, Step } from '@/lib/client/agent'
import { modeOf } from '@/lib/live/limits'
import { accountRow, ensure as ensureLive } from '@/lib/live/store'
import { positionsOf, type Position } from '@/lib/practice/book'
import { isGuest } from '@/lib/session'
import { rulesFor } from './coach'
import { mindOf } from './mind'
import { stepsOf } from './steps'
import { agentOf } from './trader'

/**
 * Your agent in public, only when you choose (the founder's idea: no black box, a track record anyone can
 * read). A short name of your choosing makes its page, /r/<name>: its calls beside your real trades, both
 * real records, its Playbook with where each rule came from, its steps with their times, its real orders with
 * their stops, fills and results, and your deposits. Your wallet shows only if you choose; a deposit's
 * transaction names your wallet on Solscan, so those come with the same choice. Any other address in its
 * words is taken out. A wallet account only: guests have nothing to vouch for a record.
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
  ready = true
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
    if (!NAME.test(want)) throw new Error('A name is 3 to 24 letters, numbers or dashes, like “shariq” or “sol-trend”.')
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
export const scrub = (s: string, wallet: string) => s.split(wallet).join('…').replace(SIGNATURE, '…').replace(ADDRESS, '…').replace(HEX, '…').replace(GUEST_ID, '…')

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

type OrderRow = { who: string; symbol: string; side: string; notional: number; leverage: number; stop: string | null; target: string | null; fill: number | null; exit: number | null; pnl: number | null; close_reason: string | null; closed_at: number | null; why: string | null; at: number }

function ordersOf(wallet: string, limit: number): OrderRow[] {
  ensureLive()
  return db()
    .prepare(
      "SELECT who, symbol, side, notional, leverage, stop, target, fill, exit, pnl, close_reason, closed_at, why, at FROM live_orders WHERE wallet = ? AND reduce_only = 0 AND order_id IS NOT NULL AND COALESCE(close_reason, '') != 'unfilled' ORDER BY at DESC, id DESC LIMIT ?",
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

const num = (s: string | null) => (s == null || s === '' || !Number.isFinite(Number(s)) ? null : Number(s))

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
  const mind = mindOf(wallet)
  const strategy = a?.learned?.strategy ?? null
  const orders = ordersOf(wallet, 200)
  const steps: Step[] = stepsOf(wallet, { limit: 60 }).map(s => ({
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
  const deposits = (db().prepare("SELECT amount, tx, at FROM live_activity WHERE wallet = ? AND kind = 'deposit' AND status = 'done' ORDER BY at DESC LIMIT 50").all(wallet) as { amount: number; tx: string | null; at: number }[]).map(x => ({
    amount: cents(x.amount),
    at: x.at,
    tx: show ? x.tx : null,
  }))
  return {
    name: r.slug,
    url: urlOf(r.slug),
    wallet: show ? wallet : null,
    publicSince: r.on_at ?? r.updated_at,
    agent: {
      status: a?.status ?? 'learning',
      mode: modeOf(accountRow(wallet)?.status),
      startedAt: a?.started_at ?? null,
      headline: mind?.strategy.headline ? scrub(mind.strategy.headline, wallet) : null,
      by: mind ? 'claude' : strategy ? 'rules' : null,
    },
    calls: sideOf(positionsOf(wallet, 'agent', 'closed', 500)),
    real: { agent: realOf(orders, 'agent'), you: realOf(orders, 'you') },
    playbook: rulesFor(wallet, strategy, a?.updated_at ?? 0).map(x => ({ ...x, text: scrub(x.text, wallet), why: scrub(x.why, wallet) })),
    steps,
    orders: orders.map(
      (o): PublicOrder => ({
        who: o.who === 'you' ? 'you' : 'agent',
        symbol: o.symbol,
        side: o.side === 'short' ? 'short' : 'long',
        marginUsd: cents(o.notional / Math.max(1, o.leverage)),
        leverage: o.leverage,
        stop: num(o.stop),
        target: num(o.target),
        fill: o.fill,
        exit: o.exit,
        pnl: o.pnl == null ? null : cents(o.pnl),
        how: o.close_reason,
        why: o.why ? scrub(o.why, wallet) : null,
        at: o.at,
        closedAt: o.closed_at,
      }),
    ),
    deposits,
  }
}

/** The newest public agents, for strangers: "See a real agent at work". */
export function publicAgents(limit = 20): PublicAgentCard[] {
  table()
  const rows = db().prepare('SELECT * FROM agent_public WHERE "on" = 1 ORDER BY COALESCE(on_at, updated_at) DESC LIMIT ?').all(Math.min(50, Math.max(1, limit))) as Row[]
  return rows.map(r => {
    const mind = mindOf(r.wallet)
    const orders = ordersOf(r.wallet, 500)
    return {
      name: r.slug,
      url: urlOf(r.slug),
      publicSince: r.on_at ?? r.updated_at,
      headline: mind?.strategy.headline ? scrub(mind.strategy.headline, r.wallet) : null,
      calls: brief(sideOf(positionsOf(r.wallet, 'agent', 'closed', 500))),
      real: { agent: brief(realOf(orders, 'agent')), you: brief(realOf(orders, 'you')) },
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

import crypto from 'node:crypto'
import type { PublicStrategy, Strand, Strands } from '@/lib/client/agent'
import { db, event, now } from '@/lib/db'
import { lessonsOf } from '@/lib/live/realtrades'
import { lockAgent } from '@/lib/live/livetestof'
import { ensure as ensureLive } from '@/lib/live/store'
import { BECAUSE, type Because } from '@/lib/practice/draft'
import { isGuest } from '@/lib/session'
import { dropChange } from './change'
import { coached } from './coach'
import { dropInherited, ensureInherit, inheritRow, inheritedOf, setKeep, snapshotById, tradesBy, type Inherited, type Keep, type PassTrade, type Snapshot } from './inherit'
import { learn, type Learned } from './learn'
import { climbFor } from './gates'
import { lineTo } from './path'
import { strandsOf, yourPaths } from './paths'
import { onAccount, publicOf, publicStrategy, setPublic } from './public'
import { step } from './steps'
import { forgetVerdicts } from './verdict'

/**
 * Passing your agent on: a link for one person you choose (a child, a student), made from a dated snapshot of
 * your agent's skill. They connect their own wallet and accept; their agent then trades by your strategy and
 * learns from your trades, and earns every step again on their account (lib/agent/inherit.ts). Each link works
 * once and can be taken back until it is used. Your wallet never shows.
 */

/** Links waiting to be used, per person: enough for a family or a class, not a broadcast. */
export const OPEN_PASSES = 10

const CODE = /^[A-Za-z0-9_-]{12}$/
export const isCode = (c: unknown): c is string => typeof c === 'string' && CODE.test(c)

const SITE = () => (process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3100').replace(/\/+$/, '')
export const passUrl = (code: string) => `${SITE()}/pass/${code}`

const dayOf = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

type AgentLearned = { learned: Learned | null }
function learnedOf(wallet: string): Learned | null {
  const r = db().prepare('SELECT learned FROM agents WHERE wallet = ?').get(wallet) as { learned: string | null } | undefined
  try {
    return r?.learned ? (JSON.parse(r.learned) as AgentLearned['learned']) : null
  } catch {
    return null
  }
}

const ctxOf = (raw: unknown): Record<string, unknown> => {
  try {
    const o = typeof raw === 'string' ? JSON.parse(raw) : raw
    return o && typeof o === 'object' ? (o as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

type Lesson = ReturnType<typeof lessonsOf>[number]
/** One closed real trade as it passes on: prices, result, size and why it was made. Never the wallet. */
function passTradeOf(p: Lesson): PassTrade {
  // The context it opened with: why you went in, and whether it was at a level, with the trend, after a run.
  const c = ctxOf(p.context)
  const flag = (k: string) => (typeof c[k] === 'boolean' ? (c[k] as boolean) : null)
  const because = typeof c.because === 'string' && (BECAUSE as readonly string[]).includes(c.because) ? (c.because as Because) : null
  return {
    symbol: p.symbol,
    side: p.side,
    entry: p.entry,
    exit: p.exit!,
    stop: p.stop,
    target: p.target,
    opened_at: p.opened_at,
    closed_at: p.closed_at!,
    pnl: p.pnl!,
    reason: p.reason,
    leverage: p.leverage,
    margin: p.margin,
    size: p.size,
    because,
    atLevel: flag('atLevel'),
    withTrend: flag('withTrend'),
    chased: flag('chased'),
  }
}
const closedOf = (lessons: Lesson[]) => lessons.filter(p => p.exit != null && p.closed_at != null && p.pnl != null)

/** Takes the dated snapshot a link carries: the strategy as it trades on your account, the record, and the trades. */
function takeSnapshot(wallet: string, name: string): Snapshot {
  ensureInherit()
  const learned = learnedOf(wallet)
  // Only your own skill passes on: an agent that was itself passed on keeps its teacher's name, not yours.
  if (!learned?.strategy || learned.inherited?.keep === 'theirs') throw new Error('Your agent passes on once it has a strategy of yours: from your trades, or in your own words.')
  const own = coached(wallet, learned.strategy, 'real').strategy
  // One you gave it in words passes on as its rules, never as what you typed: its first rule is its one line.
  const strategy = own.by === 'you' ? { ...own, headline: own.rules[0] } : own
  const lessons = lessonsOf(wallet)
  const trades: PassTrade[] = closedOf(lessons).slice(0, 60).map(passTradeOf)
  const since = lessons.length ? Math.min(...lessons.map(p => p.opened_at)) : null
  const body: Omit<Snapshot, 'id' | 'name' | 'at'> = {
    strategy,
    record: { trades: learned.trades, wins: learned.wins, pnl: learned.pnl, since },
    best: learned.best.map(f => ({ title: f.title, detail: f.detail, impact: f.impact })),
    mistakes: learned.mistakes.map(f => ({ title: f.title, detail: f.detail, impact: f.impact })),
    trades,
  }
  body.ring = strandsOf(wallet)
  const climb = climbFor(wallet)
  body.climb = { ...climb, steps: climb.steps.map(s => s.pot) }
  const at = now()
  const id = Number(db().prepare('INSERT INTO agent_snapshots (wallet, name, at, body) VALUES (?, ?, ?, ?)').run(wallet, name, at, JSON.stringify(body)).lastInsertRowid)
  return { ...body, id, name, at }
}

export type PassOut = { code: string; url: string; madeAt: number; usedAt: number | null; revokedAt: number | null; name: string; trades: number; follow: boolean }

/** Makes a link that passes your agent on to one person. It needs a name: your agent's public name, or one you give it now (it stays private). */
export function makePass(wallet: string, name?: string, follow = false): PassOut {
  if (isGuest(wallet)) throw new Error('Connect your Solana wallet to pass your agent on.')
  ensureInherit()
  const open = (db().prepare('SELECT COUNT(*) AS n FROM agent_passes WHERE wallet = ? AND used_at IS NULL AND revoked_at IS NULL').get(wallet) as { n: number }).n
  if (open >= OPEN_PASSES) throw new Error(`${OPEN_PASSES} links are waiting to be used. Take one back first.`)
  const pub = publicOf(wallet)
  const named = pub?.name ?? (name ? setPublic(wallet, { on: false, name: name.trim().toLowerCase() }).name : null)
  if (!named) throw new Error('Give your agent a name first. It shows as whose agent this came from.')
  const snap = takeSnapshot(wallet, named)
  const code = crypto.randomBytes(9).toString('base64url')
  const t = now()
  db().prepare('INSERT INTO agent_passes (code, snapshot, wallet, made_at, follow) VALUES (?, ?, ?, ?, ?)').run(code, snap.id, wallet, t, follow ? 1 : 0)
  return { code, url: passUrl(code), madeAt: t, usedAt: null, revokedAt: null, name: named, trades: snap.record.trades, follow }
}

type PassRow = { code: string; snapshot: number; wallet: string; made_at: number; used_by: string | null; used_at: number | null; revoked_at: number | null; follow: number }

export function passesOf(wallet: string): PassOut[] {
  ensureInherit()
  const rows = db().prepare('SELECT * FROM agent_passes WHERE wallet = ? ORDER BY made_at DESC LIMIT 30').all(wallet) as PassRow[]
  return rows.map(r => {
    const s = snapshotById(r.snapshot)
    return { code: r.code, url: passUrl(r.code), madeAt: r.made_at, usedAt: r.used_at, revokedAt: r.revoked_at, name: s?.name ?? '', trades: s?.record.trades ?? 0, follow: r.follow === 1 }
  })
}

/** Shares, or stops sharing, your later trades with the person a link is for. A link taken back shares nothing. */
export function setFollow(wallet: string, code: string, on: boolean): boolean {
  ensureInherit()
  return db().prepare('UPDATE agent_passes SET follow = ? WHERE code = ? AND wallet = ? AND revoked_at IS NULL').run(on ? 1 : 0, code, wallet).changes > 0
}

/**
 * The trades its teacher closed after the snapshot, newest first, while the teacher shares them on the link this
 * skill came from. Empty when they don't, when the link was taken back, or when the skill was dropped.
 */
export function laterTradesOf(wallet: string): PassTrade[] {
  ensureInherit()
  const r = db().prepare('SELECT code, snapshot FROM agent_inherits WHERE wallet = ?').get(wallet) as { code: string | null; snapshot: number } | undefined
  if (!r?.code) return []
  const p = db().prepare('SELECT * FROM agent_passes WHERE code = ?').get(r.code) as PassRow | undefined
  const s = snapshotById(r.snapshot)
  if (!p || !s || p.follow !== 1 || p.revoked_at || p.used_by !== wallet) return []
  const paths = yourPaths(p.wallet)
  return closedOf(lessonsOf(p.wallet))
    .filter(t => t.opened_at > s.at)
    .sort((a, b) => b.closed_at! - a.closed_at!)
    .slice(0, 60)
    .map(t => ({ ...passTradeOf(t), path: paths.get(t.id) }))
}
/** The trades the link itself carried, newest first, each as it went. */
export function carriedBy(s: Snapshot): PassTrade[] {
  const key = (symbol: string, side: string, closed: number) => `${symbol} ${side} ${closed}`
  const paths = new Map((s.ring?.you ?? []).map(q => [key(q.symbol, q.side, q.at), q.path]))
  return s.trades.map(t => ({ ...t, path: paths.get(key(t.symbol, t.side, t.closed_at)) }))
}
/** Whether the teacher shares their later trades with you, on the link your agent's skill came from. */
export function followsOf(wallet: string): boolean {
  ensureInherit()
  const r = db().prepare('SELECT p.follow, p.revoked_at, p.used_by FROM agent_inherits i JOIN agent_passes p ON p.code = i.code WHERE i.wallet = ?').get(wallet) as { follow: number; revoked_at: number | null; used_by: string | null } | undefined
  return Boolean(r && r.follow === 1 && !r.revoked_at && r.used_by === wallet)
}

/** Takes a link back while it is unused. A used link stays used: the skill already passed on. */
export function revokePass(wallet: string, code: string): boolean {
  ensureInherit()
  return db().prepare('UPDATE agent_passes SET revoked_at = ? WHERE code = ? AND wallet = ? AND used_at IS NULL AND revoked_at IS NULL').run(now(), code, wallet).changes > 0
}

/** A link its maker took back: whose it was, and nothing of what it carried. */
export type PassGone = { status: 'revoked'; name: string }
/** What a link shows before it is accepted: the skill and its record, never the wallet. */
export type PassInfo = {
  status: 'open' | 'used'
  name: string
  at: number
  record: Snapshot['record']
  headline: string | null
  rules: { text: string; impact: number | null }[]
  /** The numbers it carries, with its lines. */
  strategy: PublicStrategy
  best: Snapshot['best']
  mistakes: Snapshot['mistakes']
  lessons: number
  /** Its maker shares the trades they close after it, as more lessons. */
  follow: boolean
  /** Its ring and its climb, as they were the day it was passed on. A link made before 23 Dec has its trades alone. */
  ring: Strands
  climb: Snapshot['climb'] | null
}

export function passInfo(code: string): PassInfo | PassGone | null {
  if (!isCode(code)) return null
  ensureInherit()
  const r = db().prepare('SELECT * FROM agent_passes WHERE code = ?').get(code) as PassRow | undefined
  const s = r ? snapshotById(r.snapshot) : null
  if (!r || !s) return null
  if (r.revoked_at) return { status: 'revoked', name: s.name }
  const rules = (s.strategy.lines?.length ? s.strategy.lines.map(l => ({ text: l.text, impact: l.impact ?? null })) : s.strategy.rules.map(text => ({ text, impact: null }))).filter(x => !onAccount(x.text))
  return {
    status: r.used_at ? 'used' : 'open',
    name: s.name,
    at: s.at,
    record: s.record,
    // A strategy given in words passes on as its rules, never as what was typed.
    headline: s.strategy.by === 'you' ? `${s.name} gave it this strategy in their own words.` : (s.strategy.headline ?? null),
    rules,
    strategy: publicStrategy(s.strategy),
    best: s.best,
    mistakes: s.mistakes,
    lessons: s.trades.length,
    follow: r.follow === 1,
    ring: s.ring ?? { you: s.trades.map((t): Strand => ({ symbol: t.symbol, side: t.side, at: t.closed_at, pnl: Math.round(t.pnl * 100) / 100, path: lineTo(t) })).reverse(), agent: [], real: [] },
    climb: s.climb ?? null,
  }
}

/**
 * Accepts a link: your agent takes the skill it carries. Any skill passed on to you before is replaced; your
 * own trades and record stay. If your agent was unlocked, it is locked again: it practises the new strategy and
 * says it's ready on your account before it trades your money (lib/agent/readiness.ts). Relearn afterwards
 * (lib/agent/trader.ts relearn) so the strategy is in force.
 */
export function acceptPass(wallet: string, code: string): Inherited {
  if (isGuest(wallet)) throw new Error('Connect your Solana wallet to take this agent’s strategy.')
  if (!isCode(code)) throw new Error('That link isn’t right. Ask for a new one.')
  ensureInherit()
  const d = db()
  const r = d.prepare('SELECT * FROM agent_passes WHERE code = ?').get(code) as PassRow | undefined
  if (!r) throw new Error('That link isn’t right. Ask for a new one.')
  if (r.wallet === wallet) throw new Error('That’s your own agent. Send the link to the person you made it for.')
  if (r.revoked_at) throw new Error('This link was taken back.')
  if (r.used_at) throw new Error(r.used_by === wallet ? 'You already took this one.' : 'This link was already used. Ask for a new one.')
  const s = snapshotById(r.snapshot)
  if (!s) throw new Error('That link isn’t right. Ask for a new one.')
  ensureLive()
  let wasUnlocked = false
  d.transaction(() => {
    const used = d.prepare('UPDATE agent_passes SET used_by = ?, used_at = ? WHERE code = ? AND used_at IS NULL AND revoked_at IS NULL').run(wallet, now(), code)
    if (used.changes !== 1) throw new Error('This link was already used. Ask for a new one.')
    inheritRow(wallet, s.id, code)
    // An edit of yours was made to your last strategy, never to this one.
    dropChange(wallet)
    wasUnlocked = lockAgent(wallet, now())
  })()
  forgetVerdicts(wallet)
  const text = `I start from ${s.name}’s strategy, from ${plural(s.record.trades, 'trade')} as of ${dayOf(s.at)}. I practise it with practice money on live prices, and I tell you when I’m ready on your account.${wasUnlocked ? ' Until then I trade none of your money.' : ''}`
  event(wallet, 'agent_inherit', text)
  step(wallet, 'practice', 'learn', text, { key: `inherit:${code}` })
  return inheritedOf(wallet)!
}

/**
 * Whose strategy it trades by from now: the one passed on to you, the one from your own trades, or the passed-on one
 * let go for good. When that puts another strategy in use, its practice counts from here (lib/agent/inherit.ts), an edit
 * made to the last one goes, and your money waits until it's ready on this one. Relearn afterwards (lib/agent/trader.ts).
 */
export function chooseInherited(wallet: string, to: Keep | 'drop'): { moved: boolean; locked: boolean } {
  ensureInherit()
  ensureLive()
  const name = inheritedOf(wallet)?.name
  const t = now()
  // Letting a passed-on one go before your trades write your own leaves it learning; choosing yours waits for them.
  const own = learn(lessonsOf(wallet))
  if (to === 'mine' && !own.strategy) throw new Error(`Your agent writes your own strategy after ${own.needed} more of your trades. Until then it trades by the strategy passed on to you.`)
  const r = db()
    .transaction(() => {
      const was = tradesBy(wallet)
      if (to === 'drop') dropInherited(wallet)
      else setKeep(wallet, to)
      if (tradesBy(wallet) === was) return { moved: false, locked: false }
      dropChange(wallet)
      return { moved: true, locked: lockAgent(wallet, t) }
    })
    .immediate()
  if (!r.moved) return r
  forgetVerdicts(wallet)
  const next = to === 'theirs' ? `Back to ${name}’s strategy. I practise it again.` : own.strategy ? 'Back to the strategy from your trades. I practise it again.' : `I learn your strategy from your trades. Until I have five of them, I practise the basics.`
  step(wallet, 'practice', 'learn', `${next}${r.locked ? ' Until I’m ready on it I trade none of your money.' : ''}`, { key: `keep:${to}:${t}` })
  return r
}

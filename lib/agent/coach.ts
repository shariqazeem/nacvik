import { db, now } from '@/lib/db'
import { pct } from '@/lib/client/format'
import { REAL_LIMITS } from '@/lib/live/limits'
import { positionsOf } from '@/lib/practice/book'
import { learn, type Strategy } from './learn'
import { AGENT_LIMITS, MIN_PRACTICE_MARGIN } from './limits'
import { money, type Account } from './steps'

/**
 * Coaching: the rules you give your agent. A correction on a proposal (too big, too much leverage, wait for
 * the trend) writes a rule; the strategy's own rules come from your trades. Every rule can be switched off
 * except the stop, and every rule is laid over the strategy for practice and for real money, clamped by the
 * server to that account's limits (5× in practice; $25 and 3× with real money). A rule only ever makes the
 * agent more careful than its limits, never less.
 */

export type RuleKey = 'size' | 'leverage' | 'trend' | 'wait-after-loss' | 'stop'
const KEYS: readonly RuleKey[] = ['size', 'leverage', 'trend', 'wait-after-loss', 'stop']
export type CoachRule = { key: string; text: string; why: string; source: 'trades' | 'correction'; at: number; active: boolean; impact?: number; locked?: boolean }

type Row = { wallet: string; key: RuleKey; source: 'trades' | 'correction'; value: number | null; text: string | null; active: number; account: string | null; at: number }

let ready = false
function table() {
  if (ready) return
  db().exec(
    'CREATE TABLE IF NOT EXISTS coach_rules (wallet TEXT NOT NULL, key TEXT NOT NULL, source TEXT NOT NULL, value REAL, text TEXT, active INTEGER NOT NULL DEFAULT 1, account TEXT, at INTEGER NOT NULL, PRIMARY KEY (wallet, key, source))',
  )
  ready = true
}

const rowsOf = (wallet: string) => {
  table()
  return db().prepare('SELECT * FROM coach_rules WHERE wallet = ? ORDER BY at DESC').all(wallet) as Row[]
}

const waitText = (min: number) => `After a loss, wait ${min === 60 ? 'an hour' : min > 60 && min % 60 === 0 ? `${min / 60} hours` : `${min} minutes`}.`

function correctionText(key: RuleKey, value: number): string {
  if (key === 'size') return `${money(value)} a trade.`
  if (key === 'leverage') return `${value}× at most.`
  if (key === 'wait-after-loss') return waitText(value)
  return 'Only with the 1-hour trend.'
}

function when(at: number, t = now()): string {
  const day = (s: number) => Math.floor(s / 86_400)
  if (day(at) === day(t)) return 'today'
  if (day(at) === day(t) - 1) return 'yesterday'
  return `on ${new Date(at * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`
}

/** A correction's value, inside the agent's limits. */
function clampValue(key: RuleKey, value: number): number {
  if (key === 'size') return Math.max(MIN_PRACTICE_MARGIN, Math.min(100_000, Math.round(value * 100) / 100))
  if (key === 'leverage') return Math.max(1, Math.min(AGENT_LIMITS.maxLeverage, Math.floor(value)))
  if (key === 'wait-after-loss') return Math.max(AGENT_LIMITS.cooldownMin[0], Math.min(AGENT_LIMITS.cooldownMin[1], Math.round(value)))
  return 1
}

const correctionOut = (r: Row): CoachRule => ({ key: r.key, text: r.text ?? correctionText(r.key, r.value ?? 1), why: `From your correction, ${when(r.at)}.`, source: 'correction', at: r.at, active: Boolean(r.active) })

/** Your correction becomes a rule (replacing an earlier one of the same kind), switched on. */
export function correct(wallet: string, key: Exclude<RuleKey, 'stop'>, value: number, account: Account): CoachRule {
  table()
  const v = clampValue(key, value)
  const t = now()
  db()
    .prepare(
      "INSERT INTO coach_rules (wallet, key, source, value, text, active, account, at) VALUES (?, ?, 'correction', ?, ?, 1, ?, ?) ON CONFLICT(wallet, key, source) DO UPDATE SET value = excluded.value, text = excluded.text, active = 1, account = excluded.account, at = excluded.at",
    )
    .run(wallet, key, v, correctionText(key, v), account, t)
  return correctionOut({ wallet, key, source: 'correction', value: v, text: correctionText(key, v), active: 1, account, at: t })
}

/** Switches a rule on or off: your correction when there is one, else the strategy's own rule. The stop stays. */
export function setRule(wallet: string, key: string, active: boolean) {
  if (!KEYS.includes(key as RuleKey)) throw new Error('That rule isn’t here anymore.')
  if (key === 'stop' && !active) throw new Error('Every trade keeps its stop loss.')
  table()
  const t = now()
  const c = db().prepare("UPDATE coach_rules SET active = ? WHERE wallet = ? AND key = ? AND source = 'correction'").run(active ? 1 : 0, wallet, key)
  if (c.changes) return
  db()
    .prepare("INSERT INTO coach_rules (wallet, key, source, value, text, active, account, at) VALUES (?, ?, 'trades', NULL, NULL, ?, NULL, ?) ON CONFLICT(wallet, key, source) DO UPDATE SET active = excluded.active, at = excluded.at")
    .run(wallet, key, active ? 1 : 0, t)
}

/**
 * The Playbook's rules: your corrections first (newest first), then the strategy's own, each with where it
 * came from and what the habit it removes cost you. One rule per kind: a correction stands for its kind.
 */
export function rulesFor(wallet: string, s: Strategy | null, strategyAt: number): CoachRule[] {
  const rows = rowsOf(wallet)
  const corrections = rows.filter(r => r.source === 'correction')
  const out: CoachRule[] = corrections.map(correctionOut)
  if (!s) return out
  const has = new Set(corrections.map(r => r.key))
  const switched = new Map(rows.filter(r => r.source === 'trades').map(r => [r.key, Boolean(r.active)]))
  // The evidence behind each rule comes from your own trades, by the same arithmetic the strategy started from.
  const lines = learn(positionsOf(wallet, 'you', 'closed', 500)).strategy?.lines ?? []
  const line = (k: string) => lines.find(l => l.key === k)
  const trades = (key: RuleKey, text: string, from: string, extra: Partial<CoachRule> = {}): CoachRule => {
    const l = line(from)
    return { key, text, why: l?.why ?? 'From your trades.', source: 'trades', at: strategyAt, active: switched.get(key) ?? true, ...(l?.impact != null ? { impact: Math.round(l.impact * 100) / 100 } : {}), ...extra }
  }
  const mine: CoachRule[] = []
  if (!has.has('trend') && (s.withTrendOnly || switched.has('trend'))) mine.push(trades('trend', 'Trade with the 1-hour trend.', 'trend'))
  if (!has.has('leverage')) mine.push(trades('leverage', `${s.leverage}× or less.`, 'leverage'))
  if (!has.has('wait-after-loss')) mine.push(trades('wait-after-loss', waitText(s.cooldownMin), 'wait'))
  mine.push(trades('stop', `A stop loss on every trade, about ${pct(s.stopPct, { dp: 1 })} away.`, 'stop', { active: true, locked: true }))
  // The rules that remove the costliest habits first.
  mine.sort((a, b) => (a.impact ?? 0) - (b.impact ?? 0))
  return [...out, ...mine]
}

export type Coached = {
  /** The strategy with your rules laid over it, inside this account's limits. */
  strategy: Strategy
  /** Your size rule for this account, in margin; null when you haven't set one. */
  maxMarginUsd: number | null
  /** The rules in force from your corrections, in words, for Claude to respect. */
  rules: string[]
}

/** The strategy as your agent trades it on this account, with your rules laid over it. */
export function coached(wallet: string, s: Strategy, account: Account): Coached {
  const rows = rowsOf(wallet)
  const on = new Map(rows.filter(r => r.source === 'correction' && r.active).map(r => [r.key, r]))
  const off = new Set(rows.filter(r => r.source === 'trades' && !r.active).map(r => r.key))
  const levCap = account === 'real' ? REAL_LIMITS.maxLeverage : AGENT_LIMITS.maxLeverage
  const out: Strategy = { ...s }
  const rules: string[] = []

  if (on.has('trend')) out.withTrendOnly = true
  else if (off.has('trend')) out.withTrendOnly = false

  const lev = on.get('leverage')
  if (lev?.value != null) out.leverage = Math.min(out.leverage, lev.value)
  else if (off.has('leverage')) out.leverage = levCap
  out.leverage = Math.max(1, Math.min(levCap, Math.floor(out.leverage) || 1))

  const wait = on.get('wait-after-loss')
  if (wait?.value != null) out.cooldownMin = Math.max(out.cooldownMin, wait.value)
  else if (off.has('wait-after-loss')) out.cooldownMin = AGENT_LIMITS.cooldownMin[0]

  const size = on.get('size')
  const maxMarginUsd = size?.value != null ? (account === 'real' ? Math.min(REAL_LIMITS.perTradeUsd, size.value) : Math.max(MIN_PRACTICE_MARGIN, size.value)) : null

  for (const r of on.values()) rules.push(r.text ?? correctionText(r.key, r.value ?? 1))
  return { strategy: out, maxMarginUsd, rules }
}

/** Your size and leverage corrections in force, as numbers; null where there's none. */
export function correctionValues(wallet: string): { size: number | null; leverage: number | null } {
  const on = rowsOf(wallet).filter(r => r.source === 'correction' && r.active)
  return { size: on.find(r => r.key === 'size')?.value ?? null, leverage: on.find(r => r.key === 'leverage')?.value ?? null }
}

/** How many corrections you gave since `t` (Unix seconds). */
export function correctionsSince(wallet: string, t: number): number {
  return rowsOf(wallet).filter(r => r.source === 'correction' && r.at > t).length
}

/** Your corrections, for the record Claude writes your strategy from. */
export function correctionsOf(wallet: string): { rule: string; on: boolean; at: string }[] {
  return rowsOf(wallet)
    .filter(r => r.source === 'correction')
    .map(r => ({ rule: r.text ?? correctionText(r.key, r.value ?? 1), on: Boolean(r.active), at: new Date(r.at * 1000).toISOString().slice(0, 10) }))
}

import { db, keeps, now as nowSec } from '@/lib/db'
import { andList } from '@/lib/client/format'
import { PROVE_TRADES } from './readiness'
import { step } from './steps'
import type { Strategy } from './learn'
import { onlyStops, ownSig, placeWords, timesWords } from './own'
import { wayIn, wayOwn } from './ways'

/**
 * With real money your agent trades only rules its practice has proved. The rules it has when you unlock it are kept.
 * When they change after that (your next trades rewrite them, an edit of yours, a change you took), its real trades
 * keep the kept rules until the new ones hold up in PROVE_TRADES practice trades at $0 or better, none liquidated;
 * then the new rules are kept. A change that only makes it safer (one side fewer, only with the 1-hour trend, a
 * closer stop, less leverage, a smaller share a trade, fewer trades a day, a longer wait, fewer markets) joins at
 * once. Drift in a number by a quarter or less (a 1.5% stop becoming 1.6%) isn't a change. Its practice always
 * trades the rules as they are now: that is where a change earns its way in.
 */

export { PROVE_TRADES }

type Row = { unlocked_at: number; rules: string; at: number; pending: string | null; pending_at: number | null }

let ready = false
function table() {
  if (ready) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS agent_real_rules (
      wallet TEXT PRIMARY KEY,
      unlocked_at INTEGER NOT NULL,
      rules TEXT NOT NULL,
      at INTEGER NOT NULL,
      pending TEXT,
      pending_at INTEGER
    );
  `)
  ready = keeps()
}

const pc = (x: number) => `${Number((x * 100).toFixed(2))}%`
const way = (s: Strategy['sides']) => (s.length > 1 ? 'both ways' : s[0] === 'short' ? 'short only' : 'long only')
const waitWords = (s: Strategy) => `a ${s.cooldownMin}-minute wait after a ${onlyStops(s) ? 'stop' : 'loss'}`
const money = (x: number) => `${x < 0 ? '−' : '+'}$${Math.abs(x).toFixed(2)}`
/** Far enough apart to be a change rather than drift: more than a quarter. */
const apart = (a: number, b: number) => Math.abs(a - b) > Math.max(1e-9, 0.25 * Math.max(Math.abs(a), Math.abs(b)))
const symbols = (s: Strategy) => new Set(s.markets.map(m => m.symbol))

/** Its conditions without its stop and its take profit, which are rules of their own. */
const conds = (s: Strategy) => ownSig(s.own && { ...s.own, stop: undefined, target: undefined })
const NONE = ownSig({})
const placeSig = (s: Strategy) => ownSig({ stop: s.own?.stop && { ...s.own.stop, r: undefined, least: undefined } })
const goalSig = (s: Strategy) => ownSig({ target: s.own?.target && { ...s.own.target, least: undefined } })
const stopSaid = (s: Strategy) => `stop ${s.own?.stop ? placeWords(s.own.stop, s.sides) : pc(s.stopPct)}`
const targetSaid = (s: Strategy) => `take profit ${s.own?.target ? placeWords(s.own.target, s.sides, 'target') : s.own?.stop?.r ? timesWords(s.own.stop.r) : pc(s.targetPct)}`

export type Diff = { key: string; safer: boolean; words: string }

/** What changed from the kept rules `a` to the rules now `b`, each marked safer or not, in the editor's words. */
export function diffRules(a: Strategy, b: Strategy): Diff[] {
  const out: Diff[] = []
  const sa = new Set(a.sides)
  const sb = new Set(b.sides)
  if (sa.size !== sb.size || [...sb].some(x => !sa.has(x))) out.push({ key: 'sides', safer: [...sb].every(x => sa.has(x)), words: way(b.sides) })
  if (a.entry !== b.entry) out.push({ key: 'entry', safer: false, words: wayIn(b.entry) })
  else if (wayOwn(a) !== wayOwn(b)) out.push({ key: 'entry-own', safer: false, words: wayOwn(b) })
  if (conds(a) !== conds(b)) out.push({ key: 'own', safer: false, words: b.own && conds(b) !== NONE ? 'other conditions' : 'none of its conditions' })
  if (a.withTrendOnly !== b.withTrendOnly) out.push({ key: 'trend', safer: b.withTrendOnly, words: b.withTrendOnly ? 'only with the 1-hour trend' : 'with or against the 1-hour trend' })
  // Set by the chart it stands somewhere else, however far either of them goes.
  const placed = placeSig(a) !== placeSig(b)
  if (placed || apart(a.stopPct, b.stopPct)) out.push({ key: 'stop', safer: !placed && b.stopPct < a.stopPct, words: stopSaid(b) })
  if (goalSig(a) !== goalSig(b) || a.own?.stop?.r !== b.own?.stop?.r || (!b.own?.stop?.r && apart(a.targetPct, b.targetPct))) out.push({ key: 'target', safer: false, words: targetSaid(b) })
  if (a.leverage !== b.leverage) out.push({ key: 'leverage', safer: b.leverage < a.leverage, words: `${b.leverage}×` })
  if (apart(a.marginPct, b.marginPct)) out.push({ key: 'size', safer: b.marginPct < a.marginPct, words: `${pc(b.marginPct)} of the account a trade` })
  if (a.maxPerDay !== b.maxPerDay) out.push({ key: 'perDay', safer: b.maxPerDay < a.maxPerDay, words: `${b.maxPerDay} trade${b.maxPerDay === 1 ? '' : 's'} a day` })
  if (apart(a.cooldownMin, b.cooldownMin) || onlyStops(a) !== onlyStops(b)) out.push({ key: 'wait', safer: b.cooldownMin >= a.cooldownMin && (onlyStops(a) || !onlyStops(b)), words: waitWords(b) })
  if (apart(a.maxMove1h, b.maxMove1h)) out.push({ key: 'chase', safer: b.maxMove1h < a.maxMove1h, words: `no entry after a move of ${pc(b.maxMove1h)} in an hour` })
  const ma = symbols(a)
  const added = [...symbols(b)].filter(x => !ma.has(x))
  const removed = [...ma].filter(x => !symbols(b).has(x))
  if (added.length) out.push({ key: 'markets', safer: false, words: `${andList(added)} too` })
  else if (removed.length) out.push({ key: 'markets', safer: true, words: `no ${andList(removed)}` })
  return out
}

/** Its practice since a change: closed trades opened at or after it, the basics left out (they never count). */
export function practiceSince(wallet: string, since: number): { n: number; pnl: number; liquidated: number } {
  const rows = db()
    .prepare("SELECT pnl, reason FROM positions WHERE wallet = ? AND who = 'agent' AND status = 'closed' AND opened_at >= ? AND COALESCE(CASE WHEN json_valid(context) THEN json_extract(context, '$.basics') END, 0) = 0")
    .all(wallet, since) as { pnl: number | null; reason: string | null }[]
  return { n: rows.length, pnl: Math.round(rows.reduce((s, r) => s + (r.pnl ?? 0), 0) * 100) / 100, liquidated: rows.filter(r => r.reason === 'liquidated').length }
}

/** A change waiting to join its real trades: what changed, since when, and its practice since. */
export type Waiting = { since: number; changes: string[]; kept: string[]; n: number; need: number; pnl: number; liquidated: number }

function rowOf(wallet: string): Row | undefined {
  table()
  return db().prepare('SELECT unlocked_at, rules, at, pending, pending_at FROM agent_real_rules WHERE wallet = ?').get(wallet) as Row | undefined
}

function keep(wallet: string, unlockedAt: number, rules: Strategy, at: number, pending: Strategy | null, pendingAt: number | null) {
  table()
  db()
    .prepare('INSERT INTO agent_real_rules (wallet, unlocked_at, rules, at, pending, pending_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(wallet) DO UPDATE SET unlocked_at = excluded.unlocked_at, rules = excluded.rules, at = excluded.at, pending = excluded.pending, pending_at = excluded.pending_at')
    .run(wallet, unlockedAt, JSON.stringify(rules), at, pending ? JSON.stringify(pending) : null, pendingAt)
}

/** What a waiting change's own words name, beside what its real trades keep meanwhile. */
const KEPT: Record<string, (k: Strategy) => string> = {
  sides: k => way(k.sides),
  entry: k => wayIn(k.entry),
  'entry-own': k => wayOwn(k),
  own: k => (k.own && conds(k) !== NONE ? 'the conditions it had' : 'none of its conditions'),
  trend: k => (k.withTrendOnly ? 'only with the 1-hour trend' : 'with or against the 1-hour trend'),
  stop: stopSaid,
  target: targetSaid,
  leverage: k => `${k.leverage}×`,
  size: k => `${pc(k.marginPct)} of the account a trade`,
  perDay: k => `${k.maxPerDay} trade${k.maxPerDay === 1 ? '' : 's'} a day`,
  wait: waitWords,
  chase: k => `no entry after a move of ${pc(k.maxMove1h)} in an hour`,
}
const keptWords = (kept: Strategy, diffs: Diff[]): string[] => diffs.map(d => (KEPT[d.key] ?? (k => andList([...symbols(k)])))(kept))

/**
 * The rules its real trades use on this look, from the rules as they are now (`current`, your rules laid over what it
 * learned): the engine's one call each look, once you unlocked it (`unlockedAt`). Says each change once in its log.
 */
export function provenRules(wallet: string, current: Strategy, unlockedAt: number, t = nowSec()): { strategy: Strategy; waiting: Waiting | null } {
  const r = rowOf(wallet)
  // Just unlocked (or unlocked again): the rules it was ready with are the ones it keeps.
  if (!r || r.unlocked_at !== unlockedAt) {
    keep(wallet, unlockedAt, current, t, null, null)
    return { strategy: current, waiting: null }
  }
  const kept = JSON.parse(r.rules) as Strategy
  const diffs = diffRules(kept, current)
  // Drift only: the numbers as they are now, inside a quarter of the kept ones.
  if (!diffs.length) {
    if (r.pending) keep(wallet, unlockedAt, kept, r.at, null, null)
    return { strategy: current, waiting: null }
  }
  if (diffs.every(d => d.safer)) {
    keep(wallet, unlockedAt, current, t, null, null)
    step(wallet, 'real', 'learn', `My rules changed only to be safer (${andList(diffs.map(d => d.words))}), so my real trades use them at once.`, { key: `safer:${unlockedAt}:${t}` })
    return { strategy: current, waiting: null }
  }
  const pendingWas = r.pending ? (JSON.parse(r.pending) as Strategy) : null
  // A change that differs from the one already waiting starts its count again.
  const fresh = !pendingWas || r.pending_at == null || diffRules(pendingWas, current).some(d => !d.safer)
  const since = fresh ? t : r.pending_at!
  keep(wallet, unlockedAt, kept, r.at, current, since)
  const p = practiceSince(wallet, since)
  if (p.n >= PROVE_TRADES && p.pnl >= 0 && p.liquidated === 0) {
    keep(wallet, unlockedAt, current, t, null, null)
    step(wallet, 'real', 'learn', `My new rules held up in practice: ${p.n} trades, ${money(p.pnl)}. I use them with real money now.`, { key: `proved:${unlockedAt}:${since}` })
    return { strategy: current, waiting: null }
  }
  const held = diffs.filter(d => !d.safer)
  if (fresh) {
    step(wallet, 'real', 'learn', `My rules changed (${andList(held.map(d => d.words))}). My real trades keep ${andList(keptWords(kept, held))} until the new rules hold up in ${PROVE_TRADES} practice trades at $0 or better.`, { key: `held:${unlockedAt}:${since}` })
  }
  return { strategy: kept, waiting: { since, changes: held.map(d => d.words), kept: keptWords(kept, held), n: p.n, need: PROVE_TRADES, pnl: p.pnl, liquidated: p.liquidated } }
}

/** For the screens, read only: the change waiting to join its real trades, if one is. */
export function waitingOf(wallet: string, unlockedAt: number | null): Waiting | null {
  if (unlockedAt == null) return null
  const r = rowOf(wallet)
  if (!r || r.unlocked_at !== unlockedAt || !r.pending || r.pending_at == null) return null
  const kept = JSON.parse(r.rules) as Strategy
  const held = diffRules(kept, JSON.parse(r.pending) as Strategy).filter(d => !d.safer)
  if (!held.length) return null
  const p = practiceSince(wallet, r.pending_at)
  return { since: r.pending_at, changes: held.map(d => d.words), kept: keptWords(kept, held), n: p.n, need: PROVE_TRADES, pnl: p.pnl, liquidated: p.liquidated }
}

/** Forgets the kept rules: the next look keeps the rules as they are then. */
export function forgetKept(wallet: string) {
  table()
  db().prepare('DELETE FROM agent_real_rules WHERE wallet = ?').run(wallet)
}

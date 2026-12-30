import { db, event, keeps, now } from '@/lib/db'
import { maintenanceRate } from '@/lib/practice/math'
import type { Position } from '@/lib/practice/book'
import { lessonsOf } from '@/lib/live/realtrades'
import { andList } from '@/lib/client/format'
import { learn, MIN_TRADES, sourceOf, type Learned, type Strategy } from './learn'
import { budgetLeft } from './budget'
import { luckSays } from './chance'
import { ClaudeBudgetError, claudeOn, writeStrategy, type StrategyDraft } from './claude'
import type { TradeContext } from './read'
import { step } from './steps'
import { AGENT_LIMITS } from './limits'
import { isWay, rangeFrom, rsiFrom } from './ways'
import { coached, correctionsOf, correctionsSince } from './coach'
import { tradesBy } from './inherit'
import { diffRules } from './proven'
import { countFromNow } from './since'
import { skippedOf, skipsSince } from './proposals'
import { verdictsOf } from './would'

/**
 * Where Claude's strategy lives and how it reaches the agent: your record goes in as compact JSON, the
 * strategy comes back, and every number is clamped to hard limits before it's stored (5× or less, a stop
 * on every trade, small size, the stop always before liquidation). The deterministic findings and the
 * order code stay as they were; Claude writes the strategy they run.
 */

export { AGENT_LIMITS }

/**
 * The version of the writing rules. 2 (22 Dec): your pairs are where it learned, not a limit. Before it, a record of
 * SOL trades became the rule "SOL only", and it passed on every other pair it found a setup on. A strategy written
 * under an older version is written again, once. 3 (23 Dec): it also reads how far each trade went before it ended.
 */
export const MIND_V = 3

type Mind = { wallet: string; strategy: Strategy; trades: number; written_at: number }

let ready = false
function table() {
  if (ready) return
  db().exec('CREATE TABLE IF NOT EXISTS agent_minds (wallet TEXT PRIMARY KEY, strategy TEXT NOT NULL, trades INTEGER NOT NULL, written_at INTEGER NOT NULL)')
  ready = keeps()
}

export function mindOf(wallet: string): Mind | null {
  table()
  const r = db().prepare('SELECT * FROM agent_minds WHERE wallet = ?').get(wallet) as { wallet: string; strategy: string; trades: number; written_at: number } | undefined
  return r ? { ...r, strategy: JSON.parse(r.strategy) as Strategy } : null
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(x) ? x : lo))
const r2 = (x: number | null | undefined) => (x == null ? null : Math.round(x * 100) / 100)
const r4 = (x: number | null | undefined) => (x == null ? null : Math.round(x * 1e4) / 1e4)

type Ctx = Partial<TradeContext> & { because?: string | null; draft?: { edits?: { word: string; from: unknown; to: unknown }[]; nudges?: { word: string; action: string }[] } | null; widened?: boolean; tightened?: boolean; breakeven?: boolean; ran?: boolean }
const ctxOf = (p: Position): Ctx | null => {
  try {
    return p.context ? (JSON.parse(p.context) as Ctx) : null
  } catch {
    return null
  }
}

/** Your record as the agent reads it: compact, numbers rounded, no ids it doesn't need. */
export function recordOf(wallet: string, closed = lessonsOf(wallet).slice(0, 60), learned: Learned = learn(closed)) {
  return {
    trades: closed.map((p, i) => {
      const c = ctxOf(p)
      return {
        n: i + 1,
        closed: p.closed_at ? new Date(p.closed_at * 1000).toISOString().slice(0, 16) : null,
        market: p.market_id,
        symbol: p.symbol,
        side: p.side,
        leverage: p.leverage,
        marginOfBalance: r4(c?.riskPct),
        stop: r4(c?.stopPct),
        target: r4(c?.targetPct),
        because: c?.because ?? null,
        changedBeforeOpening: (c?.draft?.edits ?? []).map(e => `${e.word} ${String(e.from)}→${String(e.to)}`),
        agentAdvice: (c?.draft?.nudges ?? []).map(n => `${n.word}: ${n.action === 'fix' ? 'took it' : 'kept mine'}`),
        read: { trend: c?.trend ?? null, move1h: r4(c?.move1h), rsi1h: r2(c?.rsi1h), withTrend: c?.withTrend ?? null, nearLevel: c?.atLevel ?? null, chased: c?.chased ?? null, minutesAfterALoss: c?.lastResult === 'loss' ? (c?.sinceLastMin ?? null) : null },
        stopMovedAway: Boolean(c?.widened),
        stopMovedCloser: Boolean(c?.tightened),
        stopMovedToEntry: Boolean(c?.breakeven),
        result: { pnl: r2(p.pnl), how: p.reason, heldMinutes: p.closed_at ? Math.round((p.closed_at - p.opened_at) / 60) : null },
        // How far it went for you and against you while it was open, as fractions of the entry. Left out when nobody could tell.
        ...(c?.ran ? { wentForMe: r4(p.side === 'long' ? p.hi / p.entry - 1 : 1 - p.lo / p.entry), wentAgainstMe: r4(p.side === 'long' ? 1 - p.lo / p.entry : p.hi / p.entry - 1) } : {}),
      }
    }),
    bestMoves: learned.best.map(f => ({ title: f.title, detail: f.detail, usd: r2(f.impact), ...(f.luck != null ? { luck: luckSays(f.luck) } : {}) })),
    mistakes: learned.mistakes.map(f => ({ title: f.title, detail: f.detail, usd: r2(f.impact), ...(f.luck != null ? { luck: luckSays(f.luck) } : {}) })),
    baseline: learned.strategy && { markets: learned.strategy.markets, sides: learned.strategy.sides, entry: learned.strategy.entry, withTrendOnly: learned.strategy.withTrendOnly, leverage: learned.strategy.leverage, marginPct: learned.strategy.marginPct, stopPct: learned.strategy.stopPct, targetPct: learned.strategy.targetPct, cooldownMin: learned.strategy.cooldownMin, maxPerDay: learned.strategy.maxPerDay },
    limits: { maxLeverage: AGENT_LIMITS.maxLeverage, marginPct: AGENT_LIMITS.marginPct, stopPct: AGENT_LIMITS.stopPct, targetPct: AGENT_LIMITS.targetPct, cooldownMin: AGENT_LIMITS.cooldownMin, maxPerDay: AGENT_LIMITS.maxPerDay, alwaysAStop: true },
    totals: { trades: learned.trades, wins: learned.wins, pnl: r2(learned.pnl) },
    // How you coached the agent: the setups it proposed that you skipped, and your corrections.
    proposalsYouSkipped: skippedOf(wallet, 10),
    yourCorrections: correctionsOf(wallet),
    // "Would you have taken it?" on its recent trades.
    yourVerdictsOnMyTrades: verdictsOf(wallet, 10),
  }
}

/** Claude's draft, clamped to the limits and to markets you've actually traded. */
export function clampDraft(d: StrategyDraft, base: Strategy, tradeAt: (n: number) => Position | undefined = () => undefined): Strategy {
  const known = new Map(base.markets.map(m => [m.id, m]))
  const markets = d.markets.map(id => known.get(id)).filter((m): m is Strategy['markets'][number] => Boolean(m)).slice(0, 3)
  const mk = markets.length ? markets : base.markets
  const sides = d.sides.filter(s => s === 'long' || s === 'short')
  const maxLev = Math.min(AGENT_LIMITS.maxLeverage, ...mk.map(m => m.maxLeverage))
  let leverage = Math.round(clamp(d.leverage, 1, Math.max(1, maxLev)))
  const stopPct = clamp(d.stopPct, ...AGENT_LIMITS.stopPct)
  // The stop must trigger well before liquidation.
  while (leverage > 1 && stopPct >= 0.8 * (1 / leverage - maintenanceRate(Math.max(...mk.map(m => m.maxLeverage))))) leverage -= 1
  const rules = d.rules.slice(0, 6)
  return {
    ...base,
    markets: mk,
    sides: sides.length ? Array.from(new Set(sides)) : base.sides,
    entry: isWay(d.entry) ? d.entry : base.entry,
    ...(d.entry === 'reversal' && d.rsi != null ? { rsi: rsiFrom(d.rsi) } : {}),
    ...(d.entry === 'breakout' && d.rangeH != null ? { rangeH: rangeFrom(d.rangeH) } : {}),
    withTrendOnly: Boolean(d.withTrendOnly),
    leverage,
    marginPct: clamp(d.marginPct, ...AGENT_LIMITS.marginPct),
    stopPct,
    targetPct: clamp(Math.max(d.targetPct, 1.5 * stopPct), ...AGENT_LIMITS.targetPct),
    cooldownMin: Math.round(clamp(d.cooldownMin, ...AGENT_LIMITS.cooldownMin)),
    maxPerDay: Math.round(clamp(d.maxPerDay, ...AGENT_LIMITS.maxPerDay)),
    rules: rules.map(r => r.text),
    lines: rules.map((r, i) => {
      // Where it came from, worked out from the trades it points at.
      const its = (r.trades ?? []).map(tradeAt).filter((t): t is Position => t != null)
      const from = sourceOf(its)
      return { key: `mind-${i}`, text: r.text, why: r.why, ...(from ? { from } : {}), ...(its.length ? { trades: its.map(t => t.id) } : {}) }
    }),
    headline: d.headline.slice(0, 140),
    by: 'claude',
    v: MIND_V,
  }
}

/** Your agent's strategy: Claude's when it has written one from your record, else the one worked out by rule. */
export function overlay(learned: Learned, wallet: string): Learned {
  if (!learned.strategy) return learned
  const m = mindOf(wallet)
  return m ? { ...learned, strategy: { ...m.strategy, markets: m.strategy.markets.length ? m.strategy.markets : learned.strategy.markets } } : learned
}

/** The accounts whose strategy Claude wrote under older writing rules. */
export function olderMinds(): string[] {
  table()
  return (db().prepare("SELECT wallet FROM agent_minds WHERE COALESCE(json_extract(strategy, '$.v'), 1) < ? ORDER BY written_at DESC LIMIT 1000").all(MIND_V) as { wallet: string }[]).map(r => r.wallet)
}

const inflight = new Set<string>()
/** Whether Claude is writing this one's strategy right now. */
export const isWriting = (wallet: string) => inflight.has(wallet)

/** Answers that make Claude rewrite your strategy without a new trade of yours: skips, corrections and "would you have taken it?". */
export const ANSWERS_TO_REWRITE = 2

/** How long after the last one it may be written again: two minutes, and once it has been written this often in a day, an hour. */
const OFTEN = 12
function waitsFor(wallet: string): number {
  const day = Math.floor(now() / 86_400) * 86_400
  const { n } = db().prepare("SELECT COUNT(*) AS n FROM events WHERE wallet = ? AND kind = 'agent_mind' AND at >= ?").get(wallet, day) as { n: number }
  return n < OFTEN ? 120 : 3600
}

/** How many times you told your agent something since `t`: proposals skipped, corrections, and yes or no on its trades. */
export function answersSince(wallet: string, t: number): number {
  return skipsSince(wallet, t) + correctionsSince(wallet, t) + verdictsOf(wallet, 50).filter(v => v.at > t).length
}

/** Another entry, a side it didn't trade, or no longer waiting for the trend: another way in, so another strategy. */
const WAY_IN = ['entry', 'sides', 'trend']

/**
 * What a rewrite changed that its practice before can't speak for, in words; empty when the count goes on. Another way
 * in is one. A number that moved isn't: ten rewrites of one record all kept the way in, and moved its RSI between 30
 * and 35 (22 Dec). A strategy from older writing rules starts again on anything that isn't only safer. Your rules and
 * edits are laid over both first, since a rewrite under an edit of yours may change nothing it trades.
 */
export function movedBy(wallet: string, before: Strategy, after: Strategy, older: boolean): string[] {
  if (tradesBy(wallet) !== 'trades') return []
  const as = (s: Strategy) => coached(wallet, s, 'practice').strategy
  return diffRules(as(before), as(after))
    .filter(d => !d.safer && (older || WAY_IN.includes(d.key)))
    .map(d => d.words)
}

/** Keeps Claude's newest writing of your strategy, and starts its practice count again when that makes it another one. What changed, in words. */
export function keepMind(wallet: string, s: Strategy, trades: number, base: Strategy): string[] {
  const m = mindOf(wallet)
  const moved = movedBy(wallet, m?.strategy ?? base, s, m != null && (m.strategy.v ?? 1) < MIND_V)
  db()
    .transaction(() => {
      db().prepare('INSERT INTO agent_minds (wallet, strategy, trades, written_at) VALUES (?, ?, ?, ?) ON CONFLICT(wallet) DO UPDATE SET strategy = excluded.strategy, trades = excluded.trades, written_at = excluded.written_at').run(wallet, JSON.stringify(s), trades, now())
      if (moved.length) countFromNow(wallet)
    })
    .immediate()
  return moved
}

/**
 * In the background, after a new closed trade of yours or after two new answers (once you hand over you
 * trade less, and your answers are how it keeps learning): Claude rewrites your strategy from your whole
 * record. Never more than once every two minutes per person (an hour on a day of many), and only when there's something
 * new to read.
 * With practice's share of today's Claude budget spent the strategy stays as it is (Claude's last, or the
 * one worked out by rule).
 */
export function refreshMind(wallet: string, learned: Learned, onDone?: () => void) {
  if (!claudeOn() || !learned.strategy || learned.trades < MIN_TRADES || inflight.has(wallet) || !budgetLeft()) return
  const m = mindOf(wallet)
  const told = m ? answersSince(wallet, m.written_at) : 0
  const older = m != null && (m.strategy.v ?? 1) < MIND_V
  if (m && ((!older && m.trades >= learned.trades && told < ANSWERS_TO_REWRITE) || now() - m.written_at < waitsFor(wallet))) return
  inflight.add(wallet)
  const base = learned.strategy
  const closed = lessonsOf(wallet).slice(0, 60)
  writeStrategy(recordOf(wallet, closed))
    .then(d => {
      const s = clampDraft(d, base, n => closed[n - 1])
      const moved = keepMind(wallet, s, learned.trades, base)
      const words = `${m ? 'rewrote' : 'wrote'} your strategy from your ${learned.trades} trades${told >= ANSWERS_TO_REWRITE ? ` and your ${told} latest answers` : ''}${older ? ', so it holds on any pair' : ''}.`
      const again = (its: string) => (moved.length ? ` ${its.charAt(0).toUpperCase()}${its.slice(1)} rules changed (${andList(moved)}), so ${its} practice counts from here.` : '')
      const id = event(wallet, 'agent_mind', `Your agent ${words}${again('its')}`, { headline: s.headline })
      step(wallet, 'practice', 'learn', `I ${words}${again('my')}`, { key: `e:${id}`, by: 'claude' })
      onDone?.()
    })
    .catch(e => {
      if (!(e instanceof ClaudeBudgetError)) console.error('mind', wallet.slice(0, 6), e instanceof Error ? e.message : e)
    })
    .finally(() => inflight.delete(wallet))
}

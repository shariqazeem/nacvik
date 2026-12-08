/**
 * The playbook's rules, as plain arithmetic: which rule a trade kept or broke, how often each rule was kept,
 * and how your trades did inside your rules against outside them. Pure (no database, no network), so the
 * ticket, the debrief, the agent page and the server all read the same answer.
 *
 * A rule is one short sentence with a number when it has one. It comes from you (a correction), from your
 * trades (the strategy your agent wrote), or from one trade you closed ("from trade 3", made with one tap on
 * the debrief). A rule only ever makes a trade more careful; it never refuses an order. Your limits and the
 * price check stay the only things that do.
 */

export type RuleKey = 'size' | 'leverage' | 'trend' | 'wait-after-loss' | 'stop' | 'chase' | 'level' | 'stop-max' | 'stop-hold' | 'target' | 'fees'
export const RULE_KEYS: readonly RuleKey[] = ['size', 'leverage', 'trend', 'wait-after-loss', 'stop', 'chase', 'level', 'stop-max', 'stop-hold', 'target', 'fees']

/** The rules one tap on a debrief can make. */
export type LessonKey = Exclude<RuleKey, 'size' | 'stop'>
export const LESSON_KEYS: readonly LessonKey[] = ['leverage', 'trend', 'wait-after-loss', 'chase', 'level', 'stop-max', 'stop-hold', 'target', 'fees']

export type RuleSource = 'trades' | 'correction' | 'lesson'

/** A rule as every screen reads it. */
export type PlayRule = {
  key: string
  text: string
  value?: number | null
  source: RuleSource
  /** "From trade 3": which of your trades it came from, counted from your first. */
  fromTrade?: number | null
  /** That trade's id, for its replay. */
  tradeId?: number | null
  /** Unix seconds: when it was made. */
  at: number
  active: boolean
}

/** What a trade carries for a rule to be read against it. */
export type RuleTrade = {
  id: number
  side: 'long' | 'short'
  leverage: number
  margin: number
  size: number
  entry: number
  stop: number | null
  target: number | null
  pnl: number | null
  /** Both fees, in dollars. */
  fees: number
  opened_at: number
  closed_at: number | null
  context: RuleCtx | null
}

export type RuleCtx = {
  sinceLastMin?: number | null
  lastResult?: 'win' | 'loss' | null
  chased?: boolean | null
  withTrend?: boolean | null
  atLevel?: boolean | null
  widened?: boolean | null
  move1h?: number | null
  move24h?: number | null
  stopPct?: number | null
  targetPct?: number | null
  trend?: 'up' | 'down' | 'flat' | null
  support?: number | null
  resistance?: number | null
  /** A normal hour's range (ATR 14 on 1h), as a fraction of price. */
  atr1h?: number | null
}

const pc = (f: number) => {
  const x = Math.abs(f) * 100
  return `${x < 0.1 ? x.toFixed(2) : x < 10 ? x.toFixed(1) : x.toFixed(0)}%`.replace(/\.0%$/, '%')
}
const waitWords = (min: number) => (min === 60 ? 'an hour' : min > 60 && min % 60 === 0 ? `${min / 60} hours` : `${min} minutes`)

/** A rule's sentence, from its key and number. */
export function ruleText(key: RuleKey, value: number | null | undefined): string {
  const v = value ?? null
  switch (key) {
    case 'leverage':
      return `${v ?? 3}× at most.`
    case 'trend':
      return 'Trade with the 1-hour trend.'
    case 'wait-after-loss':
      return `After a loss, wait ${waitWords(v ?? 60)}.`
    case 'chase':
      return `Skip a market that just moved ${pc(v ?? 0.02)} in an hour.`
    case 'level':
      return 'Go in at a level price has respected.'
    case 'stop-max':
      return `A stop no wider than ${pc(v ?? 0.02)}.`
    case 'stop-hold':
      return 'Never move the stop wider.'
    case 'target':
      return 'A take profit on every order.'
    case 'fees':
      return `A take profit worth ${v ?? 5}× the fees.`
    case 'stop':
      return 'A stop loss on every trade.'
    case 'size':
      return `$${v ?? 25} a trade.`
  }
}

/** The stop's distance from the entry, as a fraction, from the trade or its context. */
export function stopPctOf(t: Pick<RuleTrade, 'entry' | 'stop' | 'context'>): number | null {
  if (t.stop != null && t.entry > 0) return Math.abs(t.entry - t.stop) / t.entry
  return t.context?.stopPct ?? null
}
export function targetPctOf(t: Pick<RuleTrade, 'entry' | 'target' | 'context'>): number | null {
  if (t.target != null && t.entry > 0) return Math.abs(t.target - t.entry) / t.entry
  return t.context?.targetPct ?? null
}
/** The move in the trade's direction over the hour before it: positive is a run its way. */
export function runInto(t: Pick<RuleTrade, 'side' | 'context'>): number | null {
  const m = t.context?.move1h
  if (m == null) return null
  return t.side === 'long' ? m : -m
}

/**
 * Whether a trade kept a rule: true kept, false broke, null when the rule doesn't apply to it (no loss before it,
 * no chart read at its entry yet).
 */
export function keptRule(key: string, value: number | null | undefined, t: RuleTrade): boolean | null {
  const c = t.context ?? {}
  switch (key as RuleKey) {
    case 'wait-after-loss': {
      if (c.lastResult !== 'loss' || c.sinceLastMin == null) return null
      return c.sinceLastMin >= (value ?? 60)
    }
    case 'chase': {
      const run = runInto(t)
      if (run == null) return null
      return run < (value ?? 0.02)
    }
    case 'trend':
      return c.withTrend == null ? null : c.withTrend
    case 'leverage':
      return t.leverage <= (value ?? 3) + 1e-9
    case 'stop-max': {
      const s = stopPctOf(t)
      if (t.stop == null && s == null) return false
      return s != null && s <= (value ?? 0.02) + 0.0005
    }
    case 'stop-hold':
      return t.stop == null ? null : c.widened == null ? null : !c.widened
    case 'level':
      return c.atLevel == null ? null : c.atLevel
    case 'target':
      return t.target != null
    case 'fees': {
      const tp = targetPctOf(t)
      if (tp == null) return false
      const feePct = t.size > 0 ? t.fees / t.size : 0
      return feePct <= 0 ? true : tp >= (value ?? 5) * feePct - 1e-9
    }
    case 'stop':
      return t.stop != null
    case 'size':
      return t.margin <= (value ?? Infinity) + 0.005
  }
  return null
}

/** The first active rule a trade broke, if any. */
export function brokenBy(rules: PlayRule[], t: RuleTrade): PlayRule | null {
  for (const r of rules) if (r.active && keptRule(r.key, r.value, t) === false) return r
  return null
}

/**
 * How often a rule was kept since it was made: each trade that opened after it and that it applied to, plus
 * each time you waited at the ticket because of it.
 */
export function keptCount(r: PlayRule, trades: RuleTrade[], waits = 0): { kept: number; of: number } {
  let kept = waits
  let of = waits
  for (const t of trades) {
    if (t.opened_at < r.at) continue
    const k = keptRule(r.key, r.value, t)
    if (k == null) continue
    of++
    if (k) kept++
  }
  return { kept, of }
}

/** Your trades inside your rules and outside them, priced. Null with no active rule or no trade. */
export function insideOutside(rules: PlayRule[], trades: RuleTrade[]): { inside: { n: number; pnl: number }; outside: { n: number; pnl: number } } | null {
  const on = rules.filter(r => r.active)
  if (!on.length || !trades.length) return null
  const inside = { n: 0, pnl: 0 }
  const outside = { n: 0, pnl: 0 }
  for (const t of trades) {
    const b = brokenBy(on, t)
    const side = b ? outside : inside
    side.n++
    side.pnl += t.pnl ?? 0
  }
  return { inside, outside }
}

/** "from trade 3", "from you", "from your trades". */
export function sourceWords(r: Pick<PlayRule, 'source' | 'fromTrade'>): string {
  if (r.source === 'lesson') return r.fromTrade ? `from trade ${r.fromTrade}` : 'from a trade'
  if (r.source === 'correction') return 'from you'
  return 'from your trades'
}

/** "Go in at a level…" becomes "go in at a level…" mid-sentence; "SOL…" and "3×…" stay as they are. */
export const lowerFirst = (s: string) => (/^[A-Z](?![A-Z0-9])/.test(s) ? s[0].toLowerCase() + s.slice(1) : s)

/** "Your rule, from trade 3: go in at a level price has respected." */
export const ruleWords = (r: Pick<PlayRule, 'text' | 'source' | 'fromTrade'>) => `Your rule, ${sourceWords(r)}: ${lowerFirst(r.text)}`

/** The order a call names its rule in: what found the setup first, then what shaped its risk. */
const NAMED: readonly RuleKey[] = ['level', 'trend', 'chase', 'wait-after-loss', 'stop-max', 'fees', 'leverage', 'size', 'target', 'stop-hold', 'stop']
const BY_SOURCE: Record<RuleSource, number> = { lesson: 0, correction: 1, trades: 2 }
const namedAt = (key: string) => {
  const i = NAMED.indexOf(key as RuleKey)
  return i < 0 ? NAMED.length : i
}

/**
 * The rule your agent's call keeps that says the most about it, in words: "Your rule, from trade 3: go in at a
 * level price has respected." Rules you made come first (from a trade, then from you, then from your trades),
 * and within each, what found the setup before what sized it. Only active rules the call keeps; null when none.
 */
export function callRule(rules: Pick<PlayRule, 'key' | 'text' | 'value' | 'source' | 'fromTrade' | 'active'>[], t: RuleTrade): string | null {
  const kept = rules.filter(r => r.active && keptRule(r.key, r.value, t) === true)
  kept.sort((a, b) => (BY_SOURCE[a.source] ?? 3) - (BY_SOURCE[b.source] ?? 3) || namedAt(a.key) - namedAt(b.key))
  return kept[0] ? ruleWords(kept[0]) : null
}

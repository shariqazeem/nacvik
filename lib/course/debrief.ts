import { lossAtStop } from '@/lib/live/limits'
import { TAKER_FEE } from '@/lib/practice/math'
import { keptCount, keptRule, ruleText, runInto, stopPctOf, type LessonKey, type PlayRule, type RuleCtx, type RuleTrade } from './rules'

/**
 * Every close ends in the same three lines, each one sentence with one dollar figure:
 *
 *   ● You learned   the move that decided the trade, in your dollars;
 *   ○ I learned     what your agent will copy, or never copy, in its own words;
 *   ◉ Next time     what the machine does at your next ticket, with one control: Make it a rule.
 *
 * The first five trades are a course: the stop, leverage, cost, the level, the exit, one per trade, each taught
 * on that trade's own numbers. A habit the trade's context shows (jumping back in after a loss, chasing a run,
 * trading against the trend, leverage above your usual, a stop moved wider) overrides the order, and a rule you
 * broke comes first of all. Plain arithmetic on the trade, so the same trade reads the same on the result card,
 * the replay and the agent's page.
 */

export const COURSE_N = 5
export const BASICS = ['stop', 'leverage', 'cost', 'level', 'exit'] as const
export type Basic = (typeof BASICS)[number]
export const BASIC_NAME: Record<Basic, string> = { stop: 'The stop', leverage: 'Leverage', cost: 'Cost', level: 'The level', exit: 'The exit' }
const ABOUT: Record<Basic, string> = { stop: 'the stop', leverage: 'leverage', cost: 'cost', level: 'the level', exit: 'the exit' }

export type Habit = 'after-loss' | 'chase' | 'trend' | 'leverage' | 'widened'
export const HABIT_NAME: Record<Habit, string> = { 'after-loss': 'After a loss', chase: 'Chasing a run', trend: 'Against the trend', leverage: 'Leverage', widened: 'A wider stop' }

/** The basic a trade teaches by its place in your trades (1 to 5), or null after the course. */
export const basicFor = (n: number): Basic | null => (n >= 1 && n <= COURSE_N ? BASICS[n - 1] : null)

/** "Trade 2 of 5. This one is about leverage." for your next trade while it is in the course. */
export function courseLine(closedSoFar: number): string | null {
  const n = closedSoFar + 1
  const b = basicFor(n)
  return b ? `Trade ${n} of ${COURSE_N}. This one is about ${ABOUT[b]}.` : null
}

export type DebriefTrade = RuleTrade & {
  symbol: string
  exit: number | null
  reason: 'stop' | 'target' | 'manual' | 'liquidated' | null
}

export type DebriefKind = { kind: 'course'; basic: Basic } | { kind: 'habit'; habit: Habit } | { kind: 'move'; basic: Basic }

export type Debrief = {
  /** The small capital label: "Lesson 3 of 5 · Cost", "Habit · After a loss", "Trade 12 · The exit". */
  label: string
  what: DebriefKind
  you: string
  agent: string
  next: string
  /** The rule one tap makes from this lesson. */
  rule: { key: LessonKey; value: number | null; text: string }
  /**
   * The third line: a new lesson (with Make it a rule), a rule this trade kept or broke (with its count), a rule
   * that already stands, or one written from this very trade.
   */
  state: 'new' | 'kept' | 'broken' | 'standing' | 'made'
  stateLine: string | null
  /** For a rule this trade kept or broke: how often it has held, and what breaking it cost this time. */
  count?: { kept: number; of: number; cost: number | null }
  /** The rule already in the playbook for this lesson, if any. */
  existing: PlayRule | null
  /** The chart at the entry isn't read yet: the habits that need it may still change the lesson. */
  pending: boolean
}

// ---- words ---------------------------------------------------------------------------------------------

/** Dollars: cents, or a tenth of a cent under ten cents, so a small fee or loss never rounds away. A round cent stays two places: $0.08, not $0.080. */
export function cash(n: number): string {
  const a = Math.abs(n)
  if (a > 0 && a < 0.1 && Math.round(a * 1000) % 10 !== 0) return `$${(Math.round(a * 1000) / 1000).toFixed(3)}`
  return `$${a.toFixed(2)}`
}
/**
 * A trade's own result, exactly as its result card shows it (`fine` in trade/Cards.tsx), so the card, the debrief and
 * the next ticket say one number: under half a tenth of a cent is $0.00, under a cent keeps three places, and the rest
 * is to the cent.
 */
export const signedCents = (n: number) => {
  const a = Math.abs(n)
  if (a < 0.0005) return '$0.00'
  if (a < 0.01) return `${n > 0 ? '+' : '−'}$${a.toFixed(3)}`
  const c = Math.round(n * 100)
  return `${c < 0 ? '−' : c > 0 ? '+' : ''}$${(Math.abs(c) / 100).toFixed(2)}`
}
export const cents = (n: number) => signedCents(n).replace(/^[+−]/, '')
export const signedCash = (n: number) => `${n < -0.0005 ? '−' : n > 0.0005 ? '+' : ''}${cash(n)}`
/** "$20" for whole dollars, "$20.50" otherwise. */
const whole = (n: number) => (Math.abs(n - Math.round(n)) < 0.005 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`)
const pc = (f: number) => {
  const x = Math.abs(f) * 100
  return `${x < 0.1 ? x.toFixed(2) : x < 10 ? x.toFixed(1) : x.toFixed(0)}%`.replace(/\.0%$/, '%')
}
/** A price as the app shows it: "$59.44", "$0.0412", "$47,700". */
export function price(p: number): string {
  if (!Number.isFinite(p)) return '—'
  if (p >= 10_000) return `$${Math.round(p).toLocaleString('en-US')}`
  if (p >= 1000) return `$${p.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`
  if (p >= 1) return `$${p.toFixed(2)}`
  if (p >= 0.01) return `$${p.toFixed(4)}`
  return `$${p.toPrecision(3)}`
}
const minutes = (m: number) => (m <= 1 ? 'a minute' : `${Math.round(m)} minutes`)
const heldFor = (sec: number) => (sec < 60 ? `${sec}s` : sec < 3600 ? `${Math.floor(sec / 60)}m` : sec < 86_400 ? `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m` : `${Math.floor(sec / 86_400)}d`)
const lowerFirst = (s: string) => (/^[A-Z](?![A-Z0-9])/.test(s) ? s[0].toLowerCase() + s.slice(1) : s)

// ---- reading the trade ---------------------------------------------------------------------------------

const hasRead = (c: RuleCtx) => c.trend !== undefined || c.support !== undefined || c.resistance !== undefined

/** Your usual leverage: the middle of your earlier trades', once there are three. */
export function usualLeverage(earlier: Pick<RuleTrade, 'leverage'>[]): number | null {
  if (earlier.length < 3) return null
  const s = earlier.map(t => t.leverage).sort((a, b) => a - b)
  const m = s[Math.floor(s.length / 2)]
  return Math.max(1, Math.round(m))
}

/** The habit a trade's context shows, in the order that decides: a loss just before, a run, the trend, leverage, a widened stop. */
export function habitOf(t: RuleTrade, usual: number | null): Habit | null {
  const c = t.context ?? {}
  if (c.lastResult === 'loss' && c.sinceLastMin != null && c.sinceLastMin < 60) return 'after-loss'
  if (c.chased === true && c.atLevel !== true) return 'chase'
  if (c.withTrend === false) return 'trend'
  if ((usual != null && t.leverage > usual + 1e-9) || t.leverage >= 10) return 'leverage'
  if (c.widened === true) return 'widened'
  return null
}

/** The habit or basic a rule belongs to, so a broken rule reads as its lesson. */
function whatOfRule(key: string): DebriefKind | null {
  if (key === 'wait-after-loss') return { kind: 'habit', habit: 'after-loss' }
  if (key === 'chase') return { kind: 'habit', habit: 'chase' }
  if (key === 'trend') return { kind: 'habit', habit: 'trend' }
  if (key === 'leverage') return { kind: 'habit', habit: 'leverage' }
  if (key === 'stop-hold') return { kind: 'habit', habit: 'widened' }
  if (key === 'stop-max' || key === 'stop') return { kind: 'move', basic: 'stop' }
  if (key === 'level') return { kind: 'move', basic: 'level' }
  if (key === 'target') return { kind: 'move', basic: 'exit' }
  if (key === 'fees') return { kind: 'move', basic: 'cost' }
  return null
}

/** After the course, with no habit: the move that decided it. */
function moveOf(t: DebriefTrade): Basic {
  if (t.stop == null) return 'stop'
  if (t.reason === 'stop') return 'stop'
  if (t.reason === 'liquidated') return 'leverage'
  if (t.context?.atLevel) return 'level'
  return 'exit'
}

type Lines = { you: string; agent: string; next: string; rule: Debrief['rule'] }

function basicLines(b: Basic, t: DebriefTrade, feeRate: number): Lines {
  const c = t.context ?? {}
  const long = t.side === 'long'
  const sym = t.symbol
  const pnl = t.pnl ?? 0
  const stopPct = stopPctOf(t)
  const worst = stopPct != null ? lossAtStop(t.size, stopPct, feeRate) : null
  const exit = t.exit ?? t.entry
  const rule = (key: LessonKey, value: number | null) => ({ key, value, text: ruleText(key, value) })
  if (b === 'stop') {
    const you =
      t.stop == null || worst == null
        ? `No stop on this one, so all ${whole(t.margin)} was at risk. A stop sets the most a trade can lose before it opens.`
        : t.reason === 'stop'
          ? Math.round(pnl * 100) > 0
            ? `Your stop closed it at ${signedCents(pnl)}. It sat past your entry, so it kept a gain.`
            : `Your stop closed it at ${signedCents(pnl)}, inside the ${cash(worst)} you chose before you opened.`
          : `The most this trade could lose was ${cash(worst)}. You chose that number before you opened.`
    const v = stopPct != null ? Math.max(0.005, Math.round(stopPct * 1000) / 1000) : 0.02
    return { you, agent: 'I set my stop before I open, and I leave it there.', next: 'Next time I’ll measure your stop against the nearest level before you place it.', rule: rule('stop-max', v) }
  }
  if (b === 'leverage') {
    const moved = t.entry > 0 ? Math.abs(exit - t.entry) / t.entry : 0
    const gross = (long ? 1 : -1) * t.size * ((exit - t.entry) / (t.entry || 1))
    const you =
      t.reason === 'liquidated'
        ? `At ${t.leverage}×, a ${pc(1 / t.leverage)} move takes the whole ${whole(t.margin)}. Liquidation came before your stop.`
        : `At ${t.leverage}×, ${sym} moved ${pc(moved)} and your ${whole(t.margin)} moved ${pc(moved * t.leverage)}: ${signedCash(gross)} before fees.`
    const v = t.leverage > 3 ? 3 : Math.max(1, Math.round(t.leverage))
    return { you, agent: 'I keep leverage low enough that my stop closes a trade, never liquidation.', next: 'Next time I’ll show where your leverage liquidates you before you place it.', rule: rule('leverage', v) }
  }
  if (b === 'cost') {
    const feePct = t.size > 0 ? t.fees / t.size : 0
    const you = `${cash(t.fees)} in fees on ${whole(t.size)} of ${sym}. ${sym} had to ${long ? 'rise' : 'fall'} ${pc(feePct)} before you made anything.`
    return { you, agent: 'I skip moves too small to pay the fees.', next: 'Next time I’ll measure the fees against your take profit before you place it.', rule: rule('fees', 5) }
  }
  if (b === 'level') {
    const near = long ? c.support : c.resistance
    const dist = (p: number) => Math.abs(t.entry - p) / t.entry
    let you: string
    if (!hasRead(c)) you = `You went in at ${price(t.entry)}. I’m reading the levels as they stood at that moment.`
    else if (c.atLevel && near) you = `You went in ${pc(dist(near))} ${long ? 'above' : 'under'} ${price(near)}, a level ${sym} had respected.`
    else if (c.support && c.resistance) you = `You went in between ${price(c.support)} and ${price(c.resistance)}, ${pc(Math.min(dist(c.support), dist(c.resistance)))} from the nearest level.`
    else if (near) you = `You went in ${pc(dist(near))} from the nearest level, at ${price(near)}.`
    else you = `You went in at ${price(t.entry)} with no level near, so nothing on the chart said where you’d be wrong.`
    const agent = c.atLevel ? 'I go in at levels price has respected, like this one.' : 'I wait for a level price has respected twice.'
    return { you, agent, next: 'Next time I’ll measure how far you are from the level before you place it.', rule: rule('level', null) }
  }
  // The exit.
  const ran = heldFor(Math.max(0, (t.closed_at ?? t.opened_at) - t.opened_at))
  const you =
    t.reason === 'target'
      ? `Your take profit closed it at ${price(exit)}: ${signedCents(pnl)}, fees in.`
      : t.reason === 'stop'
        ? Math.round(pnl * 100) > 0
          ? `Your stop closed it at ${price(exit)}: ${signedCents(pnl)}. It sat past your entry, so it kept a gain.`
          : `Your stop closed it at ${price(exit)}: ${signedCents(pnl)}, the loss you chose.`
        : t.reason === 'liquidated'
          ? `Liquidated at ${price(exit)}: leverage closed it before anything else.`
          : `You closed it by hand at ${price(exit)}, ${ran} in: ${signedCents(pnl)}.${t.target == null ? ' No take profit was waiting.' : ''}`
  const agent = t.target != null ? 'I put my take profit on the order, at the next level.' : 'I set both exits before I open: the stop and a take profit.'
  return { you, agent, next: 'Next time I’ll offer a take profit at its level before you place it.', rule: rule('target', null) }
}

function habitLines(h: Habit, t: DebriefTrade, usual: number | null, feeRate: number): Lines {
  const c = t.context ?? {}
  const long = t.side === 'long'
  const pnl = t.pnl ?? 0
  const lost = pnl < -0.0005
  const rule = (key: LessonKey, value: number | null) => ({ key, value, text: ruleText(key, value) })
  if (h === 'after-loss') {
    const m = minutes(c.sinceLastMin ?? 0)
    return {
      you: lost ? `You opened ${m} after a loss. This one cost ${cents(pnl)}.` : `You opened ${m} after a loss, and this one made ${cents(pnl)}.`,
      agent: 'I wait an hour after a loss.',
      next: 'Next time I’ll count the minutes since a loss before you place it.',
      rule: rule('wait-after-loss', 60),
    }
  }
  if (h === 'chase') {
    const run = Math.abs(runInto(t) ?? 0.02)
    const v = Math.max(0.01, Math.floor(run * 200) / 200)
    const what = long ? 'run' : 'drop'
    return {
      you: lost ? `You opened ${pc(run)} into a ${what}. That entry cost ${cents(pnl)}.` : `You opened ${pc(run)} into a ${what}, and it still made ${cents(pnl)}.`,
      agent: `I skip a market that just ${long ? 'ran' : 'dropped'} ${pc(v)} in an hour.`,
      next: 'Next time I’ll measure the run before you place it.',
      rule: rule('chase', v),
    }
  }
  if (h === 'trend') {
    return {
      you: lost ? `You went ${t.side} against the 1-hour trend. It cost ${cents(pnl)}.` : `You went ${t.side} against the 1-hour trend, and it made ${cents(pnl)}.`,
      agent: 'I trade with the 1-hour trend.',
      next: 'Next time I’ll check the 1-hour trend before you place it.',
      rule: rule('trend', null),
    }
  }
  if (h === 'leverage') {
    const u = usual != null && usual < t.leverage ? usual : null
    return {
      you: u != null ? `${t.leverage}×, above your usual ${u}×: ${signedCents(pnl)}. At ${u}× the same move was ${signedCents((pnl * u) / t.leverage)}.` : `At ${t.leverage}×, a ${pc(1 / t.leverage)} move takes the whole ${whole(t.margin)}. This one: ${signedCents(pnl)}.`,
      agent: u != null ? `I stay at your usual ${u}×.` : 'I stay at 3× or less.',
      next: 'Next time I’ll measure your leverage against your usual before you place it.',
      rule: rule('leverage', u ?? 3),
    }
  }
  // A stop moved wider.
  const first = c.stopPct ?? stopPctOf(t)
  const worst0 = first != null ? lossAtStop(t.size, first, feeRate) : null
  return {
    you: !lost ? `You moved your stop wider, and this one made ${cents(pnl)}.` : worst0 != null && -pnl > worst0 + 0.005 ? `You moved your stop wider. It closed at ${signedCents(pnl)}, past the ${cash(worst0)} you first chose.` : `You moved your stop wider. It closed at ${signedCents(pnl)}.`,
    agent: 'I never move a stop wider.',
    next: 'Next time I’ll measure your stop against the level before you place it, so it doesn’t need moving.',
    rule: rule('stop-hold', null),
  }
}

/**
 * The debrief of trade `t`, your `n`th trade (1 is your first).
 * - `earlier`: your trades before it, for your usual leverage;
 * - `all`: your trades, for each rule's count;
 * - `rules`: the playbook; `waits`: times you waited at the ticket, by rule key.
 */
/** The rule of yours this trade broke: one you made, switched on before it opened, that it didn't keep. Null when it kept them all. */
export function brokeRule(t: DebriefTrade, rules: PlayRule[]): PlayRule | null {
  const standing = rules.filter(r => r.source !== 'trades' && r.active && r.at <= t.opened_at && r.key !== 'size')
  return standing.find(r => keptRule(r.key, r.value, t) === false && whatOfRule(r.key) != null) ?? null
}

export function debriefOf(
  t: DebriefTrade,
  o: { n: number; earlier: RuleTrade[]; all: RuleTrade[]; rules: PlayRule[]; waits?: Record<string, number>; feeRate?: number },
): Debrief {
  const feeRate = o.feeRate ?? TAKER_FEE
  const c = t.context ?? {}
  const usual = usualLeverage(o.earlier)
  // Only the rules you made judge your trades: the strategy's own were written from them.
  const mine = o.rules.filter(r => r.source !== 'trades')
  // A rule this trade broke, that stood when it opened, decides first.
  const broke = brokeRule(t, o.rules)
  const habit = habitOf(t, usual)
  const basic = basicFor(o.n)
  const what: DebriefKind = broke ? whatOfRule(broke.key)! : habit ? { kind: 'habit', habit } : basic ? { kind: 'course', basic } : { kind: 'move', basic: moveOf(t) }
  const lines = what.kind === 'habit' ? habitLines(what.habit, t, usual, feeRate) : basicLines(what.basic, t, feeRate)
  const label =
    what.kind === 'course'
      ? `Lesson ${o.n} of ${COURSE_N} · ${BASIC_NAME[what.basic]}`
      : what.kind === 'habit'
        ? `Habit · ${HABIT_NAME[what.habit]}`
        : broke
          ? `Your rule · ${BASIC_NAME[what.basic]}`
          : `Trade ${o.n} · ${BASIC_NAME[what.basic]}`

  // The third line: the rule for this lesson, if the playbook has one.
  const existing = broke ?? mine.find(r => r.active && r.key === lines.rule.key) ?? null
  let state: Debrief['state'] = 'new'
  let stateLine: string | null = null
  let tally: Debrief['count']
  if (existing) {
    const count = keptCount(existing, o.all, o.waits?.[existing.key] ?? 0)
    const k = existing.at <= t.opened_at ? keptRule(existing.key, existing.value, t) : null
    const pnl = t.pnl ?? 0
    if (k === false) {
      state = 'broken'
      tally = { kept: count.kept, of: count.of, cost: pnl < -0.0005 ? pnl : null }
      stateLine = `You broke your rule: ${lowerFirst(existing.text)}${pnl < -0.0005 ? ` It cost ${cents(pnl)}.` : ''} Broken ${count.of - count.kept} of ${count.of}.`
    } else if (k === true) {
      state = 'kept'
      tally = { kept: count.kept, of: count.of, cost: null }
      stateLine = `You kept your rule: ${lowerFirst(existing.text)} Kept ${count.kept} of ${count.of}.`
    } else if (existing.tradeId != null && existing.tradeId === t.id) {
      state = 'made'
      stateLine = `Written into the playbook. I’ll hold us both to it.`
    } else {
      state = 'standing'
      stateLine = `Already in the playbook${existing.fromTrade ? `, from trade ${existing.fromTrade}` : ''}: ${lowerFirst(existing.text)}`
    }
  }
  return { label, what, ...lines, state, stateLine, ...(tally ? { count: tally } : {}), existing, pending: !hasRead(c) }
}

/**
 * The rule a lesson offers, in a line about the agent: "Next time I'll measure the run before you place it." becomes
 * "Next time, it measures the run."
 */
export function offerOf(next: string): string {
  const m = next.match(/^Next time,? I(?:’|')ll (\S+) (.*)$/)
  if (!m) return next
  const v = m[1]
  const verb = /(s|sh|ch|x|z)$/.test(v) ? `${v}es` : /[^aeiou]y$/.test(v) ? `${v.slice(0, -1)}ies` : `${v}s`
  const rest = m[2].replace(/ before you place it(?=[,.])/, '')
  return `Next time, it ${verb} ${rest}`
}

/** The course's line for one of your first five trades: that basic, on that trade's own numbers. */
export function lessonLine(n: number, t: DebriefTrade, feeRate = TAKER_FEE): { name: string; you: string } | null {
  const b = basicFor(n)
  if (!b) return null
  return { name: BASIC_NAME[b], you: basicLines(b, t, feeRate).you }
}

/** A figure the lesson puts on the trade's chart: a price, and what it says there. */
export type LessonTag = { price: number; text: string; tone: 'down' | 'up' | 'agent' | 'ink'; /** Where it sits: on its own line across the chart, at the entry, or at the exit. */ at: 'line' | 'entry' | 'exit' }

/**
 * The course's lesson in one line (17 Dec, the clean round), with the figure it puts on the trade's chart. The longer
 * line (`lessonLine`) stays behind "Its words". Same numbers, from the trade itself.
 */
export function lessonShort(n: number, t: DebriefTrade, feeRate = TAKER_FEE): { name: string; line: string; tag: LessonTag | null } | null {
  const b = basicFor(n)
  return b ? lessonShortOf(b, t, feeRate) : null
}

/** The same, for a basic by name: a lesson that comes round again after the first five. */
export function lessonShortOf(b: Basic, t: DebriefTrade, feeRate = TAKER_FEE): { name: string; line: string; tag: LessonTag | null } {
  const name = BASIC_NAME[b]
  const c = t.context ?? {}
  const long = t.side === 'long'
  const pnl = t.pnl ?? 0
  const stopPct = stopPctOf(t)
  const worst = stopPct != null ? lossAtStop(t.size, stopPct, feeRate) : null
  const exit = t.exit ?? t.entry
  if (b === 'stop') {
    if (t.stop == null || worst == null) return { name, line: `No stop on this one, so all ${whole(t.margin)} was at risk.`, tag: null }
    return { name, line: 'Your stop set the most this trade could lose.', tag: { price: t.stop, text: `Stop ${price(t.stop)} · −${cents(worst)} at most`, tone: 'down', at: 'line' } }
  }
  if (b === 'leverage') {
    const away = 1 / Math.max(1, t.leverage)
    const liq = long ? t.entry * (1 - away) : t.entry * (1 + away)
    if (t.reason === 'liquidated') return { name, line: `At ${t.leverage}×, a ${pc(away)} move took all ${whole(t.margin)}.`, tag: { price: liq, text: `Liquidation ${price(liq)}`, tone: 'down', at: 'line' } }
    return { name, line: `At ${t.leverage}×, liquidation was ${pc(away)} away.`, tag: { price: liq, text: `Liquidation ${price(liq)} · ${long ? '−' : '+'}${pc(away)}`, tone: 'down', at: 'line' } }
  }
  if (b === 'cost') return { name, line: `This trade paid ${cents(t.fees)} to open and close.`, tag: { price: t.entry, text: `fees ${cents(t.fees)}`, tone: 'ink', at: 'entry' } }
  if (b === 'level') {
    const near = long ? c.support : c.resistance
    if (!hasRead(c)) return { name, line: `You went in at ${price(t.entry)}.`, tag: null }
    if (c.atLevel && near) return { name, line: `You went in ${pc(Math.abs(t.entry - near) / t.entry)} ${long ? 'above' : 'under'} a level ${t.symbol} had respected.`, tag: { price: near, text: `level ${price(near)}`, tone: 'agent', at: 'line' } }
    const levels = [c.support, c.resistance].filter((p): p is number => p != null)
    if (!levels.length) return { name, line: 'You went in with no level near.', tag: null }
    const nearest = levels.sort((a, b2) => Math.abs(t.entry - a) - Math.abs(t.entry - b2))[0]
    return { name, line: `You went in ${pc(Math.abs(t.entry - nearest) / t.entry)} from the nearest level.`, tag: { price: nearest, text: `level ${price(nearest)}`, tone: 'agent', at: 'line' } }
  }
  // The exit, against what the stop put at risk.
  if (worst != null && worst > 0.0005) {
    const r = pnl / worst
    if (pnl > 0.0005) return { name, line: `You closed at ${r.toFixed(1)} times what you risked.`, tag: { price: exit, text: `${r.toFixed(1)}× what you risked`, tone: 'up', at: 'exit' } }
    const share = Math.min(1, Math.abs(r))
    return { name, line: share >= 0.995 ? 'You lost what you risked, and no more.' : `You lost ${pc(share)} of what you risked.`, tag: { price: exit, text: `${pc(share)} of the risk`, tone: 'down', at: 'exit' } }
  }
  const ran = heldFor(Math.max(0, (t.closed_at ?? t.opened_at) - t.opened_at))
  return { name, line: t.reason === 'target' ? 'Your take profit closed it.' : `You closed it by hand, ${ran} in, with no stop set.`, tag: null }
}

/** Your trades, oldest first, each with its place: what every debrief counts from. */
export function numbered<T extends Pick<RuleTrade, 'opened_at' | 'id'>>(trades: T[]): { t: T; n: number }[] {
  return [...trades].sort((a, b) => a.opened_at - b.opened_at || a.id - b.id).map((t, i) => ({ t, n: i + 1 }))
}

/** A trade from the book or the API, shaped for the debrief: fees summed, the context parsed. */
export type BookTrade = {
  id: number
  symbol: string
  side: 'long' | 'short'
  leverage: number
  margin: number
  size: number
  entry: number
  exit: number | null
  stop: number | null
  target: number | null
  pnl: number | null
  fee_open: number
  fee_close: number | null
  opened_at: number
  closed_at: number | null
  reason?: string | null
  context: unknown
}
export function asDebriefTrade(p: BookTrade): DebriefTrade {
  let ctx: RuleCtx | null = null
  if (typeof p.context === 'string') {
    try {
      ctx = JSON.parse(p.context) as RuleCtx
    } catch {
      ctx = null
    }
  } else if (p.context && typeof p.context === 'object') ctx = p.context as RuleCtx
  const reason = p.reason === 'stop' || p.reason === 'target' || p.reason === 'liquidated' ? p.reason : p.reason ? 'manual' : null
  return {
    id: p.id,
    symbol: p.symbol,
    side: p.side,
    leverage: p.leverage,
    margin: p.margin,
    size: p.size,
    entry: p.entry,
    exit: p.exit,
    stop: p.stop,
    target: p.target,
    pnl: p.pnl,
    fees: (p.fee_open ?? 0) + (p.fee_close ?? 0),
    opened_at: p.opened_at,
    closed_at: p.closed_at,
    reason,
    context: ctx,
  }
}

const NUM = ['No', 'One', 'Two', 'Three', 'Four', 'Five']
/**
 * The course's tuition, capped before it starts: what the trades left in it can lose at most at their stops
 * under your limits (each is held to your per-trade limit, a share of the account). `on`: the deposit it's
 * worked out on, when the account is still empty. Null once the course is done.
 */
export function tuitionLine(equity: number, riskPct: number, done: number, on: number | null = null): string | null {
  const left = COURSE_N - Math.max(0, done)
  if (left <= 0 || riskPct <= 0) return null
  const per = Math.floor(Math.max(0, on ?? equity) * riskPct * 100) / 100
  if (per <= 0) return null
  const all = Math.round(per * left * 100) / 100
  const what = left === COURSE_N ? 'Your first five trades are the course.' : `${NUM[left]} ${left === 1 ? 'trade' : 'trades'} left in the course.`
  return `${what} With your limits${on != null ? ` on ${whole(on)}` : ''} ${left === 1 ? 'it' : 'they'} can lose at most ${whole(all)} at ${left === 1 ? 'its stop' : 'their stops'}.`
}

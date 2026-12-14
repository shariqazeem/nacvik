import { cash, cents, habitOf, usualLeverage, type Basic, type DebriefTrade } from './debrief'
import { ruleWords, runInto, sourceWords, stopPctOf, type PlayRule, type RuleCtx, type RuleKey } from './rules'

/**
 * The ticket remembers. While you write an order, the machine works out the context the trade would open
 * with and checks it against your own trades, in this order, and only the first match speaks:
 *
 *   1. after a loss: your last close was a loss, under an hour ago (or under your rule's wait);
 *   2. chasing: the market just ran your way and you're not at a level;
 *   3. against the 1-hour trend;
 *   4. leverage: above your usual, or 10× and over;
 *   5. the stop: wider than your rule, or just inside the nearest level;
 *   then the rules you made that only a draft can break: a take profit, its size against the fees, the level.
 *
 * It measures, it never refuses: one ruler on the chart, one line in your dollars, and two quiet controls
 * (watch the trade that taught it, or wait). Your limits and the price check stay the only things that refuse
 * an order. Also the course's first measure: before each of your first five trades, the lesson it is about.
 */

export type CheckKind = 'after-loss' | 'chase' | 'trend' | 'leverage' | 'stop' | 'target' | 'fees' | 'level'
/** The rule each check counts toward: waiting at the ticket keeps it. */
export const CHECK_RULE: Record<CheckKind, RuleKey> = { 'after-loss': 'wait-after-loss', chase: 'chase', trend: 'trend', leverage: 'leverage', stop: 'stop-max', target: 'target', fees: 'fees', level: 'level' }

/** The order you're writing, as the ticket has it now. */
export type CheckDraft = {
  symbol: string
  side: 'long' | 'short'
  lev: number
  margin: number
  size: number
  /** The price it would open at. */
  price: number
  stop: number
  /** What it loses at the stop, fees in (positive dollars). */
  stopUsd: number
  target: number | null
  /** One fee, in dollars (open or close). */
  fee: number
  liq: number
}
export type CheckLevel = { price: number; role: 'support' | 'resistance'; touches: number }

export type Ruler = { a: number; b: number; label: string; tone: 'down' | 'up' | 'agent' | 'ink' }
export type Check = {
  kind: CheckKind
  /** The rule it counts toward. */
  key: RuleKey
  line: string
  ruler: Ruler | null
  /** The rule you made that this draft would break, if any. */
  rule: PlayRule | null
  /** The trade that taught it: the newest of yours like this one, to watch. */
  watch: { id: number; n: number } | null
  /** Your trades like this one, and what they made together. */
  like: { n: number; pnl: number } | null
}

const pc = (f: number) => {
  const x = Math.abs(f) * 100
  return `${x < 0.1 ? x.toFixed(2) : x < 10 ? x.toFixed(1) : x.toFixed(0)}%`.replace(/\.0%$/, '%')
}
const minutes = (m: number) => (m <= 1 ? 'a minute' : `${Math.round(m)} minutes`)
const tradesWord = (n: number) => (n === 1 ? 'Your one trade like that' : `Your ${n} trades like that`)
const madeOrLost = (pnl: number) => (pnl < -0.0005 ? `lost ${cents(pnl)}` : pnl > 0.0005 ? `made ${cents(pnl)}` : 'came out even')

/** The nearest level on the stop's side of the price: support under a long, resistance over a short. */
export function levelBehind(side: 'long' | 'short', price: number, levels: CheckLevel[]): CheckLevel | null {
  const c = levels.filter(l => (side === 'long' ? l.price < price : l.price > price))
  c.sort((a, b) => Math.abs(a.price - price) - Math.abs(b.price - price))
  return c[0] ?? null
}
/** The nearest level ahead of the price, in the trade's direction. */
export function levelAhead(side: 'long' | 'short', price: number, levels: CheckLevel[]): CheckLevel | null {
  const c = levels.filter(l => (side === 'long' ? l.price > price : l.price < price))
  c.sort((a, b) => Math.abs(a.price - price) - Math.abs(b.price - price))
  return c[0] ?? null
}

function likeOf(history: { t: DebriefTrade; n: number }[], pick: (t: DebriefTrade) => boolean): { like: { n: number; pnl: number } | null; watch: { id: number; n: number } | null } {
  const xs = history.filter(x => pick(x.t))
  if (!xs.length) return { like: null, watch: null }
  const last = xs[xs.length - 1]
  return { like: { n: xs.length, pnl: xs.reduce((s, x) => s + (x.t.pnl ?? 0), 0) }, watch: { id: last.t.id, n: last.n } }
}

/**
 * The first pattern this draft repeats, or null. `ctx` is the context the trade would open with (the same
 * function a real trade's context comes from); `history` is your closed trades, oldest first, numbered.
 */
export function checkOf(d: CheckDraft, ctx: RuleCtx, history: { t: DebriefTrade; n: number }[], rules: PlayRule[], levels: CheckLevel[] = []): Check | null {
  const mine = rules.filter(r => r.active && r.source !== 'trades')
  const ruleFor = (key: RuleKey) => mine.find(r => r.key === key) ?? null
  const long = d.side === 'long'
  const stopRuler: Ruler = { a: d.price, b: d.stop, label: `−${cash(d.stopUsd)} at your stop`, tone: 'down' }
  const usual = usualLeverage(history.map(x => x.t))

  // 1. After a loss.
  const waitRule = ruleFor('wait-after-loss')
  const wait = waitRule?.value ?? 60
  if (ctx.lastResult === 'loss' && ctx.sinceLastMin != null && ctx.sinceLastMin < wait) {
    const m = Math.max(0, ctx.sinceLastMin)
    const prev = history[history.length - 1]?.t
    const { like, watch } = likeOf(history, t => t.context?.lastResult === 'loss' && t.context?.sinceLastMin != null && t.context.sinceLastMin < 60)
    const first = `This is ${minutes(m)} after a loss${prev ? ` on ${prev.symbol}` : ''}.`
    const second = like ? `${tradesWord(like.n)} ${madeOrLost(like.pnl)}.` : waitRule ? `${ruleWords(waitRule)}` : prev?.pnl != null ? `That one lost ${cents(prev.pnl)}. I wait an hour after a loss.` : 'I wait an hour after a loss.'
    // With no trade like this one yet, the loss itself is the one to watch.
    const last = history[history.length - 1]
    return { kind: 'after-loss', key: 'wait-after-loss', line: `${first} ${second}`, ruler: { ...stopRuler, label: `${Math.max(1, Math.round(m))} min after a loss` }, rule: waitRule, watch: watch ?? (last ? { id: last.t.id, n: last.n } : null), like }
  }

  // 2. Chasing: a run your way, and not at a level.
  const chaseRule = ruleFor('chase')
  const run = runInto({ side: d.side, context: ctx })
  const chased = ctx.atLevel !== true && run != null && (ctx.chased === true || (chaseRule?.value != null && run >= chaseRule.value))
  if (chased && run != null) {
    const lvl = levelBehind(d.side, d.price, levels)
    const gap = lvl ? Math.abs(d.price - lvl.price) / d.price : null
    const { like, watch } = likeOf(history, t => habitOf(t, null) === 'chase')
    const first = `${d.symbol} ${long ? 'ran' : 'fell'} ${pc(run)} in the last hour.`
    const second = like
      ? `${tradesWord(like.n)} ${madeOrLost(like.pnl)}.`
      : lvl && gap != null
        ? `The level is ${pc(gap)} ${long ? 'below' : 'above'}. A pullback to it costs you ${cash(d.size * gap)}.`
        : chaseRule
          ? ruleWords(chaseRule)
          : `A pullback of that size costs you ${cash(d.size * run)}.`
    const ruler: Ruler = lvl && gap != null ? { a: d.price, b: lvl.price, label: `${pc(gap)} to the level`, tone: 'agent' } : { a: d.price / (1 + (long ? run : -run)), b: d.price, label: `${pc(run)} in an hour`, tone: 'agent' }
    return { kind: 'chase', key: 'chase', line: `${first} ${second}`, ruler, rule: chaseRule, watch, like }
  }

  // 3. Against the 1-hour trend.
  if (ctx.withTrend === false) {
    const trendRule = ruleFor('trend')
    const { like, watch } = likeOf(history, t => t.context?.withTrend === false)
    const first = `This ${d.side} is against ${d.symbol}’s 1-hour trend, which is ${ctx.trend === 'up' ? 'up' : 'down'}.`
    const atr = ctx.atr1h != null && ctx.atr1h > 0 ? ctx.atr1h : null
    const second = like ? `${tradesWord(like.n)} ${madeOrLost(like.pnl)}.` : trendRule ? ruleWords(trendRule) : atr ? `A normal hour the trend’s way is ${pc(atr)}: ${cash(d.size * atr)} against you.` : `If the trend carries on, your stop costs ${cash(d.stopUsd)}.`
    const ruler: Ruler = atr ? { a: d.price, b: long ? d.price * (1 - atr) : d.price * (1 + atr), label: `${pc(atr)} in a normal hour`, tone: 'down' } : { ...stopRuler, label: 'against the trend' }
    return { kind: 'trend', key: 'trend', line: `${first} ${second}`, ruler, rule: trendRule, watch, like }
  }

  // 4. Leverage above your usual, or 10× and over.
  const levRule = ruleFor('leverage')
  const levCap = levRule?.value ?? null
  if ((levCap != null && d.lev > levCap + 1e-9) || (usual != null && d.lev > usual + 1e-9) || d.lev >= 10) {
    const base = levCap ?? usual ?? 3
    const { like, watch } = likeOf(history, t => t.leverage > base + 1e-9)
    const liqDist = Math.abs(d.price - d.liq) / d.price
    const first = levCap != null && d.lev > levCap ? `${d.lev}× is over your rule, ${sourceWords(levRule!)}: ${base}× at most.` : usual != null && d.lev > usual ? `${d.lev}× is above your usual ${usual}×.` : `At ${d.lev}×, a ${pc(liqDist)} move liquidates you.`
    const second = like ? `${tradesWord(like.n).replace(' like that', ` above ${base}×`)} ${madeOrLost(like.pnl)}.` : `At ${base}× the same stop risks ${cash((d.stopUsd * base) / d.lev)}.`
    return { kind: 'leverage', key: 'leverage', line: `${first} ${second}`, ruler: { a: d.price, b: d.liq, label: `${pc(liqDist)} to liquidation`, tone: 'down' }, rule: levRule, watch, like }
  }

  // 5. The stop: wider than your rule, or just inside the nearest level.
  const stopRule = ruleFor('stop-max')
  const stopPct = Math.abs(d.price - d.stop) / d.price
  if (stopRule?.value != null && stopPct > stopRule.value + 0.0005) {
    const extra = d.size * (stopPct - stopRule.value)
    const { like, watch } = likeOf(history, t => {
      const s = stopPctOf(t)
      return s != null && s > stopRule.value! + 0.0005
    })
    const second = like ? `${tradesWord(like.n).replace(' like that', ' with a wider stop')} ${madeOrLost(like.pnl)}.` : `That’s ${cash(extra)} more at the stop.`
    return { kind: 'stop', key: 'stop-max', line: `Your stop is ${pc(stopPct)} away. ${ruleWords(stopRule)} ${second}`, ruler: stopRuler, rule: stopRule, watch, like }
  }
  const guard = levels.find(l => (long ? l.price < d.price && d.stop > l.price : l.price > d.price && d.stop < l.price) && Math.abs(d.stop - l.price) / l.price < 0.006)
  if (guard) {
    const inside = Math.abs(d.stop - guard.price) / guard.price
    return {
      kind: 'stop',
      key: 'stop-max',
      line: `Your stop is ${pc(inside)} ${long ? 'above' : 'under'} a level price ${guard.role === 'support' ? 'held' : 'turned at'} ${guard.touches === 2 ? 'twice' : `${guard.touches} times`}. A test of that level hits it first.`,
      ruler: { a: d.stop, b: guard.price, label: `${pc(inside)} inside the level`, tone: 'down' },
      rule: stopRule,
      watch: null,
      like: null,
    }
  }

  // The rules you made that only a draft can break.
  const targetRule = ruleFor('target')
  if (targetRule && d.target == null) return { kind: 'target', key: 'target', line: `${ruleWords(targetRule)} This one has none yet.`, ruler: null, rule: targetRule, watch: null, like: null }
  const feesRule = ruleFor('fees')
  if (feesRule?.value != null && d.target != null && d.size > 0) {
    const win = Math.abs(d.target - d.price) / d.price
    const fees = (2 * d.fee) / d.size
    if (win < feesRule.value * fees - 1e-9) return { kind: 'fees', key: 'fees', line: `${ruleWords(feesRule)} This take profit is worth ${(win / fees).toFixed(1).replace(/\.0$/, '')}× the fees.`, ruler: { a: d.price, b: d.target, label: `${cash(d.size * win - 2 * d.fee)} after fees`, tone: 'up' }, rule: feesRule, watch: null, like: null }
  }
  const levelRule = ruleFor('level')
  if (levelRule && ctx.atLevel === false) {
    const lvl = levelBehind(d.side, d.price, levels)
    const gap = lvl ? Math.abs(d.price - lvl.price) / d.price : null
    return { kind: 'level', key: 'level', line: `${ruleWords(levelRule)}${lvl && gap != null ? ` ${d.symbol} is ${pc(gap)} from it.` : ''}`, ruler: lvl ? { a: d.price, b: lvl.price, label: `${pc(gap!)} to the level`, tone: 'agent' } : null, rule: levelRule, watch: null, like: null }
  }
  return null
}

/**
 * The course's first measure, before each of your first five trades: the lesson it is about, on this order's
 * numbers. Lesson 2 (leverage) is the liquidation measure the ticket already makes, so it returns null.
 */
export function lessonLead(b: Basic, d: CheckDraft, levels: CheckLevel[], fmt: (p: number) => string): { ruler: Ruler; line: string } | { say: string } | null {
  const long = d.side === 'long'
  if (b === 'stop') return { ruler: { a: d.price, b: d.stop, label: `−${cash(d.stopUsd)} at your stop`, tone: 'down' }, line: `If price gets to ${fmt(d.stop)}, this trade loses ${cash(d.stopUsd)}, fees in. You choose that number before you open.` }
  if (b === 'leverage') return null
  if (b === 'cost') {
    const be = d.size > 0 ? (2 * d.fee) / d.size : 0
    const p = long ? d.price * (1 + be) : d.price * (1 - be)
    return { ruler: { a: d.price, b: p, label: `${pc(be)} to break even`, tone: 'ink' }, line: `${cash(2 * d.fee)} in fees, open and close. ${d.symbol} has to ${long ? 'rise' : 'fall'} ${pc(be)} before you make anything.` }
  }
  if (b === 'level') {
    const lvl = levelBehind(d.side, d.price, levels)
    if (!lvl) return { say: `No level here ${d.symbol} has respected twice yet. Waiting for one is a decision too.` }
    const gap = Math.abs(d.price - lvl.price) / d.price
    return { ruler: { a: d.price, b: lvl.price, label: `${pc(gap)} to the level`, tone: 'agent' }, line: `${fmt(lvl.price)} is a level price ${lvl.role === 'support' ? 'held' : 'turned at'}, ${pc(gap)} ${long ? 'below' : 'above'}. In near it, your stop can sit just past it.` }
  }
  // The exit: your take profit, or the next level in the trade's direction.
  if (d.target != null) {
    const win = Math.abs(d.target - d.price) / d.price
    const usd = d.size * win - 2 * d.fee
    return { ruler: { a: d.price, b: d.target, label: `+${cash(usd)} at take profit`, tone: 'up' }, line: `Your take profit at ${fmt(d.target)} closes it at +${cash(usd)}, fees in. Decided now, not in the moment.` }
  }
  const next = levelAhead(d.side, d.price, levels)
  if (!next) return { say: 'No take profit yet, and no level ahead to set one at. Set one before you place it: decided now, not in the moment.' }
  const dist = Math.abs(next.price - d.price) / d.price
  const usd = d.size * dist - 2 * d.fee
  return { ruler: { a: d.price, b: next.price, label: `+${cash(usd)} at the level`, tone: 'up' }, line: `No take profit yet. The next level is ${pc(dist)} ${long ? 'up' : 'down'}: +${cash(usd)} there, fees in.` }
}

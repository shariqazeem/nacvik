import { andList } from '@/lib/client/format'
import type { Rule, Strategy } from './learn'
import { besideWords, goalSays, hoursWords, leaveWords, onlyStops, stopSays, targetSays } from './own'
import { wayWords } from './ways'

/**
 * A strategy's sentences, kept true. Whoever wrote them (plain arithmetic, Claude, you in your own words, someone who
 * passed theirs on), your rules and your edits are laid over the numbers later, and a sentence from before would then say
 * one thing while it trades another. Here each is worked out again from what it trades now: for its pages, for what it
 * answers when you ask, for Claude when it judges a setup, and for a strategy passed on. Pure, for the screens too.
 */

/** The settings a sentence can be about. */
export type Key = 'sides' | 'entry' | 'trend' | 'stop' | 'target' | 'leverage' | 'wait' | 'where' | 'pairs' | 'day' | 'size' | 'chase'

const pc = (x: number) => `${Number((x * 100).toFixed(2))}%`
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/**
 * Each rule in words, from the numbers it trades. The one place they are written: what you read before you give it, on
 * the Agent page, on your public page and in a link is this.
 */
export const SAYS = {
  entry: (s: Pick<Strategy, 'sides' | 'entry' | 'rsi' | 'rangeH' | 'own'>) => {
    const ways = (['long', 'short'] as const).filter(x => s.sides.includes(x)).map(side => wayWords(s, side, '').replace(/ {2,}/g, ' ').trim())
    // Conditions of your own can be long: a sentence for each side.
    return s.entry === 'own' ? ways.map(w => `${cap(w)}.`).join(' ') : `${cap(ways.join(', and '))}.`
  },
  beside: (s: Pick<Strategy, 'sides' | 'own'>) => besideWords(s.own ?? {}, s.sides) ?? '',
  hours: (s: Pick<Strategy, 'own'>) => hoursWords(s.own ?? {}) ?? '',
  leave: (s: Pick<Strategy, 'sides' | 'own'>) => leaveWords(s.own ?? {}, s.sides) ?? '',
  trend: (s: Pick<Strategy, 'withTrendOnly'>) => (s.withTrendOnly ? 'Only with the 1-hour trend.' : 'With or against the 1-hour trend.'),
  stop: (s: Pick<Strategy, 'stopPct'> & Partial<Pick<Strategy, 'sides' | 'own'>>) => (s.own?.stop ? stopSays(s.own.stop, s.sides ?? [], s.stopPct) : `Stop ${pc(s.stopPct)} away, on every trade.`),
  target: (s: Pick<Strategy, 'targetPct'> & Partial<Pick<Strategy, 'sides' | 'stopPct' | 'own'>>) => (s.own?.target ? goalSays(s.own.target, s.sides ?? [], s.targetPct) : s.own?.stop?.r ? targetSays(s.own.stop, s.stopPct ?? 0) : `Take profit ${pc(s.targetPct)} away.`),
  leverage: (s: Pick<Strategy, 'leverage'>) => `${s.leverage}× leverage.`,
  wait: (s: Pick<Strategy, 'cooldownMin' | 'own' | 'anyLoss'>) => `After a ${onlyStops(s) ? 'stop' : 'loss'}, wait ${plural(s.cooldownMin, 'minute')}.`,
  chase: (s: Pick<Strategy, 'maxMove1h'>) => `Skip a pair that already moved ${pc(s.maxMove1h)} that way in the last hour.`,
}
type Says = keyof typeof SAYS

/** What changed a rule after its strategy was written: one of your own rules, your edit, or a change it found and you took. */
export const CHANGED_BY = { rule: 'from your own rule', edit: 'from your edit', change: 'from your change' } as const
/** The strategy after each thing laid over it, in order, and what that was. */
export type Step = { to: Strategy; by: keyof typeof CHANGED_BY }

// ---- which setting a sentence is about ----

const numbers = (text: string, unit: string) => [...text.matchAll(new RegExp(`(\\d+(?:\\.\\d+)?)\\s?${unit}`, 'gi'))].map(m => Number(m[1]))
const close = (xs: number[], x: number) => xs.some(y => Math.abs(y - x) < 0.06)

/** Which settings a rule in someone's words is about: only where it says the same thing the setting does. */
export function about(text: string, s: Pick<Strategy, 'sides' | 'entry' | 'withTrendOnly' | 'stopPct' | 'targetPct' | 'leverage' | 'cooldownMin' | 'maxPerDay'>): Key[] {
  const has = (re: RegExp) => re.test(text)
  const pct = numbers(text, '%')
  const out: Key[] = []
  if (s.sides.length === 1 && has(new RegExp(`\\b(only (go |goes |trade |take )?${s.sides[0]}|${s.sides[0]}s? only)\\b`, 'i'))) out.push('sides')
  const way = { level: /level|support|resistance/i, trend: /trend|pullback|\bdip|bounce/i, breakout: /break(s|out|ing)?\b/i, reversal: /\bRSI\b/, own: null }[s.entry]
  if (way && has(way)) out.push('entry')
  else if (s.withTrendOnly && has(/1-hour trend|with the trend/i)) out.push(s.entry === 'trend' ? 'entry' : 'trend')
  if (has(/\bstop/i) && !has(/wider|widen|further|move/i) && close(pct, s.stopPct * 100)) out.push('stop')
  if (has(/take profit|target|profit at/i) && close(pct, s.targetPct * 100)) out.push('target')
  if (numbers(text, '[×x]').includes(s.leverage)) out.push('leverage')
  if (has(/after (a|any|each|every) los/i) && (has(/\b(an|one|1) hour/i) ? s.cooldownMin === 60 : numbers(text, 'min').includes(s.cooldownMin) || numbers(text, 'hour').includes(s.cooldownMin / 60))) out.push('wait')
  if (has(/(a|per|each) day/i) && numbers(text, 'trades?').includes(s.maxPerDay)) out.push('where')
  return out
}

/** The arithmetic's own lines, by the setting they're about. The ones that are a rule of their own are said as one. */
export const LINE_OF: Record<string, Key> = { sides: 'sides', trend: 'trend', entry: 'entry', stop: 'stop', take: 'target', leverage: 'leverage', wait: 'wait', where: 'where', pairs: 'pairs', day: 'day', target: 'target', size: 'size', chase: 'chase' }
/** Its lines no setting changes: on habits of yours (lib/agent/learn.ts), what you said has to be true, when, and what closes a trade. */
const HABITS = ['marks', 'exits', 'stop-hold', 'beside', 'hours', 'leave']
/** "Never chase a big move" is the arithmetic's line on how it goes in, and about the move. */
export const isChase = (l: Pick<Rule, 'key' | 'text'>) => l.key === 'entry' && /\bchase\b/i.test(l.text)

/** Words that say a sentence bears on a setting, whatever it says about it. */
const BEARS: Record<Exclude<Says, 'beside' | 'hours' | 'leave'> | 'sides', RegExp> = {
  sides: /\b(long|short|buy|sell|fade)(s|ing)?\b/i,
  entry: /\b(levels?|support|resistance|break(s|out|outs|ing)?|RSI|pullbacks?|dips?|bounces?|retests?|range)\b/i,
  trend: /\btrends?\b/i,
  stop: /\bstops?\b/i,
  target: /\b(take[- ]?profits?|targets?|profit at)\b/i,
  leverage: /\bleverage\b|\d\s?[×x](?!\w)/i,
  wait: /\bafter (a|an|any|each|every|one|two) los|\bcool/i,
  chase: /\bchas(e|es|ing)\b|\balready (moved|ran|run)\b|\bspikes?\b/i,
}

/** Whether a line bears on a setting: by its key when our own code wrote it, by its words when someone else did. */
export function bearsOn(l: Pick<Rule, 'key' | 'text'>, key: keyof typeof BEARS): boolean {
  const own = l.key.replace(/^said-/, '')
  if (HABITS.includes(own)) return false
  if (own in LINE_OF) {
    if (isChase(l)) return key === 'chase'
    // How it goes in names the side; "SOL first, long only" does too.
    if (key === 'sides') return own === 'sides' || own === 'entry' || (own === 'where' && BEARS.sides.test(l.text))
    return LINE_OF[own] === key
  }
  // "Never move a stop further away" is a habit, whatever the stop; with the stop's distance in it, it's about that.
  return BEARS[key].test(l.text) && !(key === 'stop' && /\b(wider|widen|further|move|moves|moved)\b/i.test(l.text) && !numbers(l.text, '%').length)
}

// ---- what a change of yours leaves true ----

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6
/** The settings that differ. Going in with the trend is always with it, so the trend only counts where it changes anything. */
export function movedIn(a: Strategy, b: Strategy): (keyof typeof BEARS)[] {
  const trend = (s: Strategy) => s.entry === 'trend' || s.withTrendOnly
  const out: (keyof typeof BEARS)[] = []
  if (a.sides.length !== b.sides.length || a.sides.some(x => !b.sides.includes(x))) out.push('sides')
  if (a.entry !== b.entry) out.push('entry')
  if (trend(a) !== trend(b)) out.push('trend')
  const [x, y] = [a.own?.stop, b.own?.stop]
  const [p, q] = [a.own?.target, b.own?.target]
  // A stop the chart sets is another stop, however far either goes; so is a take profit that goes by it.
  if (!near(a.stopPct, b.stopPct) || Boolean(x) !== Boolean(y)) out.push('stop')
  if (!near(a.targetPct, b.targetPct) || x?.r !== y?.r || x?.least !== y?.least || Boolean(p) !== Boolean(q) || p?.least !== q?.least) out.push('target')
  if (a.leverage !== b.leverage) out.push('leverage')
  if (a.cooldownMin !== b.cooldownMin || onlyStops(a) !== onlyStops(b)) out.push('wait')
  if (!near(a.maxMove1h, b.maxMove1h)) out.push('chase')
  return out
}

/** Its lines, without the ones that bear on what changed since they were written. */
export function stillTrue(was: Strategy, now: Strategy): Rule[] {
  const moved = movedIn(was, now)
  return (was.lines ?? []).filter(l => !moved.some(k => bearsOn(l, k)))
}

/**
 * The lines of a strategy written from trades (by plain arithmetic or by Claude), as it trades now. What your rules or
 * your edit moved is said from its number, and says whose it is. A line that bears on it goes, however it puts it; what
 * else that line said is said from its number too, so nothing it trades by goes unsaid. The rest stands as it was
 * written, but for a headline on how it goes in when that changed.
 */
export function rewritten(was: Strategy, steps: readonly Step[]): Pick<Strategy, 'lines' | 'rules' | 'headline'> {
  const { lines, rules, headline } = was
  const now = steps[steps.length - 1]?.to ?? was
  const moved = movedIn(was, now)
  if (!moved.length) return { lines, rules, headline }
  const all: Rule[] = lines?.length ? lines : rules.map((text, i) => ({ key: `rule-${i}`, text }))
  const gone = all.filter(l => moved.some(k => bearsOn(l, k)))
  const left = all.filter(l => !gone.includes(l))
  const unsaid = (k: keyof typeof BEARS) => moved.includes(k) || (gone.some(l => bearsOn(l, k)) && !left.some(l => bearsOn(l, k)))
  /** Which of them moved it last. */
  const by = (keys: (keyof typeof BEARS)[]) => {
    let from = was
    let last: Step['by'] | null = null
    for (const s of steps) {
      if (movedIn(from, s.to).some(k => keys.includes(k))) last = s.by
      from = s.to
    }
    return last && moved.some(k => keys.includes(k)) ? { from: CHANGED_BY[last] } : {}
  }
  const said: Rule[] = []
  // How it goes in names its sides: one sentence for both.
  if (unsaid('entry') || unsaid('sides')) said.push({ key: 'entry', text: SAYS.entry(now), ...by(['entry', 'sides']) })
  if (now.entry !== 'trend' && unsaid('trend')) said.push({ key: 'trend', text: SAYS.trend(now), ...by(['trend']) })
  for (const k of ['stop', 'target', 'leverage', 'wait', 'chase'] as const) if (unsaid(k)) said.push({ key: k === 'target' ? 'take' : k, text: SAYS[k](now), ...by([k]) })
  // Where it looks first, and how often, without the side.
  const where = gone.find(l => l.key === 'where')
  if (where) said.push({ ...where, text: `${andList(now.markets.map(m => m.symbol))} first. ${plural(now.maxPerDay, 'trade')} a day at most.` })
  const next = [...said, ...left]
  return { lines: lines?.length ? next : lines, rules: next.map(l => l.text), headline: moved.some(k => k === 'entry' || k === 'sides' || k === 'trend') ? undefined : headline }
}

/**
 * The lines of a strategy given in words, as it trades them now: each one your own rules or your edit changed is said
 * again from its number, and says whose it is. One they add gets its line; one that no longer holds for the side it
 * goes loses it.
 */
export function restated(given: Strategy, steps: readonly Step[]): Pick<Strategy, 'lines' | 'rules'> {
  let lines = given.lines ?? []
  let was = given
  const says = (l: Rule) => SAYS[l.key.replace(/^said-/, '') as Says]
  const missing = (k: Says) => lines.length > 0 && !lines.some(l => l.key === `said-${k}`)
  for (const { to, by } of steps) {
    lines = lines.map(l => {
      const text = says(l)?.(to)
      return !text || text === says(l)(was) ? l : { key: l.key, text, from: CHANGED_BY[by] }
    })
    const add = (k: Says, at: number) => (lines = [...lines.slice(0, at), { key: `said-${k}`, text: SAYS[k](to), from: CHANGED_BY[by] }, ...lines.slice(at)])
    // Going in with the trend has no line for it, and neither has a signal of your own while you said nothing of a trend:
    // another way in says whether it waits for one, and so does this one once that changed.
    if (to.entry !== 'trend' && missing('trend') && (to.entry !== was.entry || to.withTrendOnly !== was.withTrendOnly)) add('trend', lines.findIndex(l => l.key === 'said-pairs') + 1)
    // A signal of your own is held to no move, until a rule of yours is.
    if (missing('chase') && !near(to.maxMove1h, was.maxMove1h)) add('chase', lines.length)
    was = to
  }
  // Something you named for one side says nothing once it only goes the other.
  lines = lines.filter(l => says(l)?.(was) !== '')
  return { lines, rules: lines.map(l => l.text) }
}

/** Given in words, yours or by whoever passed it on: every line of it is our own, written from its numbers. */
export const inWords = (s: Pick<Strategy, 'by' | 'lines'>) => s.by === 'you' || Boolean(s.lines?.some(l => l.key.startsWith('said-')))

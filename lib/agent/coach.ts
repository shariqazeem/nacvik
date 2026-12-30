import { db, keeps, now } from '@/lib/db'
import { andList, pct } from '@/lib/client/format'
import { REAL_LIMITS } from '@/lib/live/limits'
import { lessonsOf } from '@/lib/live/realtrades'
import { learn, type Learned, type Strategy } from './learn'
import { AGENT_LIMITS, MIN_PRACTICE_MARGIN } from './limits'
import { money, step, type Account } from './steps'
import { TAKER_FEE } from '@/lib/practice/math'
import { RULE_KEYS, keptCount, keptRule, ruleText, type RuleKey } from '@/lib/course/rules'
import { asDebriefTrade, debriefOf, numbered, type DebriefTrade } from '@/lib/course/debrief'
import { decisionsSince, record, waitsOf } from '@/lib/course/evidence'
import { takenOf, withTaken } from './change'
import type { Change } from './adapt'
import { countAfter, editOf, sameEdit } from './edit'
import { inheritedOf, tradesBy } from './inherit'
import { CHANGED_BY, inWords, restated, rewritten, SAYS, type Step } from './lines'
import { practiceFrom } from './pairs'
import { diffRules } from './proven'
import { countChange, countsFor, type Count, type CountsFor } from './since'
import { givenOf } from './taught'

/**
 * The playbook: the rules you both trade by. A rule comes from one of three places:
 * - a trade you closed: one tap on its debrief ("Make it a rule") writes the lesson as a rule, "from trade 3";
 * - a correction on one of its proposals (too big, too much leverage, wait for the trend);
 * - your trades together, through the strategy your agent wrote from them.
 * One rule per kind: the newest you made stands for its kind, else the strategy's own. Every rule can be
 * switched off except the stop, and every rule is laid over the strategy for practice and for real money,
 * clamped by the server to that account's limits (5× in practice; $25 and 3× with real money). A rule only
 * ever makes the agent more careful than its limits, never less, and it never refuses an order of yours: the
 * ticket shows what it costs you to break it, and the debrief counts it.
 *
 * What you said last wins. A strategy you give it in words is newer than the rules before it on how it goes in; an edit
 * to its rules is newer than the rules before it; and a rule you make or switch after either is newer than both.
 */

export type { RuleKey }
export type RuleSource = 'trades' | 'correction' | 'lesson'
export type CoachRule = {
  key: string
  text: string
  why: string
  source: RuleSource
  at: number
  active: boolean
  impact?: number
  locked?: boolean
  value?: number | null
  /** "From trade 3": which of your trades it came from, counted from your first. */
  fromTrade?: number | null
  /** A rule from your trades: "from your SOL trades, 11–13 Dec". */
  from?: string
  /** That trade's id, for its replay. */
  tradeId?: number | null
  /** Since it was made: the trades it applied to, and how many kept it (waiting at the ticket counts). */
  kept?: { kept: number; of: number } | null
  /** Right after it was made: what that did to its practice count. */
  count?: Exclude<Count, null>
}

type Row = { wallet: string; key: RuleKey; source: RuleSource; value: number | null; text: string | null; active: number; account: string | null; at: number; moved_at?: number | null; from_trade: number | null; trade_id: number | null }

let ready = false
function table() {
  if (ready) return
  const d = db()
  d.exec(
    'CREATE TABLE IF NOT EXISTS coach_rules (wallet TEXT NOT NULL, key TEXT NOT NULL, source TEXT NOT NULL, value REAL, text TEXT, active INTEGER NOT NULL DEFAULT 1, account TEXT, at INTEGER NOT NULL, PRIMARY KEY (wallet, key, source))',
  )
  const cols = new Set((d.prepare('PRAGMA table_info(coach_rules)').all() as { name: string }[]).map(c => c.name))
  for (const [c, type] of [
    ['from_trade', 'INTEGER'],
    ['trade_id', 'INTEGER'],
    ['moved_at', 'INTEGER'],
  ] as const) {
    if (cols.has(c)) continue
    try {
      d.exec(`ALTER TABLE coach_rules ADD COLUMN ${c} ${type}`)
    } catch (e) {
      // The web app and the engine share the file: the other one may add it first.
      if (!(e instanceof Error && /duplicate column/i.test(e.message))) throw e
    }
  }
  ready = keeps()
}

const explicitSource = (r: Pick<Row, 'source'>) => r.source === 'correction' || r.source === 'lesson'

/** The newest rule you made for each kind (from a trade or a correction), on or off. */
function explicitOf(rows: Row[]): Map<string, Row> {
  const m = new Map<string, Row>()
  for (const r of rows) if (explicitSource(r) && !m.has(r.key)) m.set(r.key, r)
  return m
}

const rowsOf = (wallet: string) => {
  table()
  return db().prepare('SELECT * FROM coach_rules WHERE wallet = ? ORDER BY at DESC').all(wallet) as Row[]
}

/** When you last said it: made it, or switched it. */
const saidAt = (r: Row) => r.moved_at ?? r.at

/**
 * The rules that stand under a strategy. One handed to it whole (`at`: given in your words, or passed on to you) is your
 * newest word on how it goes in, so an older rule of yours about that (with the trend, at a level) steps aside, and so
 * does a switch you set on a rule of the strategy before. The ones that only make it more careful (leverage, the stop,
 * the wait, chasing, size) always stand.
 */
const standing = (rows: Row[], at: number | null) => (at == null ? rows : rows.filter(r => saidAt(r) >= at || (r.source !== 'trades' && r.key !== 'trend' && r.key !== 'level')))
/** When a strategy was handed to it whole; null for one written from your trades. */
function handedAt(wallet: string, s: Strategy | null): number | null {
  if (s?.by === 'you') return s.at ?? null
  return tradesBy(wallet) === 'theirs' ? (inheritedOf(wallet)?.since ?? null) : null
}
/** The same, for the one it trades by now. */
const handedNow = (wallet: string) => handedAt(wallet, givenOf(wallet)?.strategy ?? null)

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

const correctionOut = (r: Row): CoachRule => ({ key: r.key, text: r.text ?? correctionText(r.key, r.value ?? 1), why: `From your correction, ${when(r.at)}.`, source: 'correction', at: r.at, active: Boolean(r.active), value: r.value })
const lessonOut = (r: Row): CoachRule => ({
  key: r.key,
  text: r.text ?? ruleText(r.key, r.value),
  why: r.from_trade ? `From trade ${r.from_trade}, ${when(r.at)}.` : `From one of your trades, ${when(r.at)}.`,
  source: 'lesson',
  at: r.at,
  active: Boolean(r.active),
  value: r.value,
  fromTrade: r.from_trade,
  tradeId: r.trade_id,
})
const explicitOut = (r: Row): CoachRule => (r.source === 'lesson' ? lessonOut(r) : correctionOut(r))

/** A lesson rule's number, inside the agent's limits. */
function clampLesson(key: RuleKey, v: number | null | undefined): number | null {
  const r = (x: number, step: number) => Math.round(x / step) * step
  switch (key) {
    case 'leverage':
      return Math.max(1, Math.min(AGENT_LIMITS.maxLeverage, Math.floor(v ?? 3)))
    case 'wait-after-loss':
      return Math.max(AGENT_LIMITS.cooldownMin[0], Math.min(AGENT_LIMITS.cooldownMin[1], Math.round(v ?? 60)))
    case 'chase':
      return Math.max(0.005, Math.min(0.1, Number(r(v ?? 0.02, 0.001).toFixed(3))))
    case 'stop-max':
      return Math.max(AGENT_LIMITS.stopPct[0], Math.min(AGENT_LIMITS.stopPct[1], Number(r(v ?? 0.02, 0.001).toFixed(3))))
    case 'fees':
      return Math.max(2, Math.min(20, Math.round(v ?? 5)))
    default:
      return null
  }
}

/** What it trades by now: your rules, switches and changes laid over its strategy. Null without one. */
function tradedBy(wallet: string): Strategy | null {
  const r = db().prepare("SELECT json_extract(learned, '$.strategy') AS s FROM agents WHERE wallet = ?").get(wallet) as { s: string | null } | undefined
  return r?.s ? coached(wallet, JSON.parse(r.s) as Strategy, 'practice').strategy : null
}

/**
 * Every change of yours to how it trades goes through here: a rule made, switched or corrected, an edit, a change it
 * found taken or put back (./past.ts). Its practice speaks for the rules it was made on, so when the change makes them
 * other ones (./edit.ts, countAfter) its practice counts from here: 'again'. 'back' when it's what it practised before.
 * `changed`: what changed, in words.
 */
export function changing<T>(wallet: string, make: () => T): { out: T; count: Count; changed: string } {
  return db()
    .transaction(() => {
      const before = tradedBy(wallet)
      const start = practiceFrom(wallet)
      const out = make()
      const after = tradedBy(wallet)
      if (!before || !after) return { out, count: null, changed: '' }
      return { out, count: countChange(wallet, start, editOf(before), editOf(after), countAfter), changed: andList(diffRules(before, after).map(d => d.words)) }
    })
    .immediate()
}

/** What its practice count stands on, for the pages that say what a change of yours does to it. */
export const standsOn = (wallet: string): CountsFor<Change> => countsFor<Change>(wallet, practiceFrom(wallet))

/** A rule of yours that starts its practice count again, or puts it back, says so in its work. */
function sayCount(wallet: string, { count, changed }: { count: Count; changed: string }) {
  if (!count) return
  const text = count === 'again' ? `My rules changed (${changed}), so my practice counts from here.` : 'My rules are what they were, so my practice goes on from where it stood.'
  step(wallet, 'practice', 'learn', text, { key: `count:${count}:${now()}` })
}

/** Your correction becomes a rule (replacing an earlier one of the same kind), switched on. */
export function correct(wallet: string, key: Exclude<RuleKey, 'stop'>, value: number, account: Account): CoachRule {
  table()
  const v = clampValue(key, value)
  const t = now()
  const did = changing(wallet, () =>
    db()
      .prepare(
        "INSERT INTO coach_rules (wallet, key, source, value, text, active, account, at) VALUES (?, ?, 'correction', ?, ?, 1, ?, ?) ON CONFLICT(wallet, key, source) DO UPDATE SET value = excluded.value, text = excluded.text, active = 1, account = excluded.account, at = excluded.at, moved_at = NULL",
      )
      .run(wallet, key, v, correctionText(key, v), account, t),
  )
  sayCount(wallet, did)
  return correctionOut({ wallet, key, source: 'correction', value: v, text: correctionText(key, v), active: 1, account, at: t, from_trade: null, trade_id: null })
}

/**
 * Switches a rule on or off: the one you made when it stands, else the strategy's own rule. The stop stays. What that
 * did to its practice count: it starts again, it goes on from before, or nothing.
 */
export function setRule(wallet: string, key: string, active: boolean): Count {
  if (!RULE_KEYS.includes(key as RuleKey)) throw new Error('That rule isn’t here anymore.')
  if (key === 'stop' && !active) throw new Error('Every trade keeps its stop loss.')
  table()
  const did = changing(wallet, () => {
    const t = now()
    const mine = explicitOf(standing(rowsOf(wallet), handedNow(wallet))).get(key)
    if (mine) {
      // When it was made stays: it counts how often you kept it since then.
      db().prepare('UPDATE coach_rules SET active = ?, moved_at = ? WHERE wallet = ? AND key = ? AND source = ?').run(active ? 1 : 0, t, wallet, key, mine.source)
      return
    }
    db()
      .prepare("INSERT INTO coach_rules (wallet, key, source, value, text, active, account, at) VALUES (?, ?, 'trades', NULL, NULL, ?, NULL, ?) ON CONFLICT(wallet, key, source) DO UPDATE SET active = excluded.active, at = excluded.at")
      .run(wallet, key, active ? 1 : 0, t)
  })
  sayCount(wallet, did)
  return did.count
}

/**
 * The playbook's rules: the ones you made first (newest first), then the strategy's own, each with where it
 * came from, what the habit it removes cost you, and how often you kept it. One rule per kind: a rule you made
 * stands for its kind. A rule you made counts the trades since you made it; the strategy's own count all your
 * trades, because they were written from all of them.
 */
export function rulesFor(wallet: string, s: Strategy | null, strategyAt: number): CoachRule[] {
  const rows = standing(rowsOf(wallet), handedAt(wallet, s))
  const mineByKey = explicitOf(rows)
  const book = lessonsOf(wallet)
  // The strategy as it trades, so a row never says one thing while it does another.
  const now = s ? coached(wallet, s, 'practice').strategy : null
  const edit = takenOf(wallet)
  const out: CoachRule[] = [...mineByKey.values()].map(r => {
    const c = explicitOut(r)
    if (now?.entry === 'own' && r.key === 'level' && r.active) return { ...c, why: `${c.why} Your agent goes in on the signal you gave it, so this one is for your own orders.` }
    // An edit you made after it is the newer word for your agent; for your own orders the rule still stands.
    return now && edit && r.active && saidAt(r) <= edit.at && !holds(r, now) ? { ...c, why: `${c.why} Your ${edit.found.by === 'you' ? 'edit to its rules' : 'change to its rules'} came later, so your agent trades by that.` } : c
  })
  if (s && now) {
    const has = new Set(mineByKey.keys())
    const switched = new Map(rows.filter(r => r.source === 'trades').map(r => [r.key, Boolean(r.active)]))
    // The evidence behind each rule comes from your own trades, by the same arithmetic the strategy started from.
    // One you gave it in words carries its own (what you said, and what you didn't), and one passed on to you its teacher's.
    const given = s.by === 'you'
    const inh = given ? null : inheritedOf(wallet)
    const teacher = inh?.keep === 'theirs' ? inh.name : null
    const lines = given ? (now.lines ?? []) : teacher ? (s.lines ?? []) : (learn(book).strategy?.lines ?? [])
    const line = (k: string) => (given ? undefined : lines.find(l => l.key === k)) ?? (given || teacher ? lines.find(l => l.key === `said-${k}`) : undefined)
    const plain = given ? 'From your words.' : teacher ? `From ${teacher}’s strategy.` : 'From your trades.'
    const trades = (key: RuleKey, text: string, from: string, extra: Partial<CoachRule> = {}): CoachRule => {
      const l = line(from)
      return { key, text, why: l?.why ?? (l?.from ? '' : plain), source: 'trades', at: strategyAt, active: switched.get(key) ?? true, ...(l?.impact != null ? { impact: Math.round(l.impact * 100) / 100 } : {}), ...(l?.from ? { from: l.from } : {}), ...extra }
    }
    const theirs: CoachRule[] = []
    // A number your edit or a rule of yours set isn't from your trades (a strategy in words says so in its own lines).
    const setBy = (same: boolean, edited: boolean): Partial<CoachRule> => (same || given ? {} : { why: '', from: edited ? CHANGED_BY[edit?.found.by === 'you' ? 'edit' : 'change'] : CHANGED_BY.rule, impact: undefined })
    if (!has.has('trend') && (s.withTrendOnly || now.withTrendOnly || switched.has('trend'))) theirs.push(trades('trend', 'Trade with the 1-hour trend.', 'trend', { active: now.withTrendOnly, ...(now.withTrendOnly && !s.withTrendOnly && !switched.get('trend') ? setBy(false, true) : {}) }))
    if (!has.has('leverage')) theirs.push(trades('leverage', `${s.leverage}× or less.`, 'leverage', { value: s.leverage }))
    if (!has.has('wait-after-loss')) theirs.push(trades('wait-after-loss', waitText(s.cooldownMin), 'wait', { value: s.cooldownMin }))
    if (!has.has('stop')) theirs.push(trades('stop', now.own?.stop ? SAYS.stop(now) : `A stop loss on every trade, about ${pct(now.stopPct, { dp: 1 })} away.`, 'stop', { active: true, locked: true, ...setBy(now.stopPct === s.stopPct, edit != null && now.stopPct === withTaken(s, edit).stopPct) }))
    // The rules that remove the costliest habits first.
    theirs.sort((a, b) => (a.impact ?? 0) - (b.impact ?? 0))
    out.push(...theirs)
  }
  return counted(wallet, out, book.map(asDebriefTrade))
}

/**
 * Each rule's count, and the record behind it: every trade since a rule you made that kept or broke it is
 * written once to the evidence table.
 */
function counted(wallet: string, rules: CoachRule[], trades: DebriefTrade[]): CoachRule[] {
  const since: Record<string, number> = {}
  for (const r of rules) since[r.key] = r.source === 'trades' ? 0 : r.at
  const waits = waitsOf(wallet, since)
  return rules.map(r => {
    if (r.key === 'size') return { ...r, kept: null }
    const from = r.source === 'trades' ? 0 : r.at
    const c = keptCount({ ...r, at: from }, trades, waits[r.key] ?? 0)
    if (r.source !== 'trades' && r.active) {
      for (const t of trades) {
        if (t.opened_at < r.at) continue
        const k = keptRule(r.key, r.value, t)
        if (k == null) continue
        record(wallet, k ? 'rule_kept' : 'rule_broken', { skill: r.key, ref: t.id, dollars: t.pnl, context: { value: r.value ?? null, source: r.source, fromTrade: r.fromTrade ?? null }, at: t.closed_at ?? t.opened_at })
      }
    }
    return { ...r, kept: c.of > 0 ? c : null }
  })
}

/** Your trades, shaped for the debrief, oldest first, each with its place. */
export function bookOf(wallet: string): { t: DebriefTrade; n: number }[] {
  return numbered(lessonsOf(wallet).map(asDebriefTrade))
}

/** Times you waited at the ticket because of each rule you made, since you made it. */
export function waitsFor(wallet: string, rules: CoachRule[]): Record<string, number> {
  const since: Record<string, number> = {}
  for (const r of rules) since[r.key] = r.source === 'trades' ? 0 : r.at
  return waitsOf(wallet, since)
}

/**
 * Writes a rule from one of your closed trades into the playbook, "from trade N", switched on: the lesson of its
 * debrief, worked out again here from the trade, or (`pick`) the move you chose in its What if.
 */
export function makeRule(wallet: string, tradeId: number, s: Strategy | null, strategyAt: number, pick?: { key: RuleKey; value?: number | null }): CoachRule {
  table()
  const book = bookOf(wallet)
  const me = book.find(x => x.t.id === tradeId)
  if (!me) throw new Error('That trade isn’t in your record yet. Try again in a minute.')
  const rules = rulesFor(wallet, s, strategyAt)
  const d = debriefOf(me.t, { n: me.n, earlier: book.filter(x => x.n < me.n).map(x => x.t), all: book.map(x => x.t), rules, waits: waitsFor(wallet, rules) })
  const key = pick?.key ?? d.rule.key
  const v = clampLesson(key, pick ? (pick.value ?? null) : d.rule.value)
  const text = ruleText(key, v)
  const cur = explicitOf(standing(rowsOf(wallet), handedAt(wallet, s))).get(key)
  if (cur && cur.active && cur.source === 'lesson' && (cur.value ?? null) === v) return lessonOut(cur)
  const t = now()
  const did = changing(wallet, () =>
    db()
      .prepare(
        "INSERT INTO coach_rules (wallet, key, source, value, text, active, account, at, from_trade, trade_id) VALUES (?, ?, 'lesson', ?, ?, 1, 'real', ?, ?, ?) ON CONFLICT(wallet, key, source) DO UPDATE SET value = excluded.value, text = excluded.text, active = 1, account = excluded.account, at = excluded.at, moved_at = NULL, from_trade = excluded.from_trade, trade_id = excluded.trade_id",
      )
      .run(wallet, key, v, text, t, me.n, tradeId),
  )
  sayCount(wallet, did)
  record(wallet, 'rule_made', { skill: key, ref: tradeId, dollars: me.t.pnl, context: { value: v, fromTrade: me.n, label: d.label, text, via: pick ? 'whatif' : 'lesson' } })
  return { ...lessonOut({ wallet, key: key as RuleKey, source: 'lesson', value: v, text, active: 1, account: 'real', at: t, from_trade: me.n, trade_id: tradeId }), ...(did.count ? { count: did.count } : {}) }
}

export type Coached = {
  /** The strategy with your rules laid over it, inside this account's limits. */
  strategy: Strategy
  /** Your size rule for this account, in margin; null when you haven't set one. */
  maxMarginUsd: number | null
  /** The rules in force from your corrections and your edit, in words, for Claude to respect. */
  rules: string[]
  /** The ones of them that hold in `kept`: what your money still goes by while a change has to hold up in practice first (./proven.ts). */
  rulesIn: (kept: Strategy) => string[]
}

const feesTarget = (times: number) => Math.min(AGENT_LIMITS.targetPct[1], times * 2 * TAKER_FEE)

/** Whether a rule of yours holds in the strategy as it trades: an edit you made later can say otherwise. */
function holds(r: Pick<Row, 'key' | 'value'>, s: Strategy): boolean {
  if (r.key === 'trend') return s.withTrendOnly
  if (r.key === 'level') return s.entry === 'level'
  if (r.key === 'stop-max') return r.value == null || s.stopPct <= Math.max(AGENT_LIMITS.stopPct[0], r.value) + 1e-9
  if (r.key === 'fees') return r.value == null || s.targetPct >= feesTarget(r.value) - 1e-9
  return true
}

/** The strategy as your agent trades it on this account, with your rules laid over it. */
export function coached(wallet: string, s: Strategy, account: Account, o: { taken?: boolean } = {}): Coached {
  const rows = standing(rowsOf(wallet), handedAt(wallet, s))
  const mine = explicitOf(rows)
  const on = new Map([...mine].filter(([, r]) => r.active))
  const switches = new Map(rows.filter(r => r.source === 'trades').map(r => [r.key, r]))
  const off = new Set([...switches.values()].filter(r => !r.active).map(r => r.key))
  const levCap = account === 'real' ? REAL_LIMITS.maxLeverage : AGENT_LIMITS.maxLeverage

  // How it goes in, its stop and its take profit: what an edit sets too, so these are laid by when you said them.
  const lay = (to: Strategy, after = -Infinity): Strategy => {
    const n = { ...to }
    const said = (r: Row | undefined) => (r && saidAt(r) > after ? r : undefined)
    const trend = said(mine.get('trend') ?? switches.get('trend'))
    if (trend) n.withTrendOnly = Boolean(trend.active)
    // It goes in on the signal you gave it: "at a level" is then a rule for your own orders.
    if (said(on.get('level')) && n.entry !== 'own') n.entry = 'level'
    const stopMax = said(on.get('stop-max'))
    if (stopMax?.value != null) n.stopPct = Math.max(AGENT_LIMITS.stopPct[0], Math.min(n.stopPct, stopMax.value))
    const fees = said(on.get('fees'))
    if (fees?.value != null) {
      n.targetPct = Math.max(n.targetPct, feesTarget(fees.value))
      // One that goes by its stop is never nearer than that either.
      const least = (was: number | undefined) => Math.max(was ?? 0, feesTarget(fees.value!))
      if (n.own?.stop?.r) n.own = { ...n.own, stop: { ...n.own.stop, least: least(n.own.stop.least) } }
      if (n.own?.target) n.own = { ...n.own, target: { ...n.own.target, least: least(n.own.target.least) } }
    }
    return n
  }
  let out = lay(s)

  const lev = on.get('leverage')
  if (lev?.value != null) out.leverage = Math.min(out.leverage, lev.value)
  else if (off.has('leverage')) out.leverage = levCap
  out.leverage = Math.max(1, Math.min(levCap, Math.floor(out.leverage) || 1))

  const wait = on.get('wait-after-loss')
  // Your own rule is about any loss.
  if (wait?.value != null) out = { ...out, cooldownMin: Math.max(out.cooldownMin, wait.value), ...(out.own?.leave ? { anyLoss: true } : {}) }
  else if (off.has('wait-after-loss')) out.cooldownMin = AGENT_LIMITS.cooldownMin[0]

  const chase = on.get('chase')
  if (chase?.value != null) out.maxMove1h = Math.min(out.maxMove1h, chase.value)

  const size = on.get('size')
  const maxMarginUsd = size?.value != null ? (account === 'real' ? size.value : Math.max(MIN_PRACTICE_MARGIN, size.value)) : null

  // Your edit, or a change it found on past prices and you took, over the rules it was tested on; then what you said
  // after it. Leave it out (`taken: false`) for what it learned under it.
  const taken = o.taken === false ? null : takenOf(wallet)
  const ruled = out
  const edited = withTaken(ruled, taken)
  if (taken) out = lay(edited, taken.at)

  const rulesIn = (x: Strategy) => {
    const words = [...on.values()].filter(r => holds(r, x)).map(r => r.text ?? (r.source === 'lesson' ? ruleText(r.key, r.value) : correctionText(r.key, r.value ?? 1)))
    if (taken && (x === out || sameEdit(editOf(x), editOf(edited)))) words.push(taken.found.by === 'you' ? `${taken.words}: your edit to its rules.` : `${taken.words}: the change your agent found on past prices, which you took.`)
    return words
  }
  const rules = rulesIn(out)
  // It reads as it trades (./lines.ts): what your rules and your edit changed is said again from these numbers. This
  // account's own cap on leverage is no change of yours.
  const steps: Step[] = [{ to: ruled, by: 'rule' }, { to: edited, by: taken?.found.by === 'you' ? 'edit' : 'change' }, { to: out, by: 'rule' }]
  const was = { ...s, leverage: Math.max(1, Math.min(levCap, Math.floor(s.leverage) || 1)) }
  return { strategy: { ...out, ...(inWords(s) ? restated(s, steps) : rewritten(was, steps)) }, maxMarginUsd, rules, rulesIn }
}

/** What it learned, for a screen: a strategy you gave it in words as it trades it now, your rules and edit laid over it. */
export function asItTrades(wallet: string, learned: Learned | null): Learned | null {
  return learned?.strategy?.by === 'you' ? { ...learned, strategy: coached(wallet, learned.strategy, 'practice').strategy } : learned
}

/** Your size and leverage corrections in force, as numbers; null where there's none. */
export function correctionValues(wallet: string): { size: number | null; leverage: number | null } {
  const mine = explicitOf(rowsOf(wallet))
  const v = (k: string) => {
    const r = mine.get(k)
    return r && r.active ? r.value : null
  }
  return { size: v('size'), leverage: v('leverage') }
}

/** How many corrections and decisions you gave since `t` (Unix seconds): corrections, rules made, waits at the ticket. */
export function correctionsSince(wallet: string, t: number): number {
  return rowsOf(wallet).filter(r => r.source === 'correction' && r.at > t).length + decisionsSince(wallet, t)
}

/** The rules you made (corrections and lessons), for the record Claude writes your strategy from. */
export function correctionsOf(wallet: string): { rule: string; on: boolean; at: string; from: string }[] {
  return rowsOf(wallet)
    .filter(explicitSource)
    .map(r => ({
      rule: r.text ?? (r.source === 'lesson' ? ruleText(r.key, r.value) : correctionText(r.key, r.value ?? 1)),
      on: Boolean(r.active),
      at: new Date(r.at * 1000).toISOString().slice(0, 10),
      from: r.source === 'lesson' ? `the debrief of trade ${r.from_trade ?? '?'}` : 'a correction',
    }))
}

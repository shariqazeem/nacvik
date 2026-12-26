import { db, keeps, now } from '@/lib/db'
import { px, usd } from '@/lib/client/format'
import { accountRow, ensure as ensureLive, isBound } from '@/lib/live/store'
import { modeOf } from '@/lib/live/limits'

/**
 * The step log: one record of everything your agent did and why, practice and real, in its own voice with
 * the numbers in dollars. The agent writes a step as it acts (step()); the records behind most steps (the
 * practice book, real orders, proposals, events) fill in anything a step missed (fillSteps()), under the
 * same keys, so nothing is logged twice. It feeds the run sheet, the Agent page, Since you left and the end
 * of the day. Also here: the engine's heartbeat, for "Next look in".
 */

export type JobKey = 'read' | 'notice' | 'learn' | 'propose' | 'place' | 'manage' | 'close' | 'debrief'
export type Account = 'practice' | 'real'
export type StepRef = { positionId?: number; orderId?: number; proposalId?: number; symbol?: string }
export type StepOut = { id: string; at: number; account: Account; job: JobKey; text: string; money?: number; skipped?: boolean; by?: 'claude' | 'rules'; ref?: StepRef }
export type StepData = {
  /** Once-only key: a step with the same key replaces the earlier one (the agent's own words win over a fill). */
  key?: string
  at?: number
  money?: number | null
  skipped?: boolean
  by?: 'claude' | 'rules' | null
  ref?: StepRef
  data?: Record<string, unknown>
  /** It says something of your account: what's free in it, what a trade or a day may cost you. Yours alone, so never on its public page. */
  private?: boolean
}

const SCHEMA = 1
const g = globalThis as unknown as { __stepsSchema?: number }

export function ensureSteps() {
  if (g.__stepsSchema === SCHEMA) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS agent_steps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      account TEXT NOT NULL,
      job TEXT NOT NULL,
      text TEXT NOT NULL,
      money REAL,
      skipped INTEGER NOT NULL DEFAULT 0,
      by TEXT,
      position_id INTEGER,
      order_id INTEGER,
      proposal_id INTEGER,
      symbol TEXT,
      key TEXT,
      data TEXT,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS agent_steps_by_wallet ON agent_steps (wallet, at);
    CREATE UNIQUE INDEX IF NOT EXISTS agent_steps_key ON agent_steps (wallet, key) WHERE key IS NOT NULL;
    CREATE TABLE IF NOT EXISTS agent_steps_filled (wallet TEXT PRIMARY KEY, upto INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS engine_state (key TEXT PRIMARY KEY, value TEXT, at INTEGER NOT NULL);
  `)
  if (keeps()) g.__stepsSchema = SCHEMA
}

// ---- words ----

/** Dollars the short way for sizes ($12, $0.85); usd() keeps the cents for results. */
export const money = (n: number) => usd(n).replace(/\.00$/, '')
export const signed = (n: number) => usd(n, { sign: true })
const lev = (x: number) => `${Number(x.toFixed(1))}×`
const mine = (side: string, symbol: string) => `my ${symbol} ${side}`

// ---- writing ----

const UPSERT = `INSERT INTO agent_steps (wallet, account, job, text, money, skipped, by, position_id, order_id, proposal_id, symbol, key, data, at)
  VALUES (@wallet, @account, @job, @text, @money, @skipped, @by, @position_id, @order_id, @proposal_id, @symbol, @key, @data, @at)`

function row(wallet: string, account: Account, job: JobKey, text: string, d: StepData) {
  const r = d.ref ?? {}
  return {
    wallet,
    account,
    job,
    text: text.slice(0, 600),
    money: d.money != null && Number.isFinite(d.money) ? Math.round(d.money * 100) / 100 : null,
    skipped: d.skipped ? 1 : 0,
    by: d.by ?? null,
    position_id: r.positionId ?? null,
    order_id: r.orderId ?? null,
    proposal_id: r.proposalId ?? null,
    symbol: r.symbol ?? null,
    key: d.key ?? null,
    data: d.private ? JSON.stringify({ ...d.data, private: true }) : d.data == null ? null : JSON.stringify(d.data),
    at: d.at ?? now(),
  }
}

/** Your agent did something: one line in its voice. Never throws; a step never stops the action it records. */
export function step(wallet: string, account: Account, job: JobKey, text: string, d: StepData = {}) {
  try {
    ensureSteps()
    db()
      .prepare(`${UPSERT} ON CONFLICT(wallet, key) WHERE key IS NOT NULL DO UPDATE SET text = excluded.text, money = COALESCE(excluded.money, money), skipped = excluded.skipped, by = COALESCE(excluded.by, by), data = COALESCE(excluded.data, data)`)
      .run(row(wallet, account, job, text, d))
  } catch (e) {
    console.error('step', e instanceof Error ? e.message : e)
  }
}

// ---- the steps a record implies (shared by the agent's own calls and the fill) ----

type Ctx = { why?: string; by?: 'claude' | 'rules' } | null
const parse = <T>(s: string | null): T | null => {
  try {
    return s ? (JSON.parse(s) as T) : null
  } catch {
    return null
  }
}

type PosRow = { id: number; who: 'you' | 'agent'; symbol: string; side: string; margin: number; leverage: number; stop: number | null; target: number | null; status: string; opened_at: number; closed_at: number | null; pnl: number | null; reason: string | null; context: string | null; note: string | null }

/** A practice trade opening: the agent's trade with practice money on live prices, sized like its real ones. */
export function practicePlaceText(p: Pick<PosRow, 'symbol' | 'side' | 'margin' | 'leverage' | 'stop'>, why?: string | null) {
  return `I opened a practice trade: ${p.side} ${p.symbol}, ${money(p.margin)} at ${lev(p.leverage)}${p.stop ? `, stop ${px(p.stop)}` : ''}. Practice money.${why ? ` ${why}` : ''}`
}

/** What came true, behind "by its rule": " (RSI is over 70 on the 1-hour chart)". */
const byRule = (left: string | null | undefined) => (left ? ` (${left})` : '')

export function practiceCloseText(p: Pick<PosRow, 'who' | 'symbol' | 'side' | 'pnl' | 'reason'> & { context?: string | null }) {
  const pnl = signed(p.pnl ?? 0)
  const whose = p.who === 'agent' ? `my ${p.symbol} ${p.side} practice trade` : `your ${p.symbol} ${p.side}`
  if (p.reason === 'target') return `Took profit on ${whose}: ${pnl}.`
  if (p.reason === 'stop') return `The stop on ${whose} filled: ${pnl}.`
  if (p.reason === 'liquidated') return `${whose[0].toUpperCase()}${whose.slice(1)} was liquidated: ${pnl}.`
  if (p.reason === 'rule') return `I closed ${whose} by its rule${byRule(parse<{ left?: string }>(p.context ?? null)?.left)}: ${pnl}.`
  // The exchange took the pair off its list (lib/practice/delisted.ts).
  if (parse<{ delisted?: boolean }>(p.context ?? null)?.delisted) return `Pacifica doesn’t list ${p.symbol} any more, so ${whose} ended at its last price: ${pnl}.`
  return `You closed ${whose}: ${pnl}.`
}

/**
 * A note's line (lib/agent/learn.ts noteFor) as what the trade did, so the debrief reads as one sentence:
 * "It went against the 1-hour trend." becomes "went against the 1-hour trend.", for "My SOL long went
 * against the 1-hour trend." A line with no rule here joins after a colon, lower-cased.
 */
const AS_DONE: [RegExp, string][] = [
  [/^It /, ''],
  [/^Took profit/, 'took profit'],
  [/^Liquidated\. /, 'was liquidated: '],
  [/^No stop loss[.:] /, 'had no stop loss: '],
  [/^Your stop did its job: /, 'hit its stop, which did its job: '],
  [/^You got in after /, 'came after '],
  [/^Opened /, 'was opened '],
  [/^Bought at /, 'was bought at '],
  [/^Shorted at /, 'was opened at '],
  [/^With the /, 'went with the '],
  [/^At ([\d.]+)×, a move of ([\d.]+%) cost ([\d.]+%) of the margin\.$/, 'lost $3 of the margin on a move of $2 at $1×.'],
  [/^Fees were /, 'paid fees of '],
]
const lower = (s: string) => (/^[A-Z][a-z]/.test(s) ? `${s[0].toLowerCase()}${s.slice(1)}` : s)

export function debriefText(p: Pick<PosRow, 'who' | 'symbol' | 'side'>, note: { good?: string[]; bad?: string[]; numbers?: string } | null) {
  const trade = `${p.who === 'agent' ? 'My' : 'Your'} ${p.symbol} ${p.side}`
  // What closed it by its rule stands in the line of the close, right beside this one.
  const line = note?.bad?.[0] ?? note?.good?.find(l => !l.startsWith('Closed by its rule'))
  if (!line) return note?.numbers && !note.good?.length ? `${trade} ended at ${note.numbers}` : null
  const rule = AS_DONE.find(([from]) => from.test(line))
  // After the first colon the rest is its own clause, lower-cased too ("…liquidated: at 10× your liquidation…").
  if (rule) return `${trade} ${line.replace(rule[0], rule[1])}`.replace(/: ([A-Z][a-z])/, (_, w: string) => `: ${w.toLowerCase()}`)
  return `${trade}: ${lower(line)}`
}

// ---- filling in from the records ----

const lastFill = new Map<string, number>()

/**
 * Writes the steps the records imply that aren't in the log yet: your agent's practice trades and every
 * debrief, real orders your agent placed, proposals and how they ended, and the events that are steps
 * (passes, strategies written, the daily stop). Idempotent; cheap after the first time for a wallet.
 */
export function fillSteps(wallet: string, force = false) {
  ensureSteps()
  const t = Date.now()
  if (!force && t - (lastFill.get(wallet) ?? 0) < 20_000) return
  lastFill.set(wallet, t)
  ensureLive()
  const d = db()
  const upto = now()
  const done = d.prepare('SELECT upto FROM agent_steps_filled WHERE wallet = ?').get(wallet) as { upto: number } | undefined
  // An hour's slack for records written a little out of order (the engine and the web app both write).
  const from = done ? done.upto - 3_600 : 0
  const ins = d.prepare(`INSERT OR IGNORE ${UPSERT.slice('INSERT '.length)}`)
  const add = (account: Account, job: JobKey, text: string | null, data: StepData) => {
    if (text) ins.run(row(wallet, account, job, text, data))
  }

  d.transaction(() => {
    // Practice: the agent's trades, and the debrief of every closed trade (yours and its own).
    const positions = d.prepare('SELECT id, who, symbol, side, margin, leverage, stop, target, status, opened_at, closed_at, pnl, reason, context, note FROM positions WHERE wallet = ? AND (opened_at >= ? OR closed_at >= ?) ORDER BY id').all(wallet, from, from) as PosRow[]
    for (const p of positions) {
      const ref = { positionId: p.id, symbol: p.symbol }
      if (p.who === 'agent' && p.opened_at >= from) {
        const c = parse<Ctx>(p.context)
        add('practice', 'place', practicePlaceText(p, c?.why ?? null), { key: `p-open:${p.id}`, at: p.opened_at, ref, by: c?.by ?? null })
      }
      if (p.status === 'closed' && p.closed_at != null && p.closed_at >= from) {
        if (p.who === 'agent') add('practice', 'close', practiceCloseText(p), { key: `p-close:${p.id}`, at: p.closed_at, ref, money: p.pnl })
        add('practice', 'debrief', debriefText(p, parse(p.note)), { key: `p-note:${p.id}`, at: p.closed_at, ref })
      }
    }

    // Events that are steps.
    const events = d.prepare("SELECT id, at, kind, text, data FROM events WHERE wallet = ? AND at >= ? AND kind IN ('agent_pass', 'agent_mind', 'agent_ready', 'live_stopped') ORDER BY id").all(wallet, from) as { id: number; at: number; kind: string; text: string; data: string | null }[]
    for (const e of events) {
      const key = `e:${e.id}`
      if (e.kind === 'agent_pass') {
        const symbol = e.text.split(':')[0]
        add('practice', 'propose', `I passed on ${e.text}`, { key, at: e.at, skipped: true, by: 'claude', ref: { symbol } })
      } else if (e.kind === 'agent_mind') add('practice', 'learn', e.text.replace(/^Your agent /, 'I '), { key, at: e.at, by: 'claude' })
      else if (e.kind === 'agent_ready') add('practice', 'learn', 'I have a strategy from your trades. I practise it now: practice money, live prices, sized like my real trades.', { key, at: e.at })
      else if (e.kind === 'live_stopped') add('real', 'manage', e.text, { key, at: e.at, private: true })
    }

    // Real: orders your agent placed (or couldn't), and its proposals.
    const orders = d.prepare("SELECT id, symbol, side, notional, leverage, stop, why, by, order_id, error, state, at FROM live_orders WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 AND at >= ? ORDER BY id").all(wallet, from) as {
      id: number
      symbol: string
      side: string
      notional: number
      leverage: number
      stop: string | null
      why: string | null
      by: string | null
      order_id: number | null
      error: string | null
      state: string | null
      at: number
    }[]
    for (const o of orders) {
      const ref = { orderId: o.id, symbol: o.symbol }
      const by = o.by === 'claude' || o.by === 'rules' ? o.by : null
      if (o.order_id != null) add('real', 'place', realPlaceText(o), { key: `o:${o.id}`, at: o.at, ref, by })
      else if (o.error) add('real', 'place', `I couldn’t place my ${o.symbol} ${o.side}: ${o.error}`, { key: `o:${o.id}`, at: o.at, ref, skipped: true, private: true })
    }
    // How they ended on Pacifica (lib/live/closes.ts), however long after they were placed.
    const closes = d
      .prepare("SELECT id, symbol, side, exit, pnl, close_reason, leave_now, closed_at FROM live_orders WHERE wallet = ? AND who = 'agent' AND reduce_only = 0 AND closed_at >= ? AND close_reason IS NOT NULL AND close_reason != 'unfilled' ORDER BY id")
      .all(wallet, from) as { id: number; symbol: string; side: string; exit: number | null; pnl: number | null; close_reason: string; leave_now: string | null; closed_at: number }[]
    for (const c of closes) add('real', 'close', realCloseText({ symbol: c.symbol, side: c.side, reason: c.close_reason, exit: c.exit, pnl: c.pnl, left: parse<{ words?: string }>(c.leave_now)?.words }), { key: `oc:${c.id}`, at: c.closed_at, ref: { orderId: c.id, symbol: c.symbol }, money: c.pnl })
    const proposals = d
      .prepare("SELECT * FROM live_proposals WHERE wallet = ? AND (at >= ? OR answered_at >= ? OR (status = 'expired' AND expires_at >= ?)) ORDER BY id")
      .all(wallet, from, from, from) as { id: number; symbol: string; side: string; margin_usd: number; leverage: number; worst_usd: number; why: string; by?: string | null; status: string; at: number; expires_at: number; answered_at: number | null }[]
    for (const p of proposals) {
      const ref = { proposalId: p.id, symbol: p.symbol }
      const by = p.by === 'claude' ? 'claude' : 'rules'
      add('real', 'propose', proposeText(p.side, p.symbol, p.margin_usd, p.leverage, p.worst_usd, true), { key: `lp:${p.id}`, at: p.at, ref, by })
      if (p.status === 'skipped' && p.answered_at) add('real', 'propose', `You skipped ${mine(p.side, p.symbol)}.`, { key: `lp-skip:${p.id}`, at: p.answered_at, ref, skipped: true, by })
      if (p.status === 'expired') add('real', 'propose', p.answered_at ? `You said yes to ${mine(p.side, p.symbol)}, but it didn’t go through, so I let it go.` : `No answer on ${mine(p.side, p.symbol)}, so I let it go.`, { key: `lp-exp:${p.id}`, at: Math.min(p.expires_at, upto), ref, skipped: true, by })
    }

    // Practice proposals (asking you first), once that table exists.
    if (d.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'agent_proposals'").get()) {
      const practice = d
        .prepare("SELECT id, symbol, side, margin_usd, leverage, worst_usd, by, status, at, expires_at, answered_at FROM agent_proposals WHERE wallet = ? AND (at >= ? OR answered_at >= ? OR (status = 'expired' AND expires_at >= ?)) ORDER BY id")
        .all(wallet, from, from, from) as { id: number; symbol: string; side: string; margin_usd: number; leverage: number; worst_usd: number; by: string | null; status: string; at: number; expires_at: number; answered_at: number | null }[]
      for (const p of practice) {
        const ref = { proposalId: p.id, symbol: p.symbol }
        const by = p.by === 'claude' ? 'claude' : 'rules'
        add('practice', 'propose', proposeText(p.side, p.symbol, p.margin_usd, p.leverage, p.worst_usd, false), { key: `pp:${p.id}`, at: p.at, ref, by })
        if (p.status === 'skipped' && p.answered_at) add('practice', 'propose', `You skipped ${mine(p.side, p.symbol)}.`, { key: `pp-skip:${p.id}`, at: p.answered_at, ref, skipped: true, by })
        if (p.status === 'expired') add('practice', 'propose', `No answer on ${mine(p.side, p.symbol)}, so I let it go.`, { key: `pp-exp:${p.id}`, at: Math.min(p.expires_at, upto), ref, skipped: true, by })
      }
    }

    d.prepare('INSERT INTO agent_steps_filled (wallet, upto) VALUES (?, ?) ON CONFLICT(wallet) DO UPDATE SET upto = excluded.upto').run(wallet, upto)
  })()
}

export function realPlaceText(o: { symbol: string; side: string; notional: number; leverage: number; stop: string | null; why: string | null }) {
  const margin = o.leverage > 0 ? o.notional / o.leverage : o.notional
  return `I placed my ${o.symbol} ${o.side}: ${money(margin)} at ${lev(o.leverage)}${o.stop ? `, stop $${o.stop}` : ''}.${o.why ? ` ${o.why}` : ''}`
}

/** How your agent's real trade ended, from Pacifica's trade history (fees included). */
export function realCloseText(c: { symbol: string; side: string; reason: string; exit: number | null; pnl: number | null; /** What came true, when its rule closed it. */ left?: string | null }) {
  const whose = mine(c.side, c.symbol)
  const at = c.exit != null ? ` at ${px(c.exit)}` : ''
  const pnl = `${signed(c.pnl ?? 0)} after fees`
  const Whose = `${whose[0].toUpperCase()}${whose.slice(1)}`
  if (c.reason === 'target') return `Took profit on ${whose}${at}: ${pnl}.`
  if (c.reason === 'stop') return `The stop on ${whose} filled${at}: ${pnl}.`
  if (c.reason === 'liquidated') return `${Whose} was liquidated${at}: ${pnl}.`
  if (c.reason === 'settled') return `${Whose} was closed by auto-deleveraging${at}: ${pnl}.`
  if (c.reason === 'you') return `You closed ${whose}${at}: ${pnl}.`
  if (c.reason === 'rule') return `I closed ${whose} by its rule${byRule(c.left)}${at}: ${pnl}.`
  return `${Whose} closed${at}: ${pnl}.`
}

export function proposeText(side: string, symbol: string, marginUsd: number, leverage: number, worstUsd: number, real: boolean) {
  return `I asked you first about my ${symbol} ${side}${real ? ' with real money' : ''}: ${money(marginUsd)} at ${lev(leverage)}, −${usd(worstUsd)} at its stop.`
}

// ---- reading ----

type StepRow = { id: number; account: Account; job: JobKey; text: string; money: number | null; skipped: number; by: string | null; position_id: number | null; order_id: number | null; proposal_id: number | null; symbol: string | null; at: number }

export function stepOut(r: StepRow): StepOut {
  const ref: StepRef = {}
  if (r.position_id != null) ref.positionId = r.position_id
  if (r.order_id != null) ref.orderId = r.order_id
  if (r.proposal_id != null) ref.proposalId = r.proposal_id
  if (r.symbol) ref.symbol = r.symbol
  return {
    id: String(r.id),
    at: r.at,
    account: r.account === 'real' ? 'real' : 'practice',
    job: r.job,
    text: r.text,
    ...(r.money != null ? { money: r.money } : {}),
    ...(r.skipped ? { skipped: true } : {}),
    ...(r.by === 'claude' || r.by === 'rules' ? { by: r.by } : {}),
    ...(Object.keys(ref).length ? { ref } : {}),
  }
}

/** The log, newest first. `anyone`: without what's yours alone. */
export function stepsOf(wallet: string, o: { since?: number | null; limit?: number; account?: Account; anyone?: boolean } = {}): StepOut[] {
  fillSteps(wallet)
  const limit = Math.max(1, Math.min(500, Math.floor(o.limit ?? 100)))
  const rows = db()
    .prepare(`SELECT * FROM agent_steps WHERE wallet = ? AND at >= ?${o.account ? ' AND account = ?' : ''}${o.anyone ? " AND COALESCE(json_extract(data, '$.private'), 0) = 0" : ''} ORDER BY at DESC, id DESC LIMIT ?`)
    .all(...([wallet, Math.max(0, Math.floor(o.since ?? 0)), ...(o.account ? [o.account] : []), limit] as (string | number)[])) as StepRow[]
  return rows.map(stepOut)
}

// ---- the engine's heartbeat ----

/** How often the engine looks for setups, in seconds. */
export const LOOK_SEC = 60

/** The engine started a look (and expects the next one at `next`). */
export function beat(last: number, next: number) {
  try {
    ensureSteps()
    db().prepare("INSERT INTO engine_state (key, value, at) VALUES ('look', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, at = excluded.at").run(JSON.stringify({ next }), last)
  } catch (e) {
    console.error('beat', e instanceof Error ? e.message : e)
  }
}

/** When the engine last looked and looks next, for anyone; nulls when it hasn't looked in three minutes. */
export function heartbeat(): { lastLookAt: number | null; nextLookAt: number | null } {
  ensureSteps()
  const r = db().prepare("SELECT value, at FROM engine_state WHERE key = 'look'").get() as { value: string | null; at: number } | undefined
  if (!r) return { lastLookAt: null, nextLookAt: null }
  const t = now()
  const next = parse<{ next?: number }>(r.value)?.next ?? r.at + LOOK_SEC
  if (t - Math.max(r.at, next - LOOK_SEC) > 180) return { lastLookAt: r.at, nextLookAt: null }
  return { lastLookAt: r.at, nextLookAt: Math.max(next, t) }
}

/** The heartbeat as it matters to you: while your agent practises, or trades real money. */
export function lookFor(wallet: string): { lastLookAt: number | null; nextLookAt: number | null } {
  const a = db().prepare('SELECT status FROM agents WHERE wallet = ?').get(wallet) as { status: string } | undefined
  const practiceOn = a?.status === 'trading' || a?.status === 'asking'
  const r = accountRow(wallet)
  const realOn = isBound(r) && modeOf(r.status) !== 'off'
  if (!practiceOn && !realOn) return { lastLookAt: null, nextLookAt: null }
  return heartbeat()
}

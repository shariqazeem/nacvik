import crypto from 'node:crypto'
import bs58 from 'bs58'
import { claudeOn, writeRead } from '@/lib/agent/claude'
import { learn, type Finding, type Rule } from '@/lib/agent/learn'
import { BusyError, mayCall, refreshIn, waitTurn, withPriority } from '@/lib/markets/pacbudget'
import { equityFrom, orderFromPacifica } from './history'
import { pacMarkets } from '@/lib/markets/pacifica'
import { PacificaError, pacEquityRange, pacFillsPage, pacLeaderboard, pacLeverages, pacOrdersPage, type PacFillRow, type PacOrderRow } from './pacifica'
import { lessonsOf, tradesFrom } from './realtrades'
import { fillFromPacifica, type Fill } from './roundtrips'

/**
 * Read my trades by address: anyone pastes a Solana address that trades on Pacifica, and the agent reads
 * its public history (no wallet, no signature) and says how it trades: what pays, what costs, and the
 * rules it would start from. The same learner as a connected wallet's (lib/agent/learn.ts), run in memory:
 * nothing is written to the database. A read is held in memory for 30 minutes under a hash of the address,
 * so a refresh costs nothing, then it's gone.
 *
 * It reads the newest fills (300 in one request, 1,000 with Pacifica's config key), the orders around them
 * (for the stops; Pacifica pages those 100 at a time), the equity curve and the leverage settings. Each
 * request costs about 10 of the 100 credits Pacifica gives this server's IP a minute (measured 17 Dec; 300
 * with the key, and cheaper), so reads go one at a time, in a line, and each request waits for room in the
 * window at a screen's priority, above the reserve that what traders do needs (lib/markets/pacbudget.ts),
 * saying so while it waits. Where the orders read don't reach back as far as the fills, the older fills are
 * left out: a trade whose stop can't be seen would read as one without a stop. One
 * sentence comes from Claude, counted as a read (lib/agent/budget.ts); without Claude it is written from the
 * findings. Pacifica's API serves every account's history, but a trader can turn on privacy mode there: an
 * address with it on (from Pacifica's leaderboard, read once an hour) isn't read.
 */

const KEYED = Boolean(process.env.PACIFICA_API_KEY?.trim())
/** Fills in one request: Pacifica serves up to 1,000 a page. Orders come 100 to a page. */
const FILLS = KEYED ? 1000 : 300
const ORDER_PAGES = KEYED ? 8 : 3
const GAP_MS = Number(process.env.PAC_READ_GAP_MS ?? 250)
/** What one history request costs in Pacifica's window, about: it waits until there's that much room. */
const HEAVY = 10
const KEEP_MS = 30 * 60_000
/** Reads waiting in line behind the one running; one more is asked to come back in a few minutes. */
const IN_LINE = 6
const LINE_WAIT_MS = 5 * 60_000

export type ReadStep =
  | { step: 'queued'; ahead: number }
  | { step: 'waiting'; seconds: number }
  | { step: 'fills'; fills: number }
  | { step: 'orders' }
  | { step: 'trades'; trades: number }
  | { step: 'writing' }

export type AddressRead = {
  /** Fills read, newest first. */
  fills: number
  /** Every fill Pacifica has for the address was read and learned from, not only the newest pages. */
  complete: boolean
  /** Closed, whole trades: the ones the agent learns from. */
  trades: number
  wins: number
  /** After every fee. */
  net: number
  markets: number
  /** When the first of those trades opened, in milliseconds. */
  first: number | null
  sentence: string | null
  by: 'claude' | 'rules'
  /** What pays, most first. */
  best: Finding[]
  /** What costs, most first. */
  mistakes: Finding[]
  /** The rules its agent would start from, with the trades and money behind each. */
  rules: Rule[]
  /** Closed trades still needed before there are rules. */
  needed: number
  /** Each closed trade's result after fees, oldest first: the line the reveal draws, ending on `net`. Ids match `best`/`mistakes` trades. */
  results: { id: number; symbol: string; pnl: number; at: number }[]
  at: number
}

export type ReadErrorCode = 'address' | 'none' | 'private' | 'busy' | 'pacifica'

export class ReadError extends Error {
  constructor(readonly code: ReadErrorCode) {
    super(code)
    this.name = 'ReadError'
  }
}

/** A Solana address: base58 for 32 bytes. */
export function isAddress(s: unknown): s is string {
  if (typeof s !== 'string' || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false
  try {
    return bs58.decode(s).length === 32
  } catch {
    return false
  }
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const round2 = (n: number) => Math.round(n * 100) / 100
/** Dollars as the read shows them: cents below $100, whole dollars with separators from there. */
const usd = (n: number) => {
  const a = Math.abs(n)
  return a >= 100 ? `$${Math.round(a).toLocaleString('en-US')}` : `$${a.toFixed(2)}`
}
const signed = (n: number) => `${n < 0 ? '−' : '+'}${usd(n)}`
/** The learner writes dollars plainly ("$6957.78"); a read shows them the way the rest of it does ("$6,958"). */
const plainDollars = (s: string) => s.replace(/\$(\d+(?:\.\d+)?)/g, (_, n: string) => usd(Number(n)))

/** What pays (sign 1) or costs (sign −1), most first, three at most. */
const top = (fs: Finding[], sign: 1 | -1) =>
  fs
    .filter(f => f.impact * sign > 0.005)
    .sort((a, b) => b.impact * sign - a.impact * sign)
    .slice(0, 3)

/** The sentence when Claude isn't there: what pays and what costs, in dollars. */
export function plainSentence(best: Finding[], mistakes: Finding[], trades: number, net: number): string | null {
  const b = best[0]
  const m = mistakes[0]
  if (b && m) return `${b.title}. ${m.title}: −${usd(m.impact)}.`
  if (b) return `${b.title}: +${usd(b.impact)}.`
  if (m) return `${m.title}: −${usd(m.impact)}.`
  if (trades) return `${trades} closed ${trades === 1 ? 'trade' : 'trades'}, ${net < 0 ? '−' : '+'}${usd(net)} after fees.`
  return null
}

/**
 * One history request when Pacifica's window has room for it, saying so while it waits. A read is someone
 * waiting at the screen, so it goes at a screen's priority: ahead of the engine's background syncing, and
 * still leaving the reserve that anything a trader does needs. If another request takes the room first, it
 * waits again, twice at most.
 */
async function heavy<T>(onStep: (s: ReadStep) => void, now: ReadStep, fn: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    const waits = !mayCall('view', HEAVY)
    if (waits) onStep({ step: 'waiting', seconds: Math.max(1, Math.ceil(refreshIn() / 1000)) })
    if (!(await waitTurn('view', 70_000, HEAVY))) throw new BusyError()
    // Back to what it was doing.
    if (waits) onStep(now)
    try {
      return await fn()
    } catch (e) {
      if (e instanceof BusyError && i < 2) continue
      throw e
    }
  }
}

const keyOf = (address: string) => crypto.createHash('sha256').update(address).digest('hex')

/** Accounts whose traders turned on Pacifica's privacy mode, by hash, from its leaderboard; read once an hour. */
const gp = globalThis as unknown as { __readPrivacy?: { at: number; keys: Set<string> } }

async function isPrivate(address: string, onStep: (s: ReadStep) => void): Promise<boolean> {
  const held = gp.__readPrivacy
  if (!held || Date.now() - held.at > 3_600_000) {
    try {
      const rows = await heavy(onStep, { step: 'fills', fills: 0 }, pacLeaderboard)
      gp.__readPrivacy = { at: Date.now(), keys: new Set(rows.filter(r => r.private).map(r => keyOf(r.address))) }
    } catch {
      // Without the list, ask again in ten minutes; until then, the last list (or none).
      gp.__readPrivacy = { at: Date.now() - 50 * 60_000, keys: held?.keys ?? new Set() }
    }
  }
  return gp.__readPrivacy!.keys.has(keyOf(address))
}

/** The fills and orders Pacifica has for the address, newest first, read a page at a time. */
async function history(address: string, onStep: (s: ReadStep) => void) {
  const p = await heavy(onStep, { step: 'fills', fills: 0 }, () => pacFillsPage(address, null, FILLS))
  const rows: PacFillRow[] = p.rows
  const complete = !p.more || !p.rows.length || p.next == null
  onStep({ step: 'fills', fills: rows.length })
  if (!rows.length) return { rows, orders: [] as PacOrderRow[], from: null, complete, equity: [] as { equity: number; at: number }[], levs: {} as Record<string, number> }

  onStep({ step: 'orders' })
  const oldest = Math.min(...rows.map(r => Number(r.created_at)))
  const orders: PacOrderRow[] = []
  let oc: string | null = null
  let covered = false
  for (let i = 0; i < ORDER_PAGES; i++) {
    await wait(GAP_MS)
    const p = await heavy(onStep, { step: 'orders' }, () => pacOrdersPage(address, oc))
    orders.push(...p.rows)
    // Orders older than the oldest fill read can't belong to these trades.
    if (!p.more || !p.rows.length || p.next == null || p.rows.some(r => Number(r.created_at) < oldest - 60_000)) {
      covered = true
      break
    }
    oc = p.next
  }
  // How far back the orders reach, when not as far as the fills: older fills are left out.
  const from = covered ? null : Math.min(...orders.map(r => Number(r.created_at)))
  await wait(GAP_MS)
  const equity = await heavy(onStep, { step: 'orders' }, () => pacEquityRange(address, 'all')).catch(() => [])
  await wait(GAP_MS)
  const lev = await heavy(onStep, { step: 'orders' }, () => pacLeverages(address)).catch(() => null)
  const levs = lev ? Object.fromEntries([...lev].map(([k, v]) => [k, v.leverage])) : {}
  return { rows, orders, from, complete: complete && covered, equity, levs }
}

/** Reads one address and learns from it, in memory. */
export async function readAddress(address: string, onStep: (s: ReadStep) => void = () => {}): Promise<AddressRead> {
  if (!isAddress(address)) throw new ReadError('address')
  let h: Awaited<ReturnType<typeof history>>
  try {
    h = await withPriority('view', async () => {
      if (await isPrivate(address, onStep)) throw new ReadError('private')
      return history(address, onStep)
    })
  } catch (e) {
    if (e instanceof ReadError) throw e
    if (e instanceof BusyError) throw new ReadError('busy')
    if (e instanceof PacificaError && (e.status === 404 || /not found|does not exist|no account/i.test(e.reason))) throw new ReadError('none')
    if (e instanceof PacificaError && e.status === 429) throw new ReadError('busy')
    throw new ReadError('pacifica')
  }
  if (!h.rows.length) throw new ReadError('none')

  const from = h.from
  const fills = h.rows
    .map(r => fillFromPacifica(r))
    .filter((f): f is Fill => f != null && (from == null || f.at >= from))
    .sort((a, b) => a.at - b.at || a.id - b.id)
  const orders = h.orders.map(orderFromPacifica).sort((a, b) => a.at - b.at || a.orderId - b.orderId)
  const trades = tradesFrom({ fills, orders, levs: h.levs, equityAt: equityFrom(h.equity) })
  // Each market's maximum leverage bounds the rules: Pacifica's market list, kept for ten minutes.
  await pacMarkets().catch(() => null)
  const lessons = lessonsOf(address, trades, [])
  const learned = learn(lessons)
  onStep({ step: 'trades', trades: learned.trades })

  const whole = trades.filter(t => t.closedAt != null && !t.truncated && t.exit != null)
  const best = top(learned.best, 1)
  const mistakes = top(learned.mistakes, -1)
  const rules = (learned.strategy?.lines ?? []).slice(0, 4).map(r => (r.why ? { ...r, why: plainDollars(r.why) } : r))

  let sentence: string | null = null
  let by: AddressRead['by'] = 'rules'
  if (learned.trades > 0 && claudeOn()) {
    onStep({ step: 'writing' })
    try {
      const said = await writeRead({
        closedTrades: learned.trades,
        wins: learned.wins,
        netAfterFees: signed(learned.pnl),
        markets: [...new Set(whole.map(t => t.symbol))],
        liquidations: whole.filter(t => t.reason === 'liquidated').length,
        withoutAStop: whole.filter(t => t.stop == null).length,
        bestMoves: best.map(f => ({ title: f.title, detail: plainDollars(f.detail), result: signed(f.impact), trades: f.trades.length })),
        costliestHabits: mistakes.map(f => ({ title: f.title, detail: plainDollars(f.detail), result: signed(f.impact), trades: f.trades.length })),
        rules: rules.map(r => r.text),
      })
      // One line on a phone's read: a long one gives way to the plain sentence.
      if (said.trim() && said.length <= 170) {
        sentence = said.trim()
        by = 'claude'
      }
    } catch {
      sentence = null
    }
  }
  sentence ??= plainSentence(best, mistakes, learned.trades, learned.pnl)

  return {
    fills: h.rows.length,
    complete: h.complete,
    trades: learned.trades,
    wins: learned.wins,
    net: round2(learned.pnl),
    markets: new Set(whole.map(t => t.symbol)).size,
    first: whole.length ? Math.min(...whole.map(t => t.openedAt)) : null,
    sentence,
    by,
    best,
    mistakes,
    rules,
    needed: learned.needed,
    results: lessons
      .filter(p => p.status === 'closed' && p.pnl != null)
      .sort((a, b) => (a.closed_at ?? 0) - (b.closed_at ?? 0) || a.id - b.id)
      .map(p => ({ id: p.id, symbol: p.symbol, pnl: Math.round((p.pnl ?? 0) * 10_000) / 10_000, at: (p.closed_at ?? 0) * 1000 })),
    at: Date.now(),
  }
}

// ---- held for a while, and one read at a time in a line ------------------------------------------------

type Running = { p: Promise<AddressRead>; listeners: Set<(s: ReadStep) => void>; last: ReadStep | null }
type Waiter = { go: () => void; tell: (ahead: number) => void }
const g = globalThis as unknown as { __addressReads?: { kept: Map<string, AddressRead>; running: Map<string, Running>; line: Waiter[]; busy: boolean } }
const st: NonNullable<typeof g.__addressReads> = (g.__addressReads ??= { kept: new Map(), running: new Map(), line: [], busy: false })

/** The read held for this address, if it's still fresh. */
export function heldRead(address: string): AddressRead | null {
  const r = st.kept.get(keyOf(address))
  if (!r) return null
  if (Date.now() - r.at > KEEP_MS) {
    st.kept.delete(keyOf(address))
    return null
  }
  return r
}

/** Waits for its turn, one read at a time; `tell` hears how many reads are ahead each time that changes. */
function turn(tell: (ahead: number) => void): Promise<void> {
  if (!st.busy && !st.line.length) {
    st.busy = true
    return Promise.resolve()
  }
  if (st.line.length >= IN_LINE) return Promise.reject(new ReadError('busy'))
  return new Promise<void>((resolve, reject) => {
    const me: Waiter = { go: () => {}, tell }
    const timer = setTimeout(() => {
      st.line = st.line.filter(w => w !== me)
      st.line.forEach((w, i) => w.tell(i + 1))
      reject(new ReadError('busy'))
    }, LINE_WAIT_MS)
    me.go = () => {
      clearTimeout(timer)
      resolve()
    }
    st.line.push(me)
    tell(st.line.length)
  })
}

/** The read that ran is done: the next in line goes, and the rest move up. */
function next() {
  const n = st.line.shift()
  if (!n) {
    st.busy = false
    return
  }
  n.go()
  st.line.forEach((w, i) => w.tell(i + 1))
}

/**
 * The read for an address: held if fresh, joined if one is running or waiting (with its steps from then on),
 * else a new one in line. `mayStart` decides whether a new read may begin (the caller’s hourly count); held and
 * joined reads are free.
 */
export async function readHeld(address: string, onStep: (s: ReadStep) => void = () => {}, mayStart: () => boolean = () => true): Promise<AddressRead> {
  if (!isAddress(address)) throw new ReadError('address')
  const held = heldRead(address)
  if (held) return held
  const key = keyOf(address)
  const running = st.running.get(key)
  if (running) {
    running.listeners.add(onStep)
    if (running.last) onStep(running.last)
    return running.p
  }
  if (!mayStart()) throw new ReadError('busy')
  const listeners = new Set([onStep])
  const r: Running = { listeners, last: null, p: Promise.resolve(null as unknown as AddressRead) }
  const tell = (s: ReadStep) => {
    r.last = s
    for (const l of listeners) l(s)
  }
  r.p = (async () => {
    await turn(ahead => tell({ step: 'queued', ahead }))
    try {
      const read = await readAddress(address, tell)
      for (const [k, v] of st.kept) if (Date.now() - v.at > KEEP_MS) st.kept.delete(k)
      st.kept.set(key, read)
      return read
    } finally {
      next()
    }
  })().finally(() => st.running.delete(key))
  st.running.set(key, r)
  return r.p
}

/** Forgets every held read, the line and the privacy list (for the tests). */
export function forgetReads() {
  gp.__readPrivacy = undefined
  st.kept.clear()
  st.running.clear()
  st.line = []
  st.busy = false
}

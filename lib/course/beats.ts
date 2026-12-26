import { levels as findLevels } from '@/lib/ta/structure'
import { lossAtStop } from '@/lib/live/limits'
import { TAKER_FEE } from '@/lib/practice/math'
import { FRAME_MS, type Candle, type Frame } from '@/lib/markets/types'
import type { ReplayTrade } from '@/lib/client/replay'
import { cash, price, signedCash, type DebriefKind } from './debrief'

/**
 * The replay in three beats, as arithmetic on the trade and its real candles:
 *
 *   1. Set up      what stood on the chart before the entry: the levels, and the hour's run.
 *   2. The move    the one move that decided the trade, ringed and ruled, then your agent's version of it.
 *   3. The path    your trade's path, and its version's beside it, with no money, priced on the same candles.
 *
 * Its version changes one move only, and knows only what was on the chart at your entry: the levels from the
 * candles before it, your own stop distance, your own exits. It enters with a limit that may never fill, and it
 * says so. When its version does worse than yours, the line says that too.
 */

export type Pt = { ms: number; p: number }
export type StoodLevel = { price: number; touches: number; at: number[]; role: 'support' | 'resistance' }
export type BeatRuler = { a: number; b: number; ms: number; label: string; tone: 'ink' | 'down' | 'up' | 'agent' }
export type MoveKey = 'setup' | 'entry' | 'stop' | 'wait' | 'exit'

export type Deciding = {
  key: MoveKey
  /** One sentence, one dollar figure: "You opened 2.5% into a run. Cost $1.25." */
  line: string
  /** The moment and price the machine rings. */
  ms: number
  p: number
  ruler: BeatRuler | null
  /** True when the move was the right one. */
  right: boolean
}

export type MineKind = 'skip' | 'level' | 'stop' | 'lev' | 'target' | 'same'
export type Mine = {
  kind: MineKind
  /** Beat two, in magenta: "Mine: no trade here." */
  say: string
  /** The machine's compare at the end: "Mine: no trade. $0 instead of −$1.25. No money." */
  compare: string
  /** Its version's result, fees in; null when it is the same move. */
  pnl: number | null
  fill: Pt | null
  exit: (Pt & { how: 'stop' | 'target' | 'close' | 'end' }) | null
  /** Its path from the fill to the exit, for the magenta dashes. Empty when it would retrace yours exactly. */
  path: Pt[]
  /** Where its one move sits in beat two: a price line (its entry, stop or take profit), or a mark at your entry. */
  mark: { p: number; ms: number; label: string; line: boolean }
  worse: boolean
  /** For the same trade at a lower leverage: its size as a share of yours. */
  scale?: number
}

export type Beats = {
  setup: { line: string; levels: StoodLevel[]; run: number | null }
  deciding: Deciding
  mine: Mine | null
  path: Pt[]
  /** Where the path's prices came from, said under the chart. */
  src: string
}

const FRAME_WORDS: Record<Frame, string> = { '1m': '1-minute', '5m': '5-minute', '15m': '15-minute', '1h': '1-hour', '4h': '4-hour', '1d': 'daily' }
const pc = (f: number) => {
  const x = Math.abs(f) * 100
  return `${x < 0.1 ? x.toFixed(2) : x < 10 ? x.toFixed(1) : x.toFixed(0)}%`.replace(/\.0%$/, '%')
}
const whole = (n: number) => (Math.abs(n - Math.round(n)) < 0.005 ? `$${Math.round(n)}` : `$${n.toFixed(2)}`)
const minutes = (m: number) => (m <= 1 ? 'a minute' : `${Math.round(m)} minutes`)

/** The candle that holds a moment (ms), or the nearest one. */
function at(cs: Candle[], ms: number, f: Frame): number {
  const bar = FRAME_MS[f]
  for (let i = 0; i < cs.length; i++) if (cs[i].ts + bar > ms) return i
  return cs.length - 1
}

type Voice = { S: string; s: string; your: string; Your: string; you: string }
function voiceOf(t: ReplayTrade): Voice {
  if (t.example && !t.call) return { S: 'This one', s: 'this one', your: 'its', Your: 'Its', you: 'it' }
  if (t.who === 'agent') return { S: 'It', s: 'it', your: 'its', Your: 'Its', you: 'it' }
  return { S: 'You', s: 'you', your: 'your', Your: 'Your', you: 'you' }
}

/** The levels that stood when the trade opened: from the candles before its entry candle, the nearest on each side within 3%. */
export function levelsAt(cs: Candle[], iIn: number, entry: number, known: number | null = null): StoodLevel[] {
  const pre = cs.slice(0, Math.max(0, iIn))
  const out: StoodLevel[] = []
  if (pre.length >= 12) {
    const lv = findLevels(pre).filter(l => l.touches >= 2 && Math.abs(l.price - entry) / entry < 0.03)
    const below = lv.filter(l => l.price <= entry).sort((a, b) => b.price - a.price)[0]
    const above = lv.filter(l => l.price > entry).sort((a, b) => a.price - b.price)[0]
    for (const l of [below, above]) if (l) out.push({ price: l.price, touches: l.touches, at: l.points.map(p => p.i), role: l.price <= entry ? 'support' : 'resistance' })
  }
  // A lesson built on a level (the example's) always shows that level.
  if (known != null && !out.some(l => Math.abs(l.price - known) / known < 0.002)) {
    const touches: number[] = []
    for (let i = 0; i < pre.length; i++) if (Math.abs(pre[i].l - known) / known < 0.0035 && (!touches.length || i - touches[touches.length - 1] >= 4)) touches.push(i)
    const role = known <= entry ? 'support' : 'resistance'
    const rest = out.filter(l => l.role !== role)
    out.length = 0
    out.push({ price: known, touches: Math.max(2, touches.length), at: touches, role }, ...rest)
  }
  return out
}

/** The hour before the entry, as a share of price (positive is up): the recorded context first, else the candles. */
export function runBefore(t: ReplayTrade, cs: Candle[], f: Frame): number | null {
  if (t.move1h != null) return t.move1h
  const ms = t.openedAt * 1000 - 3_600_000
  if (!cs.length || cs[0].ts > ms) return null
  const c = cs[at(cs, ms, f)]
  return c && c.c > 0 ? t.entry / c.c - 1 : null
}

function setupLine(t: ReplayTrade, v: Voice, lv: StoodLevel[], run: number | null): string {
  const head = t.example && !t.call ? 'Before the entry' : `Before ${v.s} opened`
  const lvl = !lv.length ? 'no level' : lv.length === 1 ? `a level at ${price(lv[0].price)} that held ${lv[0].touches} times` : `levels at ${price(lv[0].price)} and ${price(lv[1].price)}`
  const r = run == null ? null : Math.abs(run) >= 0.008 ? `a ${pc(run)} ${run > 0 ? 'run' : 'drop'}` : 'a quiet hour'
  return r ? `${head}: ${lvl}, and ${r}.` : `${head}: ${lvl}.`
}

/** The trade's path: the page's two-second readings when they cover it, the candles' closes otherwise and in any gap. */
export function pathOf(t: ReplayTrade, cs: Candle[], f: Frame, samples: Pt[] = []): { pts: Pt[]; src: string } {
  const open = t.openedAt * 1000
  const close = t.closedAt * 1000
  const exit = t.exit ?? t.entry
  const bar = FRAME_MS[f]
  const closes = (from: number, to: number): Pt[] => cs.filter(c => c.ts + bar > from && c.ts + bar < to).map(c => ({ ms: c.ts + bar, p: c.c }))
  const inside = samples.filter(s => s.ms > open && s.ms < close)
  if (inside.length >= 10) {
    const pts: Pt[] = [{ ms: open, p: t.entry }]
    for (const s of [...inside, { ms: close, p: exit }]) {
      const last = pts[pts.length - 1]
      if (s.ms - last.ms > 30_000) pts.push(...closes(last.ms, s.ms))
      pts.push(s)
    }
    return { pts, src: 'Prices as this page saw them, every 2 s' }
  }
  return { pts: [{ ms: open, p: t.entry }, ...closes(open, close), { ms: close, p: exit }], src: `From ${FRAME_WORDS[f]} mark-price candles` }
}

type Sim = { fill: Pt | null; exit: (Pt & { how: 'stop' | 'target' | 'close' | 'end' }) | null; pnl: number; path: Pt[] }

/**
 * One version of the trade on the candles after its entry: a market entry at a moment, or a limit that fills when
 * a later candle reaches it. In a candle that touches both the stop and the take profit, the stop counts first.
 * It closes at its stop, its take profit, the moment you closed by hand (`close`), or the chart's last close.
 */
export function simulate(o: {
  t: ReplayTrade
  cs: Candle[]
  f: Frame
  size: number
  entry: { ms: number; p: number } | { limit: number; until: number }
  stop: number | null
  /** For a limit: the stop at this distance from its fill. */
  stopPct?: number | null
  target: number | null
  close: Pt | null
  feeRate?: number
}): Sim {
  const { t, cs, f } = o
  const bar = FRAME_MS[f]
  const d = t.side === 'long' ? 1 : -1
  const open = t.openedAt * 1000
  let fill: Pt | null = null
  let i0 = -1
  if ('limit' in o.entry) {
    const lim = o.entry.limit
    for (let i = at(cs, open, f) + 1; i < cs.length && cs[i].ts < o.entry.until; i++) {
      const c = cs[i]
      if (d > 0 ? c.l <= lim : c.h >= lim) {
        fill = { ms: c.ts + bar / 2, p: lim }
        i0 = i
        break
      }
    }
    if (!fill) return { fill: null, exit: null, pnl: 0, path: [] }
  } else {
    fill = { ms: o.entry.ms, p: o.entry.p }
    i0 = at(cs, fill.ms, f)
  }
  const stop = 'limit' in o.entry ? (o.stopPct != null ? fill.p * (1 - d * o.stopPct) : null) : o.stop
  // Your close by hand only counts once its version is in: a limit that filled later runs on its own exits.
  const close = o.close && o.close.ms > fill.ms ? o.close : null
  const path: Pt[] = [fill]
  let exit: Sim['exit'] = null
  // The fill's own candle may have moved before the fill: only the candles after it can hit a stop or a take profit.
  for (let i = i0 + 1; i < cs.length && !exit; i++) {
    const c = cs[i]
    const end = c.ts + bar
    if (stop != null && (d > 0 ? c.l <= stop : c.h >= stop)) exit = { ms: c.ts + bar / 2, p: stop, how: 'stop' }
    else if (o.target != null && (d > 0 ? c.h >= o.target : c.l <= o.target)) exit = { ms: c.ts + bar / 2, p: o.target, how: 'target' }
    else if (close && end > close.ms) exit = { ...close, how: 'close' }
    else path.push({ ms: end, p: c.c })
  }
  if (!exit) {
    const last = path[path.length - 1]
    exit = close && close.ms <= last.ms ? { ...close, how: 'close' } : { ...last, how: 'end' }
    if (exit.how === 'end') path.pop()
  }
  path.push({ ms: exit.ms, p: exit.p })
  const rate = o.feeRate ?? TAKER_FEE
  const pnl = (o.size * d * (exit.p - fill.p)) / fill.p - o.size * rate * 2
  return { fill, exit, pnl: Math.round(pnl * 100) / 100, path }
}

/** The one move that decided the trade, from its lesson. */
export function decidingOf(t: ReplayTrade, what: DebriefKind, cs: Candle[], f: Frame, lv: StoodLevel[], run: number | null, o: { usual?: number | null; feeRate?: number; moves?: { key: MoveKey; verdict: string; ms: number; cost?: number }[] } = {}): Deciding {
  const v = voiceOf(t)
  const long = t.side === 'long'
  const d = long ? 1 : -1
  const open = t.openedAt * 1000
  const close = t.closedAt * 1000
  const exit = t.exit ?? t.entry
  const pnl = t.pnl
  const lost = pnl < -0.0005
  const tail = lost ? ` Cost ${cash(-pnl)}.` : pnl > 0.0005 ? ` It made ${cash(pnl)}.` : ''
  const rate = o.feeRate ?? TAKER_FEE
  const stopPct = t.stop != null ? Math.abs(t.entry - t.stop) / t.entry : null
  const worst = stopPct != null ? lossAtStop(t.size, stopPct, rate) : null
  const behind = lv.find(l => (long ? l.price <= t.entry : l.price >= t.entry)) ?? null
  const ring = (key: MoveKey, line: string, ms = open, p = t.entry, ruler: BeatRuler | null = null, right = false): Deciding => ({ key, line, ms, p, ruler, right })

  if (what.kind === 'habit') {
    if (what.habit === 'after-loss') return ring('entry', `${v.S} opened ${minutes(t.ctx?.sinceLastMin ?? 0)} after a loss.${tail}`)
    if (what.habit === 'chase') {
      const r = Math.abs(run ?? 0.02)
      const from = t.entry / (1 + (run ?? d * 0.02))
      return ring('entry', `${v.S} opened ${pc(r)} into a ${long ? 'run' : 'drop'}.${tail}`, open, t.entry, { a: from, b: t.entry, ms: open, label: `${(run ?? 0) >= 0 ? '+' : '−'}${pc(r)} in an hour`, tone: 'ink' })
    }
    if (what.habit === 'trend') return ring('setup', `${v.S} went ${t.side} against the 1-hour trend.${tail}`)
    if (what.habit === 'leverage') {
      const u = o.usual != null && o.usual < t.leverage ? o.usual : null
      const moved = Math.abs(exit - t.entry) / t.entry
      return ring('entry', u != null ? `${t.leverage}×, above ${v.your} usual ${u}×.${tail}` : `At ${t.leverage}×, a ${pc(1 / t.leverage)} move takes the whole ${whole(t.margin)}.${tail}`, close, exit, { a: t.entry, b: exit, ms: close, label: `${pc(moved)} × ${t.leverage}`, tone: 'ink' })
    }
    // A stop moved wider.
    const first = t.ctx?.stopPct ?? null
    const firstStop = first != null ? t.entry * (1 - d * first) : null
    return ring('stop', `${v.S} moved ${v.your} stop wider.${tail}`, open, t.stop ?? t.entry, firstStop != null && t.stop != null ? { a: firstStop, b: t.stop, ms: open, label: `wider by ${pc(Math.abs(t.stop - firstStop) / t.entry)}`, tone: 'down' } : null)
  }

  const basic = what.basic
  if (basic === 'stop') {
    if (t.stop == null || worst == null) return ring('stop', `No stop on the order. All ${whole(t.margin)} was at risk.${tail}`)
    const r: BeatRuler = { a: t.entry, b: t.stop, ms: open, label: `${cash(worst)} at the stop`, tone: 'down' }
    if (t.reason === 'stop') return ring('stop', `${v.Your} stop closed it at ${signedCash(pnl)}, the loss ${v.you} chose.`, close, exit, r, true)
    return ring('stop', `The most it could lose was ${cash(worst)}, chosen before it opened.`, open, t.stop, r, true)
  }
  if (basic === 'leverage') {
    const moved = Math.abs(exit - t.entry) / t.entry
    return ring('entry', `At ${t.leverage}×, ${t.symbol} moved ${pc(moved)} and ${v.your} ${whole(t.margin)} moved ${pc(moved * t.leverage)}.`, close, exit, { a: t.entry, b: exit, ms: close, label: `${pc(moved)} × ${t.leverage}`, tone: 'ink' }, t.leverage <= 3)
  }
  if (basic === 'cost') {
    const fp = t.size > 0 ? t.fees / t.size : 0
    const be = t.entry * (1 + d * fp)
    return ring('entry', `${cash(t.fees)} in fees, open and close. ${t.symbol} had to ${long ? 'rise' : 'fall'} ${pc(fp)} first.`, open, t.entry, { a: t.entry, b: be, ms: open, label: 'break-even', tone: 'ink' }, true)
  }
  if (basic === 'level') {
    if (behind) {
      const dist = Math.abs(t.entry - behind.price) / t.entry
      const r: BeatRuler = { a: t.entry, b: behind.price, ms: open, label: `${pc(dist)} to the level`, tone: 'agent' }
      if (t.atLevel || dist < 0.004) return ring('setup', `${v.S} went in at a level ${t.symbol} had held.${tail}`, open, behind.price, r, true)
      return ring('setup', `${v.S} went in ${pc(dist)} from the level.${tail}`, open, t.entry, r)
    }
    return ring('setup', `No level near the entry: nothing said where ${v.you}’d be wrong.${tail}`)
  }
  // The exit.
  const wait = o.moves?.find(m => m.key === 'wait' && m.verdict === 'cost')
  if (t.reason === 'target') return ring('exit', `${v.Your} take profit closed it: ${signedCash(pnl)}.`, close, exit, { a: t.entry, b: exit, ms: close, label: `+${pc(Math.abs(exit - t.entry) / t.entry)}`, tone: 'up' }, true)
  if (t.reason === 'stop') return ring('exit', `${v.Your} stop closed it: ${signedCash(pnl)}, the loss ${v.you} chose.`, close, exit, null, true)
  if (t.reason === 'liquidated') return ring('exit', `Liquidated at ${price(exit)}.${tail}`, close, exit)
  if (t.reason === 'rule') return ring('exit', `Its rule closed it: ${signedCash(pnl)}.`, close, exit, null, true)
  if (wait && wait.cost) {
    const best = long ? t.hi : t.lo
    return ring('wait', `Up here, with no take profit waiting. ${v.S} gave back ${cash(wait.cost)}.`, wait.ms, best, { a: best, b: exit, ms: close, label: `gave back ${cash(wait.cost)}`, tone: 'down' })
  }
  return ring('exit', `${v.S} closed it by hand: ${signedCash(pnl)}.${t.target == null ? ' No take profit was waiting.' : ''}`, close, exit, null, pnl >= 0)
}

/** Its version of the deciding move. Null for its own trades and calls: there is nothing to compare them with. */
export function mineOf(t: ReplayTrade, what: DebriefKind, cs: Candle[], f: Frame, lv: StoodLevel[], run: number | null, o: { usual?: number | null; feeRate?: number } = {}): Mine | null {
  if (t.who === 'agent' || t.call) return null
  const long = t.side === 'long'
  const d = long ? 1 : -1
  const open = t.openedAt * 1000
  const exitP = t.exit ?? t.entry
  const close: Pt | null = t.reason === 'manual' || t.reason == null ? { ms: t.closedAt * 1000, p: exitP } : null
  const money = !t.example
  const behind = lv.find(l => (long ? l.price <= t.entry : l.price >= t.entry)) ?? null
  const ahead = lv.find(l => (long ? l.price > t.entry : l.price < t.entry)) ?? null
  const yours = signedCash(t.pnl)
  const until = Math.max(t.closedAt * 1000, open + 3_600_000)
  const stopPct = t.stop != null ? Math.abs(t.entry - t.stop) / t.entry : null
  const tailOf = (pnl: number) => (pnl < t.pnl - 0.004 ? ' Yours did better.' : money ? ' No money.' : '')
  const same = (say: string): Mine => ({ kind: 'same', say, compare: `The same move, the same ${yours}.`, pnl: null, fill: null, exit: null, path: [], mark: { p: t.entry, ms: open, label: 'Mine: the same', line: false }, worse: false })
  const skip = (say: string): Mine => ({
    kind: 'skip',
    say,
    compare: `Mine: no trade. $0 instead of ${yours}.${tailOf(0)}`,
    pnl: 0,
    fill: null,
    exit: null,
    path: [],
    mark: { p: t.entry, ms: open, label: 'Mine: no trade', line: false },
    worse: t.pnl > 0.004,
  })
  const still = (s: Sim) => (s.exit?.how === 'end' ? ', still open here' : '')
  const level = (lp: number, say: string): Mine => {
    const s = simulate({ t, cs, f, size: t.size, entry: { limit: lp, until }, stop: null, stopPct, target: t.target, close, feeRate: o.feeRate })
    if (!s.fill) return { kind: 'level', say, compare: 'Price never came back. Mine: no trade, $0.', pnl: 0, fill: null, exit: null, path: [], mark: { p: lp, ms: open, label: `Mine: ${price(lp)}`, line: true }, worse: t.pnl > 0.004 }
    return { kind: 'level', say, compare: `Mine: in at ${price(lp)}${still(s)}. ${signedCash(s.pnl)} instead of ${yours}.${tailOf(s.pnl)}`, pnl: s.pnl, fill: s.fill, exit: s.exit, path: s.path, mark: { p: lp, ms: open, label: `Mine: ${price(lp)}`, line: true }, worse: s.pnl < t.pnl - 0.004 }
  }
  const stopAt = (sp: number, say: string): Mine => {
    const s = simulate({ t, cs, f, size: t.size, entry: { ms: open, p: t.entry }, stop: sp, target: t.target, close, feeRate: o.feeRate })
    const mark = { p: sp, ms: open, label: `Mine: stop ${price(sp)}`, line: true }
    // Never reached: the same exit as yours, and what the stop changed is the most it could have lost.
    if (s.exit?.how === 'close') {
      const risk = lossAtStop(t.size, Math.abs(t.entry - sp) / t.entry, o.feeRate ?? TAKER_FEE)
      return { kind: 'stop', say, compare: `Mine: stop at ${price(sp)}, never reached. The same exit, with at most ${cash(risk)} at risk.`, pnl: t.pnl, fill: s.fill, exit: s.exit, path: [], mark, worse: false }
    }
    return { kind: 'stop', say, compare: `Mine: stop at ${price(sp)}${still(s)}. ${signedCash(s.pnl)} instead of ${yours}.${tailOf(s.pnl)}`, pnl: s.pnl, fill: s.fill, exit: s.exit, path: s.path, mark, worse: s.pnl < t.pnl - 0.004 }
  }
  const lev = (L: number): Mine => {
    // The same path, a smaller size: every dollar of it, fees too, scales with the size.
    const pnl = Math.round(((t.pnl * L) / t.leverage) * 100) / 100
    return { kind: 'lev', say: `Mine: the same trade at ${L}×.`, compare: `Mine: ${L}×. ${signedCash(pnl)} instead of ${yours}.${tailOf(pnl)}`, pnl, fill: { ms: open, p: t.entry }, exit: { ms: t.closedAt * 1000, p: exitP, how: 'close' }, path: [], mark: { p: t.entry, ms: open, label: `Mine: ${L}×`, line: false }, worse: pnl < t.pnl - 0.004, scale: L / t.leverage }
  }
  const targetAt = (tp: number, say: string): Mine => {
    const s = simulate({ t, cs, f, size: t.size, entry: { ms: open, p: t.entry }, stop: t.stop, target: tp, close, feeRate: o.feeRate })
    const out = s.exit ? price(s.exit.p) : price(tp)
    return { kind: 'target', say, compare: `Mine: out at ${out}${still(s)}. ${signedCash(s.pnl)} instead of ${yours}.${tailOf(s.pnl)}`, pnl: s.pnl, fill: s.fill, exit: s.exit, path: s.path, mark: { p: tp, ms: open, label: `Mine: take profit ${price(tp)}`, line: true }, worse: s.pnl < t.pnl - 0.004 }
  }
  // Just past the level: 0.4% beyond it, where a test of the level doesn't reach.
  const under = (lp: number) => lp * (1 - d * 0.004)

  if (what.kind === 'habit') {
    if (what.habit === 'after-loss') return skip('Mine: no trade here. I wait an hour after a loss.')
    if (what.habit === 'chase') return behind ? level(behind.price, `Mine: wait for ${price(behind.price)}, the level.`) : skip(`Mine: no trade here. A ${long ? 'run' : 'drop'}, and no level.`)
    if (what.habit === 'trend') return skip('Mine: no trade against the 1-hour trend.')
    if (what.habit === 'leverage') {
      const L = o.usual != null && o.usual < t.leverage ? o.usual : t.leverage > 3 ? 3 : null
      return L != null && t.reason !== 'liquidated' ? lev(L) : same('Mine: the same.')
    }
    const first = t.ctx?.stopPct ?? null
    return first != null ? stopAt(t.entry * (1 - d * first), 'Mine: the stop where you first put it.') : same('Mine: the same stop.')
  }
  const b = what.basic
  if (b === 'stop') {
    if (t.stop == null) return behind ? stopAt(under(behind.price), `Mine: a stop just past ${price(behind.price)}, the level.`) : stopAt(t.entry * (1 - d * 0.02), 'Mine: a stop 2% away.')
    // Your stop sat between the entry and the level: a test of the level reaches it first.
    if (behind && (long ? t.stop > behind.price : t.stop < behind.price) && Math.abs(t.entry - behind.price) / t.entry < 0.03) return stopAt(under(behind.price), `Mine: the stop just past ${price(behind.price)}, the level.`)
    return same('Mine: the same stop.')
  }
  if (b === 'leverage') return t.leverage > 3 && t.reason !== 'liquidated' ? lev(3) : same('Mine: the same. 3× or less.')
  if (b === 'cost') return same('Mine: the same. I count the fees first.')
  if (b === 'level') {
    if (behind && (t.atLevel || Math.abs(t.entry - behind.price) / t.entry < 0.004)) return same('Mine: the same. In at the level.')
    return behind ? level(behind.price, `Mine: wait for ${price(behind.price)}, the level.`) : skip('Mine: no trade here. No level to be wrong at.')
  }
  // The exit.
  if (t.target == null && ahead && t.reason !== 'target') return targetAt(ahead.price, `Mine: a take profit at ${price(ahead.price)}, the next level.`)
  return same('Mine: the same exits.')
}

/** All three beats for one closed trade. */
export function beatsOf(
  t: ReplayTrade,
  what: DebriefKind,
  cs: Candle[],
  f: Frame,
  o: { usual?: number | null; feeRate?: number; samples?: Pt[]; level?: number | null; moves?: { key: MoveKey; verdict: string; ms: number; cost?: number }[] } = {},
): Beats {
  const iIn = at(cs, t.openedAt * 1000, f)
  const lv = levelsAt(cs, iIn, t.entry, o.level ?? null)
  const run = runBefore(t, cs, f)
  const v = voiceOf(t)
  const path = pathOf(t, cs, f, o.samples ?? [])
  return {
    setup: { line: setupLine(t, v, lv, run), levels: lv, run },
    deciding: decidingOf(t, what, cs, f, lv, run, o),
    mine: mineOf(t, what, cs, f, lv, run, o),
    path: path.pts,
    src: path.src,
  }
}

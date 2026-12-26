import { levels } from '@/lib/ta/structure'
import { lossAtStop } from '@/lib/live/limits'
import { TAKER_FEE } from '@/lib/practice/math'
import { held as heldFor, pct, px, usd } from '@/lib/client/format'
import { FRAME_MS, TF_MS, type Candle, type Frame } from '@/lib/markets/types'
import type { PositionView } from '@/lib/views'
import type { RuleCtx } from '@/lib/course/rules'

/**
 * The replay of one closed trade, as plain arithmetic on the trade and its real candles: the window to
 * draw, the five moves (Setup, Entry, Stop, The wait, Exit) each with a verdict, what holding it without a
 * stop would be worth now, and the two lines of the lesson. Nothing here is invented: a move that can't be
 * read from the trade says less, never more. Lessons on real past charts are found the same way, on real
 * candles, and are labelled examples.
 */

export type ReplayTrade = {
  key: string
  who: 'you' | 'agent'
  symbol: string
  marketId: string
  side: 'long' | 'short'
  leverage: number
  margin: number
  size: number
  entry: number
  exit: number | null
  stop: number | null
  target: number | null
  /** Unix seconds. */
  openedAt: number
  closedAt: number
  pnl: number
  /** 'rule': the way out its strategy gave it (an agent's trade only). */
  reason: 'manual' | 'stop' | 'target' | 'rule' | 'liquidated' | null
  hi: number
  lo: number
  fees: number
  atLevel: boolean | null
  chased: boolean | null
  withTrend: boolean | null
  move1h: number | null
  note: { good: string[]; bad: string[]; numbers: string } | null
  /** The trade's id in your record, when it is one of yours. */
  id?: number
  /** The whole context it opened with (minutes since a loss, the stop it first had), when recorded. */
  ctx?: RuleCtx | null
  /** A lesson on a real past chart: no money, nobody's trade. */
  example?: { title: string; candles: Candle[]; tf: Frame; level: number | null }
  /** Your agent's call: its trade with no money, on live prices, sized like its real ones. */
  call?: boolean
}

export function fromView(p: PositionView): ReplayTrade | null {
  if (p.closed_at == null || p.exit == null) return null
  const c = p.context
  return {
    key: `t${p.id}`,
    who: p.who === 'agent' ? 'agent' : 'you',
    symbol: p.symbol,
    marketId: p.market_id,
    side: p.side,
    leverage: p.leverage,
    margin: p.margin,
    size: p.size,
    entry: p.entry,
    exit: p.exit,
    stop: p.stop,
    target: p.target,
    openedAt: p.opened_at,
    closedAt: p.closed_at,
    pnl: p.pnl ?? 0,
    reason: p.reason,
    hi: p.hi,
    lo: p.lo,
    fees: p.fee_open + (p.fee_close ?? 0),
    atLevel: c?.atLevel ?? null,
    chased: c?.chased ?? null,
    withTrend: c?.withTrend ?? null,
    move1h: c?.move1h ?? null,
    note: p.note,
    id: p.id,
    ctx: (c as RuleCtx | null) ?? null,
  }
}

/** A frame that shows the whole trade in 20–60 candles: one-minute candles for a trade under 25 minutes. */
export function pickTf(seconds: number): Frame {
  if (seconds <= 25 * 60) return '1m'
  if (seconds <= 2.5 * 3600) return '5m'
  if (seconds <= 10 * 3600) return '15m'
  if (seconds <= 2.5 * 86_400) return '1h'
  return '4h'
}

/** The candles to ask for: some before the entry for context, the trade, and after it for the third act. */
export function windowOf(t: ReplayTrade, tf: Frame, nowMs: number): { from: number; to: number } {
  const bar = FRAME_MS[tf]
  const bars = Math.max(1, Math.ceil(((t.closedAt - t.openedAt) * 1000) / bar))
  const lead = Math.min(48, Math.max(18, Math.round(bars * 1.2)))
  const tail = Math.min(30, Math.max(8, Math.round(bars * 0.8)))
  // For a trade that closed moments ago the window runs to now: to the end of the current candle, so the
  // window (and the request for it) holds still for a whole candle instead of changing on every render.
  const nowEnd = Math.ceil(nowMs / bar) * bar
  return { from: t.openedAt * 1000 - lead * bar, to: Math.min(nowEnd, t.closedAt * 1000 + tail * bar) }
}

/** The candle that holds a moment (ms), or the nearest one. */
export function indexAt(candles: Candle[], ms: number, tf: Frame): number {
  const bar = FRAME_MS[tf]
  for (let i = 0; i < candles.length; i++) if (candles[i].ts + bar > ms) return i
  return candles.length - 1
}

/**
 * The candles with their holes filled: the five-minute feed skips a candle now and then, and a replay must never
 * show a gap in a trade's path. A missing candle is the last close carried forward (flat, no volume), up to
 * `until` (ms) at the end as well. Returns how many were filled, so the page can say where its prices came from.
 */
export function fillForward(cs: Candle[], tf: Frame, until: number | null = null): { candles: Candle[]; filled: number } {
  const bar = FRAME_MS[tf]
  const out: Candle[] = []
  let filled = 0
  const flat = (ts: number, p: number): Candle => ({ ts, o: p, h: p, l: p, c: p, v: 0 })
  for (const c of cs) {
    const prev = out[out.length - 1]
    if (prev && c.ts <= prev.ts) continue
    if (prev) for (let ts = prev.ts + bar; ts <= c.ts - bar / 2 && filled < 600; ts += bar) (out.push(flat(ts, out[out.length - 1].c)), filled++)
    out.push(c)
  }
  if (until != null && out.length) for (let ts = out[out.length - 1].ts + bar; ts + bar <= until + bar / 2 && filled < 600; ts += bar) (out.push(flat(ts, out[out.length - 1].c)), filled++)
  return { candles: out, filled }
}

const dir = (t: ReplayTrade) => (t.side === 'long' ? 1 : -1)
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five']
/** "$20" for whole dollars, "$20.50" otherwise. */
export const money = (n: number) => (Math.abs(n - Math.round(n)) < 0.005 ? `$${Math.round(n)}` : usd(n))
/** "2%", "2.2%": one decimal at most, none when it's whole. */
const pc = (f: number) => `${(f * 100).toFixed(1).replace(/\.0$/, '')}%`
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

/** What the trade could lose at its stop when it was placed: the same worst case the ticket showed. */
export function worstAtStop(t: ReplayTrade): number | null {
  if (t.stop == null) return null
  return lossAtStop(t.size, Math.abs(t.entry - t.stop) / t.entry, TAKER_FEE)
}

export type Move = { key: 'setup' | 'entry' | 'stop' | 'wait' | 'exit'; name: string; line: string; verdict: 'right' | 'cost' | 'note'; cost?: number; ms: number }

/** The five moves, each with what happened and a verdict. Costs are dollars the move cost, when that can be counted. */
export function movesOf(t: ReplayTrade, candles: Candle[], tf: Frame): Move[] {
  const sym = t.symbol
  const open = t.openedAt * 1000
  const close = t.closedAt * 1000
  // To the cent, the way the result is shown: one that rounds to $0.00 cost nothing.
  const lost = Math.round(t.pnl * 100) < 0
  const moves: Move[] = []
  // Whose trade it is decides the voice: your stop, or its stop.
  const its = t.who === 'agent'
  const yours = its ? 'its' : 'your'

  // Setup: what the chart offered.
  if (t.atLevel) moves.push({ key: 'setup', name: 'Setup', line: t.side === 'long' ? `Back at a level ${sym} had held.` : `Under a level that had turned ${sym} down.`, verdict: 'right', ms: open })
  else if (t.withTrend === false) moves.push({ key: 'setup', name: 'Setup', line: 'Against the 1-hour trend.', verdict: lost ? 'cost' : 'note', cost: lost ? -t.pnl : undefined, ms: open })
  else if (t.withTrend === true) moves.push({ key: 'setup', name: 'Setup', line: 'With the 1-hour trend.', verdict: 'right', ms: open })
  else moves.push({ key: 'setup', name: 'Setup', line: 'No level and no trend to lean on.', verdict: 'note', ms: open })

  // Entry: when you got in.
  moves.push(
    t.chased
      ? { key: 'entry', name: 'Entry', line: `In at ${px(t.entry)}, after a ${pc(Math.abs(t.move1h ?? 0))} ${t.side === 'long' ? 'run' : 'drop'} in the hour before.`, verdict: lost ? 'cost' : 'note', cost: lost && t.withTrend !== false ? -t.pnl : undefined, ms: open }
      : { key: 'entry', name: 'Entry', line: `In at ${px(t.entry)}, ${money(t.margin)} at ${t.leverage}×, without chasing.`, verdict: 'right', ms: open },
  )

  // Stop: the loss chosen before the trade.
  const worst = worstAtStop(t)
  moves.push(
    t.stop != null && worst != null
      ? { key: 'stop', name: 'Stop', line: `Stop ${px(t.stop)}, ${pc(Math.abs(t.entry - t.stop) / t.entry)} away. Worst case ${usd(worst)}.`, verdict: 'right', ms: open }
      : { key: 'stop', name: 'Stop', line: 'No stop on the order.', verdict: 'cost', ms: open },
  )

  // The wait: how far it ran your way, and whether that was kept.
  const best = t.side === 'long' ? t.hi : t.lo
  const ranUsd = Math.max(0, (t.size * dir(t) * (best - t.entry)) / t.entry - t.fees)
  const iBest = (() => {
    const a = indexAt(candles, open, tf)
    const b = indexAt(candles, close, tf)
    let k = a
    for (let i = a; i <= b; i++) if (dir(t) * ((t.side === 'long' ? candles[i].h : candles[i].l) - (t.side === 'long' ? candles[k].h : candles[k].l)) > 0) k = i
    return k
  })()
  const bestMs = candles[iBest]?.ts ?? open
  if (t.reason === 'target') moves.push({ key: 'wait', name: 'The wait', line: `It reached ${yours} take profit at ${px(t.target ?? t.exit ?? best)}.`, verdict: 'right', ms: close })
  else if (ranUsd >= Math.max(0.05, 0.25 * (worst ?? Math.abs(t.pnl))) && t.target == null && t.pnl < ranUsd - 0.05)
    moves.push({ key: 'wait', name: 'The wait', line: `Up ${usd(ranUsd)} at ${px(best)}. No take profit on the order.`, verdict: 'cost', cost: Math.round((ranUsd - t.pnl) * 100) / 100, ms: bestMs })
  else if (t.target != null) moves.push({ key: 'wait', name: 'The wait', line: `Up ${usd(ranUsd)} at best. ${its ? 'Its' : 'Your'} take profit at ${px(t.target)} wasn’t reached.`, verdict: 'note', ms: bestMs })
  else moves.push({ key: 'wait', name: 'The wait', line: ranUsd < 0.01 ? (its ? 'It never went the trade’s way.' : 'It never went your way.') : `It never ran far ${its ? 'the trade’s' : 'your'} way: ${usd(ranUsd)} at best.`, verdict: 'note', ms: bestMs })

  // Exit: how it ended.
  const after = heldFor(Math.max(0, t.closedAt - t.openedAt))
  const ex = px(t.exit ?? t.entry)
  if (t.reason === 'stop') moves.push({ key: 'exit', name: 'Exit', line: `The stop filled at ${ex}, ${after} in. The loss ${its ? 'it' : 'you'} chose.`, verdict: 'right', ms: close })
  else if (t.reason === 'target') moves.push({ key: 'exit', name: 'Exit', line: `Take profit filled at ${ex}, ${after} in.`, verdict: 'right', ms: close })
  else if (t.reason === 'liquidated') moves.push({ key: 'exit', name: 'Exit', line: `Liquidated at ${ex}, ${after} in.`, verdict: 'cost', ms: close })
  else if (t.reason === 'rule') moves.push({ key: 'exit', name: 'Exit', line: `Its rule closed it at ${ex}, ${after} in.`, verdict: 'right', ms: close })
  else moves.push({ key: 'exit', name: 'Exit', line: t.pnl >= 0 ? (t.call ? `It closed at ${ex}, ${after} in, up.` : `${its ? 'It' : 'You'} closed at ${ex} for ${usd(t.pnl, { sign: true })}, ${after} in.`) : `${its ? 'It' : 'You'} closed at ${ex}, ${after} in, before the stop.`, verdict: t.pnl >= 0 ? 'right' : 'note', ms: close })
  return moves
}

/** "Four moves right. One cost you $0.72." Counted, never written by hand. */
export function summaryOf(moves: Move[]): string {
  const right = moves.filter(m => m.verdict === 'right').length
  const costs = moves.filter(m => m.verdict === 'cost')
  const head = right === moves.length ? `All ${WORDS[right]?.toLowerCase() ?? right} moves right.` : `${WORDS[right] ?? right} ${right === 1 ? 'move' : 'moves'} right.`
  if (!costs.length) return head
  const counted = costs.filter(c => c.cost != null && c.cost > 0)
  const sum = counted.reduce((s, c) => s + (c.cost ?? 0), 0)
  const n = WORDS[costs.length] ?? String(costs.length)
  return `${head} ${n} cost you${counted.length ? ` ${usd(sum)}` : ''}.`
}

/** The third act: the same trade held without its stop, priced at the last candle drawn. */
export function heldWithoutStop(t: ReplayTrade, candles: Candle[], tf: Frame): { pnl: number; ms: number; worse: boolean } | null {
  if (t.reason !== 'stop' || t.exit == null) return null
  const k = indexAt(candles, t.closedAt * 1000, tf)
  if (k >= candles.length - 3) return null
  const last = candles[candles.length - 1]
  const pnl = (t.size * dir(t) * (last.c - t.entry)) / t.entry - t.size * TAKER_FEE * 2
  return { pnl: Math.round(pnl * 100) / 100, ms: last.ts + FRAME_MS[tf], worse: pnl < t.pnl }
}

export type Lesson = { you: string; agent: string; agentSub: string | null; price: string; rule: boolean }

type StrategyLine = { key: string; text: string }

/** The two lines of the lesson and its price. The agent's line is its note on the trade, and its rule when it has one. */
export function lessonOf(t: ReplayTrade, moves: Move[], held: ReturnType<typeof heldWithoutStop>, strategy: StrategyLine[] | null, progress: string | null, from = 'from your trades'): Lesson {
  // To the cent, the way the result is shown: one that rounds to $0.00 is even.
  const cents = Math.round(t.pnl * 100)
  const lost = cents < 0
  const wait = moves.find(m => m.key === 'wait' && m.verdict === 'cost')
  // Its trades and calls in its voice: "Its stop", never "Your stop".
  const its = t.who === 'agent'
  const you =
    t.reason === 'liquidated'
      ? `At ${t.leverage}×, liquidation came before anything else.`
      : t.stop == null && lost
        ? `A stop would have ended this at a loss ${its ? 'it' : 'you'} chose.`
        : t.chased && lost
          ? t.reason === 'stop'
            ? 'Chasing a run. The stop held it.'
            : t.side === 'long'
              ? 'Buying after a fast run cost this one.'
              : 'Selling after a fast drop cost this one.'
          : wait
            ? `A take profit keeps a run ${its ? 'it' : 'you'} already had.`
            : t.withTrend === false && lost
              ? 'Against the 1-hour trend, this one lost.'
              : t.reason === 'stop'
                ? held?.worse
                  ? `${its ? 'Its' : 'Your'} stop held the loss to ${usd(-t.pnl)}.`
                  : its
                    ? 'Its stop ended it at a loss it chose.'
                    : 'Your stop ended it at a loss you chose.'
                : t.reason === 'target'
                  ? t.atLevel
                    ? t.call || t.example
                      ? 'Waiting for the level worked.'
                      : 'Waiting for the level paid.'
                    : `${its ? 'Its' : 'Your'} take profit filled, as planned.`
                  : cents === 0
                    ? t.call
                      ? 'Closed early, at even.'
                      : `${its ? 'It' : 'You'} closed it by hand, at $0.00.`
                    : t.pnl >= 0
                      ? t.call
                        ? 'Closed early, before the stop or the target.'
                        : `${its ? 'It' : 'You'} took ${usd(t.pnl, { sign: true })} before a stop or a target.`
                      : 'A clean one: a stop in the order, nothing to fix.'
  // Its rule for the move that taught most, when its strategy has one.
  const want = t.chased ? ['chase', 'run', 'entry', 'entries', 'level'] : wait ? ['target', 'exits', 'take'] : t.withTrend === false ? ['trend', 'direction'] : t.atLevel ? ['level', 'entries'] : ['stop', 'exits']
  const rule = strategy?.find(l => want.some(w => l.key.toLowerCase().includes(w))) ?? null
  const noted = t.note ? (lost ? (t.note.bad[0] ?? t.note.good[0]) : (t.note.good[0] ?? t.note.bad[0])) : null
  // With no rule and no note: the rule this trade teaches, the way your agent writes them.
  const taught = t.chased
    ? `Skip a market that just ${t.side === 'long' ? 'ran' : 'dropped'} ${pc(Math.max(0.02, Math.abs(t.move1h ?? 0.02)))} in an hour.`
    : wait
      ? 'Put a take profit on the order.'
      : t.atLevel
        ? 'Wait for a level that has held twice.'
        : t.withTrend === false && lost
          ? 'Trade with the 1-hour trend.'
          : t.stop == null
            ? 'Set a stop with every trade.'
            : 'Set the stop with the trade, and leave it.'
  const agent = rule ? cap(rule.text) : noted ? noted : taught
  const agentSub = rule ? `${t.example ? 'Already a rule' : 'A rule'} in its strategy, ${from}.` : t.example ? 'From your own trades, it writes rules like this into your strategy.' : progress
  const worst = worstAtStop(t)
  // A call or an example had no money on it: its price is its discipline, never what it "would have made".
  const price = t.example && !t.call
    ? lost
      ? worst != null
        ? `With real USDC this lesson would have cost ${usd(-t.pnl)}, inside the ${usd(worst)} its stop allowed.`
        : `With real USDC this lesson would have cost ${usd(-t.pnl)}, with no stop to cap it.`
      : worst != null
        ? `No money on this one. Its stop risked up to ${usd(worst)}.`
        : 'No money on this one.'
    : t.call
    ? lost
      ? worst != null
        ? `Practice money on this one. Its stop kept it to ${usd(-t.pnl)}, inside the ${usd(worst)} it risked.`
        : 'Practice money on this one.'
      : worst != null
        ? `Practice money on this one. It risked up to ${usd(worst)}.`
        : 'Practice money on this one.'
    : lost
      ? worst != null
        ? `This ${its ? 'trade' : 'lesson'} cost ${usd(-t.pnl)}. ${its ? 'It had' : 'You’d'} chosen up to ${usd(worst)}.`
        : `This ${its ? 'trade' : 'lesson'} cost ${usd(-t.pnl)}, with no stop to cap it.`
      : worst != null
        ? `This one paid ${usd(t.pnl)}. ${its ? 'It had' : 'You’d'} risked up to ${usd(worst)}.`
        : `This one paid ${usd(t.pnl)}.`
  return { you, agent, agentSub, price, rule: rule != null }
}

// ---- lessons on real past charts -------------------------------------------------------------------

const EX_MARGIN = 20
const EX_LEV = 3

function exTrade(key: string, title: string, symbol: string, marketId: string, cs: Candle[], i: number, j: number, exit: number, reason: ReplayTrade['reason'], extra: Partial<ReplayTrade>, level: number | null): ReplayTrade {
  const size = EX_MARGIN * EX_LEV
  const entry = cs[i].c
  const span = cs.slice(i + 1, j + 1)
  const fees = size * TAKER_FEE * 2
  const pnl = Math.round(((size * (exit - entry)) / entry - fees) * 100) / 100
  const bar = TF_MS['1h']
  return {
    key,
    who: 'you',
    symbol,
    marketId,
    side: 'long',
    leverage: EX_LEV,
    margin: EX_MARGIN,
    size,
    entry,
    exit,
    stop: null,
    target: null,
    openedAt: Math.floor((cs[i].ts + bar) / 1000),
    closedAt: Math.floor((cs[j].ts + bar / 2) / 1000),
    pnl,
    reason,
    hi: Math.max(entry, ...span.map(c => c.h)),
    lo: Math.min(entry, ...span.map(c => c.l)),
    fees,
    atLevel: null,
    chased: null,
    withTrend: null,
    move1h: null,
    note: null,
    ...extra,
    example: { title, candles: cs.slice(Math.max(0, i - 30), Math.min(cs.length, j + 14)), tf: '1h', level },
  }
}

/**
 * Three lessons from a market's real hourly candles, the most recent of each kind: a 2% stop that filled
 * before price kept falling; a long bought after a fast run that stopped out; a long at a level that held,
 * to its take profit. Each is a long with $20 at 3×. When a kind isn't in the candles, it's left out.
 */
export function realChartLessons(symbol: string, marketId: string, cs: Candle[], perKind = 1): ReplayTrade[] {
  const out: ReplayTrade[] = []
  if (cs.length < 80) return out
  const last = cs.length - 1
  // Each kind takes its newest examples first, at least 30 candles apart, so no two show the same move.
  const taken: Record<string, number[]> = {}
  const free = (kind: string, i: number) => (taken[kind] ?? []).every(t => Math.abs(t - i) >= 30)
  const take = (kind: string, i: number) => (taken[kind] = [...(taken[kind] ?? []), i]).length
  const keyOf = (kind: string, n: number) => (n === 1 ? kind : `${kind}-${n}`)
  const count = (kind: string) => (taken[kind] ?? []).length
  // 1. The stop.
  for (let i = last - 16; i > 40 && count('ex-stop') < perKind; i--) {
    if (!free('ex-stop', i)) continue
    const entry = cs[i].c
    const stop = entry * 0.98
    let j = -1
    for (let k = i + 1; k <= Math.min(last, i + 10); k++) if (cs[k].l <= stop) {
      j = k
      break
    }
    if (j < 0 || j + 6 > last) continue
    const after = Math.min(...cs.slice(j + 1, Math.min(last, j + 12) + 1).map(c => c.c))
    if (after > stop * 0.985) continue
    if (cs[Math.min(last, j + 13)].c > stop * 0.985) continue
    const target = entry * 1.04
    if (cs.slice(i + 1, j + 1).some(c => c.h >= target)) continue
    out.push(exTrade(keyOf('ex-stop', take('ex-stop', i)), 'The stop', symbol, marketId, cs, i, j, stop, 'stop', { stop, target }, null))
  }
  // 2. Chasing a run.
  for (let i = last - 14; i > 40 && count('ex-chase') < perKind; i--) {
    if (!free('ex-chase', i)) continue
    const move = cs[i].c / cs[i - 1].c - 1
    if (move < 0.022) continue
    const entry = cs[i].c
    const stop = entry * 0.98
    let j = -1
    for (let k = i + 1; k <= Math.min(last, i + 10); k++) if (cs[k].l <= stop) {
      j = k
      break
    }
    if (j < 0 || cs[Math.min(last, j + 13)].c >= stop) continue
    const target = entry * 1.04
    if (cs.slice(i + 1, j + 1).some(c => c.h >= target)) continue
    out.push(exTrade(keyOf('ex-chase', take('ex-chase', i)), 'Chasing a run', symbol, marketId, cs, i, j, stop, 'stop', { stop, target, chased: true, move1h: move }, null))
  }
  // 3. Waiting for the level.
  for (let i = last - 26; i > 60 && count('ex-level') < perKind; i--) {
    if (!free('ex-level', i)) continue
    const win = cs.slice(Math.max(0, i - 120), i + 1)
    const lv = levels(win).filter(l => l.touches >= 2 && l.price < cs[i].c)
    const sup = lv.sort((a, b) => b.price - a.price)[0]
    if (!sup || cs[i].l > sup.price * 1.006 || cs[i].c < sup.price) continue
    const entry = cs[i].c
    const stop = sup.price * 0.994
    const target = entry + 2 * (entry - stop)
    if ((entry - stop) / entry > 0.03 || (entry - stop) / entry < 0.004) continue
    let j = -1
    let hitStop = false
    for (let k = i + 1; k <= Math.min(last, i + 24); k++) {
      if (cs[k].l <= stop) {
        hitStop = true
        break
      }
      if (cs[k].h >= target) {
        j = k
        break
      }
    }
    if (hitStop || j < 0) continue
    out.push(exTrade(keyOf('ex-level', take('ex-level', i)), 'Waiting for the level', symbol, marketId, cs, i, j, target, 'target', { stop, target, atLevel: true, withTrend: null }, sup.price))
  }
  return out
}

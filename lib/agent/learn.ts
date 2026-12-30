import { andList } from '@/lib/client/format'
import type { Position } from '@/lib/practice/book'
import { maintenanceRate, type Side } from '@/lib/practice/math'
import { chanceOf, sure } from './chance'
import type { TradeContext } from './read'
import { MIN_TRADES } from './least'
import type { Own } from './own'
import type { Way } from './ways'
import { BECAUSE, type Because } from '@/lib/practice/draft'

/** "Bigger" straight after a loss: this much of the last trade's size or more. */
const BIGGER_THAN = 1.25

/**
 * How the agent learns how you trade. Every closed trade comes with the market read at the moment you took it. From them
 * it takes how you trade: which ways, how near a level, how big, how far your stop. That is what comes back in somebody's
 * next trades. Whether it makes money hardly shows in a few dozen, so what paid you and what cost you is told as what it
 * is, a count of the past, and a loss becomes a rule only when it's more than luck (./chance.ts) or a danger by itself.
 * Whether the strategy is any good, its practice has to prove (./readiness.ts). Plain arithmetic on your own trades, so
 * every line can be traced back to them; the test behind it is public (research/habits).
 */

export { MIN_TRADES }

export type Finding = {
  key: string
  kind: 'best' | 'mistake'
  title: string
  detail: string
  /** The trades it comes from. */
  trades: number[]
  /** What it made (positive) or cost (negative), in USD. */
  impact: number
  /** Where it came from: "from your SOL trades, 11–13 Dec". */
  from?: string
  /** How often luck alone would do it, 0 to 1 (./chance.ts). Not there where luck can't be asked: a danger, or what became of a trade. */
  luck?: number
}

export type Strategy = {
  markets: { id: string; symbol: string; maxLeverage: number }[]
  /** Its pairs are the only ones it trades: you named them (./taught.ts). Otherwise they're where it looks first. */
  only?: boolean
  sides: Side[]
  withTrendOnly: boolean
  /** How it goes in (./ways.ts). `level`: near support or resistance. `trend`: with the trend after a pause. Worked out by arithmetic it is one of these two. */
  entry: Way
  /** An RSI strategy's own low, and a breakout's own hours, when they aren't the usual ones. */
  rsi?: number
  rangeH?: number
  /** Your own conditions (./own.ts): how it goes in, or what has to be true beside another way in, and the hours and days it goes in at all. */
  own?: Own
  /** Skips a market that moved more than this in the last hour (as a fraction). */
  maxMove1h: number
  leverage: number
  /** Margin per trade, as a share of the balance. */
  marginPct: number
  stopPct: number
  targetPct: number
  cooldownMin: number
  /** With a way out of your own (./own.ts, onlyStops): you asked for its wait after any loss, one its rule closed too. */
  anyLoss?: boolean
  maxPerDay: number
  /** The strategy in plain sentences. */
  rules: string[]
  /** The same strategy as a few short rules, each with the trades and money behind it. */
  lines?: Rule[]
  /** One sentence on how you trade, when Claude wrote the strategy from your record. */
  headline?: string
  /** Who wrote it: Claude from your record, the rules worked out by arithmetic, or you, in words (./taught.ts). */
  by?: 'claude' | 'rules' | 'you'
  /** Which version of the writing rules Claude wrote it with: an older one is written again, once (./mind.ts). */
  v?: number
  /** When you gave it in words (Unix seconds): your older rules about how it goes in no longer count (./coach.ts). */
  at?: number
}

/** One short rule of the strategy, with what your own trades say about it. */
/** `trades`: the ids of the trades it came from, when Claude pointed at them. */
export type Rule = { key: string; text: string; why?: string; impact?: number; from?: string; trades?: number[] }

/** How findings are worked out. What was kept by an older way is worked out again in the background (./trader.ts `relearnOlder`): 2 adds a sum up from what its trades show, 3 asks whether it could be luck. */
export const LEARN_V = 3

export type Learned = {
  /** The way it was worked out, `LEARN_V`. */
  v?: number
  trades: number
  wins: number
  pnl: number
  best: Finding[]
  mistakes: Finding[]
  strategy: Strategy | null
  /** Trades still needed before it has a strategy. */
  needed: number
  /** Where its skill came from, when an agent was passed on to you (lib/agent/inherit.ts). */
  inherited?: import('./inherit').Inherited
  /** When you gave it a strategy in your own words, and whether it trades by it now (lib/agent/taught.ts). */
  taught?: import('./taught').TaughtInfo
}

/** The read at entry, plus what was logged with the decision: your reason, what you changed, the advice you kept. */
type Ctx = TradeContext & {
  because?: Because | null
  /** Your own marks on the chart that the trade used (lib/agent/marks.ts). */
  marks?: import('./marks').NearMarks | null
  draft?: { edits?: { word: string; from: unknown; to: unknown }[]; nudges?: { word: string; action: string }[] } | null
  widened?: boolean
  /** A stop moved closer to the price mid-trade. */
  tightened?: boolean
  /** A stop moved to the entry or past it mid-trade. */
  breakeven?: boolean
  /** Its best and worst price while it was open were read from the candles, so `hi` and `lo` are more than its entry and exit. */
  ran?: boolean
}
type T = Position & { ctx: Ctx | null }

const ctxOf = (p: Position): Ctx | null => {
  try {
    return p.context ? (JSON.parse(p.context) as Ctx) : null
  } catch {
    return null
  }
}

/** How a reason reads in a title, and in a sentence. */
const REASON: Record<Because, [string, string]> = {
  trend: ['trend', 'with the trend'],
  level: ['level', 'at a level'],
  dip: ['dip', 'on a dip'],
  pump: ['pump', 'on a pump'],
  'after-loss': ['after a loss', 'straight after a loss'],
  hunch: ['hunch', 'on a hunch'],
}
const byReason = (all: T[]) =>
  BECAUSE.map(reason => ({ reason, ts: all.filter(t => t.ctx?.because === reason) })).filter(r => r.ts.length >= 2)

const money = (n: number) => `${n < 0 ? '−' : '+'}$${Math.abs(n).toFixed(2)}`
const dollars = (n: number) => `$${Math.abs(n).toFixed(2)}`
const pct = (f: number, dp = 1) => `${(f * 100).toFixed(dp).replace(/\.0$/, '')}%`
const cents = (n: number) => Math.round(n * 100) / 100
/** What some of them came to, added up from what each one shows: over −$0.35 and −$0.41 it says $0.76, whatever stands behind the cents. */
const sum = (ts: T[]) => cents(ts.reduce((s, t) => s + cents(t.pnl ?? 0), 0))
const won = (t: T) => (t.pnl ?? 0) > 0
const winsOf = (ts: T[]) => ts.filter(won).length
const ids = (ts: T[]) => ts.map(t => t.id)
/** The furthest a trade went your way while it was open, as a fraction of the entry. */
const bestOf = (p: Pick<Position, 'side' | 'entry' | 'hi' | 'lo'>) => (p.side === 'long' ? (p.hi - p.entry) / p.entry : (p.entry - p.lo) / p.entry)
/** It was up by at least what it risked (1% when it had no stop), and it ended at a loss. A stop moved to the entry already kept it. */
const gaveBack = (t: T) => !won(t) && Boolean(t.ctx?.ran) && !t.ctx?.breakeven && bestOf(t) >= Math.max(0.005, t.ctx?.stopPct ?? 0.01)
const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** Leverage bands: the one you made the most in. */
const BANDS: [string, (l: number) => boolean][] = [
  ['1–3×', l => l <= 3],
  ['4–7×', l => l > 3 && l <= 7],
  ['8–15×', l => l > 7 && l <= 15],
  ['16× and up', l => l > 15],
]
const holdOf = (t: T) => (t.closed_at ?? t.opened_at) - t.opened_at

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "13 Dec", "11–13 Dec", "28 Nov – 3 Dec": the days a set of trades opened on (UTC). */
function daysOf(secs: number[]): string {
  const a = new Date(Math.min(...secs) * 1000)
  const b = new Date(Math.max(...secs) * 1000)
  const day = (x: Date) => `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]}`
  if (day(a) === day(b)) return day(a)
  if (a.getUTCMonth() === b.getUTCMonth() && a.getUTCFullYear() === b.getUTCFullYear()) return `${a.getUTCDate()}–${day(b)}`
  return `${day(a)} – ${day(b)}`
}

/**
 * Where a lesson came from, in a few words (its evidence gives the count): "from your SOL trade, 13 Dec", "from your SOL
 * trades, 11–13 Dec", "from your trades on SOL and ETH, 11–13 Dec", or with `where`: "from your SOL trades at your marks, 12 Dec".
 */
export function sourceOf(ts: { symbol: string; opened_at: number }[], where = ''): string | undefined {
  if (!ts.length) return undefined
  const n = new Map<string, number>()
  for (const t of ts) n.set(t.symbol, (n.get(t.symbol) ?? 0) + 1)
  const syms = [...n].sort((a, b) => b[1] - a[1]).map(([sym]) => sym)
  const at = where ? ` ${where}` : ''
  const when = daysOf(ts.map(t => t.opened_at))
  if (ts.length === 1) return `from your ${syms[0]} trade${at}, ${when}`
  if (syms.length === 1) return `from your ${syms[0]} trades${at}, ${when}`
  const named = syms.length === 2 ? `${syms[0]} and ${syms[1]}` : `${syms[0]}, ${syms[1]} and ${plural(syms.length - 2, 'more pair')}`
  return `from your trades${at} on ${named}, ${when}`
}

/** A source in someone else's words, for a strategy passed on: "from Sam’s SOL trades, 11–13 Dec". */
export const theirSource = (from: string | undefined, name: string) => from?.replace(/\byour\b/g, `${name}’s`)

/**
 * What you did mid-trade, each with its dollars: a stop moved to your entry or past it, a stop moved closer, trades
 * closed by hand before their stop or target against the ones left to them, and take profits that filled. (A stop
 * moved further away is its own mistake.) Each is a finding, a good move or a costly one by its dollars.
 */
function actionsOf(all: T[]): Finding[] {
  const out: Finding[] = []
  const be = all.filter(t => t.ctx?.breakeven)
  if (be.length >= 2 && sum(be) > 0) {
    out.push({
      key: 'breakeven',
      kind: 'best',
      title: 'Moving your stop to break-even',
      detail: `${plural(be.length, 'time')} you moved a stop to your entry or past it mid-trade. Those trades made ${money(sum(be))}, and ${winsOf(be)} of them won.`,
      trades: ids(be),
      impact: sum(be),
    })
  }

  const closer = all.filter(t => t.ctx?.tightened && !t.ctx?.breakeven)
  if (closer.length >= 2 && Math.abs(sum(closer)) >= 0.01) {
    const good = sum(closer) > 0
    const hit = closer.filter(t => t.reason === 'stop').length
    out.push({
      key: 'tightened',
      kind: good ? 'best' : 'mistake',
      title: good ? 'Moving your stop closer paid' : 'Moving your stop closer',
      detail: `${plural(closer.length, 'time')} you moved a stop closer to the price mid-trade. Those trades ${good ? 'made' : 'lost'} ${dollars(sum(closer))}${hit ? `, and ${hit} closed at that stop` : ''}.`,
      trades: ids(closer),
      impact: sum(closer),
    })
  }

  const byHand = all.filter(t => t.reason === 'manual' && (t.stop != null || t.target != null))
  const ran = all.filter(t => t.reason === 'stop' || t.reason === 'target')
  if (byHand.length >= 2 && ran.length >= 2) {
    const avg = (ts: T[]) => sum(ts) / ts.length
    const better = avg(byHand) >= avg(ran)
    if (better ? sum(byHand) > 0 : sum(byHand) < 0) {
      out.push({
        key: 'by-hand',
        kind: better ? 'best' : 'mistake',
        title: better ? 'You closed well by hand' : 'Closing early by hand',
        detail: `${plural(byHand.length, 'trade')} you closed by hand before the stop or the target: you won ${winsOf(byHand)} and ${sum(byHand) >= 0 ? 'made' : 'lost'} ${dollars(sum(byHand))}. Left to the stop or the target, ${plural(ran.length, 'trade')} ${sum(ran) >= 0 ? 'made' : 'lost'} ${dollars(sum(ran))}.`,
        trades: ids(byHand),
        impact: sum(byHand),
      })
    }
  }

  const filled = all.filter(t => t.reason === 'target')
  if (filled.length >= 2 && sum(filled) > 0) {
    out.push({
      key: 'targets',
      kind: 'best',
      title: 'Your take profits filled',
      detail: `${plural(filled.length, 'trade')} reached the take profit you set: ${money(sum(filled))}.`,
      trades: ids(filled),
      impact: sum(filled),
    })
  }
  return out
}

/**
 * Trades whose entry was at one of your own marks on the chart (a level, a zone, a line where it ran then), against
 * the trades you took on a market where you had marks but entered away from them. Two of yours at your marks make a
 * finding either way: what you draw is the analysis your agent learns to trade like.
 */
function ownLevels(all: T[]): Finding | null {
  const mine = all.filter(t => t.ctx?.marks?.entry != null)
  if (mine.length < 2) return null
  const away = all.filter(t => t.ctx?.marks && t.ctx.marks.entry == null)
  const good = sum(mine) > 0
  const tail = away.length >= 2 ? ` Away from them you won ${winsOf(away)} of ${away.length}: ${money(sum(away))}.` : ''
  return {
    key: 'own-levels',
    kind: good ? 'best' : 'mistake',
    title: good ? 'Your own marks paid' : 'Your own marks haven’t held yet',
    detail: `Going in at your own marks you won ${winsOf(mine)} of ${mine.length}: ${money(sum(mine))}.${tail}`,
    trades: ids(mine),
    impact: sum(mine),
  }
}

function mistakes(all: T[]): Finding[] {
  const out: Finding[] = []
  const losers = all.filter(t => !won(t))
  const lossTotal = Math.abs(sum(losers))

  const own = ownLevels(all)
  if (own && own.impact < 0) out.push(own)

  // One way costs you while the other pays: two of the winning side are enough to say so, the losing one needs three.
  for (const side of ['long', 'short'] as const) {
    const these = all.filter(t => t.side === side)
    const those = all.filter(t => t.side !== side)
    if (these.length < 3 || sum(these) >= 0 || those.length < 2 || sum(those) <= 0) continue
    out.push({
      key: 'side',
      kind: 'mistake',
      title: `Your ${side}s lost`,
      detail: `Your ${these.length} ${side}s lost ${dollars(sum(these))}. Your ${those.length} ${side === 'long' ? 'shorts' : 'longs'} made ${dollars(sum(those))}.`,
      trades: ids(these),
      impact: sum(these),
    })
  }

  const liquidated = all.filter(t => t.reason === 'liquidated')
  if (liquidated.length) {
    const lev = median(liquidated.map(t => t.leverage))!
    const room = median(liquidated.map(t => Math.abs(t.entry - t.liq) / t.entry))!
    out.push({
      key: 'liquidated',
      kind: 'mistake',
      title: `Liquidated ${liquidated.length === 1 ? 'once' : `${liquidated.length} times`}`,
      detail: `At ${lev}×, a move of ${pct(room)} against you wipes the margin. Liquidations cost you ${dollars(sum(liquidated))}.`,
      trades: ids(liquidated),
      impact: sum(liquidated),
    })
  }

  // Only when trading at 10× or more lost money overall: its losers alone can't say it costs you (+$7,260 at 25×
  // from an account whose 10× losers lost $470, 17 Dec).
  const high = losers.filter(t => t.leverage >= 10)
  if (high.length >= 2 && Math.abs(sum(high)) >= 0.4 * lossTotal && sum(all.filter(t => t.leverage >= 10)) < 0) {
    const low = all.filter(t => t.leverage < 10)
    out.push({
      key: 'leverage',
      kind: 'mistake',
      title: 'High leverage cost you',
      detail: `${plural(high.length, 'trade')} at 10× or more lost ${dollars(sum(high))}.${low.length ? ` Under 10× you ${sum(low) >= 0 ? 'made' : 'lost'} ${dollars(sum(low))}.` : ''}`,
      trades: ids(high),
      impact: sum(high),
    })
  }

  const noStop = losers.filter(t => t.stop == null && t.reason !== 'stop')
  if (noStop.length >= 2) {
    const withStop = losers.filter(t => t.stop != null || t.reason === 'stop')
    const avg = (ts: T[]) => median(ts.map(t => Math.abs(t.pnl ?? 0) / t.margin))!
    out.push({
      key: 'no-stop',
      kind: 'mistake',
      title: 'Trading without a stop loss',
      detail: `${plural(noStop.length, 'losing trade')} had no stop and lost ${dollars(sum(noStop))}, about ${pct(avg(noStop), 0)} of the margin each.${withStop.length ? ` With a stop, your losses were about ${pct(avg(withStop), 0)}.` : ''}`,
      trades: ids(noStop),
      impact: sum(noStop),
    })
  }

  const chased = all.filter(t => t.ctx?.chased)
  if (chased.length >= 2 && (sum(chased) < 0 || winsOf(chased) / chased.length < winsOf(all) / all.length)) {
    const longs = chased.filter(t => t.side === 'long').length >= chased.length / 2
    const move = median(chased.map(t => Math.abs(t.ctx?.move1h ?? 0)))!
    out.push({
      key: 'chasing',
      kind: 'mistake',
      title: longs ? 'Buying after big pumps' : 'Shorting after big dumps',
      detail: `${plural(chased.length, 'time')} you got in after a move of ${pct(move)} in the hour before. You won ${winsOf(chased)} of them and ${sum(chased) >= 0 ? 'made' : 'lost'} ${dollars(sum(chased))}.`,
      trades: ids(chased),
      impact: sum(chased),
    })
  }

  const revenge = all.filter(t => t.ctx?.lastResult === 'loss' && t.ctx.sinceLastMin != null && t.ctx.sinceLastMin <= 15)
  if (revenge.length >= 2 && sum(revenge) < 0) {
    const bigger = revenge.filter(t => (t.ctx?.sizeVsLast ?? 0) >= 1.5).length
    out.push({
      key: 'revenge',
      kind: 'mistake',
      title: 'Jumping back in after a loss',
      detail: `${plural(revenge.length, 'trade')} opened within 15 minutes of a loss lost ${dollars(sum(revenge))}${bigger ? `, ${bigger} of them bigger than the trade before` : ''}.`,
      trades: ids(revenge),
      impact: sum(revenge),
    })
  }

  const winners = all.filter(won)
  if (winners.length >= 2 && losers.length >= 2) {
    const avgWin = sum(winners) / winners.length
    const avgLoss = Math.abs(sum(losers)) / losers.length
    if (avgLoss > 1.5 * avgWin) {
      const holdWin = median(winners.map(holdOf))!
      const holdLoss = median(losers.map(holdOf))!
      const longer = holdWin > 0 && holdLoss > 1.3 * holdWin ? ` You hold losers ${(holdLoss / holdWin).toFixed(1)}× longer than winners.` : ''
      out.push({
        key: 'small-wins',
        kind: 'mistake',
        title: 'Small wins, big losses',
        detail: `Your average win is ${dollars(avgWin)} and your average loss ${dollars(avgLoss)}.${longer}`,
        trades: ids(losers),
        impact: -(avgLoss - avgWin) * losers.length,
      })
    }
  }

  const against = all.filter(t => t.ctx?.withTrend === false)
  const along = all.filter(t => t.ctx?.withTrend === true)
  if (against.length >= 2 && (sum(against) < 0 || (along.length >= 2 && winsOf(against) / against.length < winsOf(along) / along.length))) {
    out.push({
      key: 'against-trend',
      kind: 'mistake',
      title: 'Trading against the trend',
      detail: `Against the 1-hour trend you won ${winsOf(against)} of ${against.length} and ${sum(against) >= 0 ? 'made' : 'lost'} ${dollars(sum(against))}.${along.length ? ` With it, you won ${winsOf(along)} of ${along.length}.` : ''}`,
      trades: ids(against),
      impact: sum(against),
    })
  }

  const sorted = [...all].sort((a, b) => a.opened_at - b.opened_at)
  let burst: T[] = []
  for (let i = 0; i < sorted.length; i++) {
    const win = sorted.filter(t => t.opened_at >= sorted[i].opened_at && t.opened_at < sorted[i].opened_at + 3600)
    if (win.length > burst.length) burst = win
  }
  if (burst.length >= 6 && sum(burst) < 0) {
    out.push({
      key: 'overtrading',
      kind: 'mistake',
      title: 'Too many trades at once',
      detail: `${burst.length} trades inside one hour lost ${dollars(sum(burst))} together.`,
      trades: ids(burst),
      impact: sum(burst),
    })
  }

  // From the decision log: advice you kept, stops you moved away, and the reason that costs you most.
  const kept = all.filter(t => t.ctx?.draft?.nudges?.some(x => x.action === 'keep'))
  if (kept.length >= 2 && sum(kept) < 0) {
    out.push({
      key: 'kept-advice',
      kind: 'mistake',
      title: 'Opening trades your agent flagged',
      detail: `${plural(kept.length, 'time')} you kept the trade after your agent underlined a word. Those trades lost ${dollars(sum(kept))}.`,
      trades: ids(kept),
      impact: sum(kept),
    })
  }

  const widened = all.filter(t => t.ctx?.widened)
  if (widened.length >= 1 && sum(widened) < 0) {
    out.push({
      key: 'widened',
      kind: 'mistake',
      title: 'Moving your stop further away',
      detail: `${plural(widened.length, 'time')} you moved a stop further from the price mid-trade. Those trades lost ${dollars(sum(widened))}.`,
      trades: ids(widened),
      impact: sum(widened),
    })
  }

  const gave = all.filter(gaveBack)
  if (sum(gave) < 0) {
    const one = gave.length === 1
    out.push({
      key: 'gave-back',
      kind: 'mistake',
      title: one ? 'A trade that was up ended at a loss' : 'Trades that were up ended at a loss',
      detail: `${plural(gave.length, 'losing trade')} ${one ? 'was' : 'were'} up ${one ? '' : 'about '}${pct(median(gave.map(bestOf))!)} first, then lost ${dollars(sum(gave))}.`,
      trades: ids(gave),
      impact: sum(gave),
    })
  }

  out.push(...actionsOf(all).filter(f => f.kind === 'mistake'))

  const worst = byReason(all)
    .filter(r => sum(r.ts) < 0)
    .sort((a, b) => sum(a.ts) - sum(b.ts))[0]
  if (worst) {
    const [name, phrase] = REASON[worst.reason]
    out.push({
      key: `because-${worst.reason}`,
      kind: 'mistake',
      title: `Your “${name}” trades lost`,
      detail: `${plural(worst.ts.length, 'trade')} you took ${phrase} lost ${dollars(sum(worst.ts))}. You won ${winsOf(worst.ts)} of them.`,
      trades: ids(worst.ts),
      impact: sum(worst.ts),
    })
  }

  return out.sort((a, b) => a.impact - b.impact)
}

function bestMoves(all: T[]): Finding[] {
  const out: Finding[] = []

  const along = all.filter(t => t.ctx?.withTrend === true)
  if (along.length >= 2 && sum(along) > 0 && winsOf(along) / along.length >= 0.5) {
    out.push({
      key: 'with-trend',
      kind: 'best',
      title: 'You won with the trend',
      detail: `With the 1-hour trend you won ${winsOf(along)} of ${along.length} and made ${money(sum(along))}.`,
      trades: ids(along),
      impact: sum(along),
    })
  }

  const own = ownLevels(all)
  if (own && own.impact > 0) out.push(own)

  const atLevel = all.filter(t => t.ctx?.atLevel === true)
  if (atLevel.length >= 2 && sum(atLevel) > 0) {
    const longs = atLevel.filter(t => t.side === 'long').length >= atLevel.length / 2
    out.push({
      key: 'at-level',
      kind: 'best',
      title: longs ? 'Good entries at levels that held' : 'Good shorts at levels that turned price down',
      detail: `Entering close to a level price had already respected, you won ${winsOf(atLevel)} of ${atLevel.length}: ${money(sum(atLevel))}.`,
      trades: ids(atLevel),
      impact: sum(atLevel),
    })
  }

  const planned = all.filter(t => t.stop != null && t.target != null && Math.abs(t.target - t.entry) >= 1.5 * Math.abs(t.entry - t.stop))
  if (planned.length >= 2 && sum(planned) > 0) {
    out.push({
      key: 'planned',
      kind: 'best',
      title: 'Your stop and take profit plan paid',
      detail: `Trades with a stop and a take profit at least 1.5× further away made ${money(sum(planned))} over ${plural(planned.length, 'trade')}.`,
      trades: ids(planned),
      impact: sum(planned),
    })
  }

  const byMarket = new Map<string, T[]>()
  for (const t of all) byMarket.set(t.market_id, [...(byMarket.get(t.market_id) ?? []), t])
  const top = [...byMarket.values()].filter(ts => ts.length >= 2 && sum(ts) > 0).sort((a, b) => sum(b) - sum(a))[0]
  if (top) {
    out.push({
      key: 'market',
      kind: 'best',
      title: `${top[0].symbol} paid you most`,
      detail: `You won ${winsOf(top)} of ${top.length} on ${top[0].symbol}: ${money(sum(top))}.`,
      trades: ids(top),
      impact: sum(top),
    })
  }

  const band = BANDS
    .map(([name, f]) => ({ name, ts: all.filter(t => f(t.leverage)) }))
    .filter(b => b.ts.length >= 2 && sum(b.ts) > 0)
    .sort((a, b) => sum(b.ts) - sum(a.ts))[0]
  if (band) {
    out.push({
      key: 'leverage-band',
      kind: 'best',
      title: `${band.name} paid you most`,
      detail: `At ${band.name} you made ${money(sum(band.ts))} over ${plural(band.ts.length, 'trade')}.`,
      trades: ids(band.ts),
      impact: sum(band.ts),
    })
  }

  // From the decision log: the reason that pays you, and the leverage you backed off from.
  const paying = byReason(all)
    .filter(r => sum(r.ts) > 0)
    .sort((a, b) => sum(b.ts) - sum(a.ts))[0]
  if (paying) {
    const [name, phrase] = REASON[paying.reason]
    out.push({
      key: `because-${paying.reason}`,
      kind: 'best',
      title: `Your “${name}” trades paid`,
      detail: `${plural(paying.ts.length, 'trade')} you took ${phrase}: you won ${winsOf(paying.ts)} and made ${money(sum(paying.ts))}.`,
      trades: ids(paying.ts),
      impact: sum(paying.ts),
    })
  }

  const backedOff = all.filter(t => t.ctx?.draft?.edits?.some(e => e.word === 'lev' && typeof e.from === 'number' && typeof e.to === 'number' && e.to < e.from))
  if (backedOff.length >= 2 && sum(backedOff) >= 0) {
    out.push({
      key: 'backed-off',
      kind: 'best',
      title: 'Lowering leverage paid',
      detail: `${plural(backedOff.length, 'time')} you lowered the leverage before opening. You won ${winsOf(backedOff)} of them and made ${money(sum(backedOff))}.`,
      trades: ids(backedOff),
      impact: sum(backedOff),
    })
  }

  out.push(...actionsOf(all).filter(f => f.kind === 'best'))

  return out.sort((a, b) => b.impact - a.impact)
}

/**
 * The findings luck can be asked about, each with how many groups it was the worst or the best of: which trades they are was
 * settled before anybody knew how they'd end. What became of a trade (no stop and lost, up first and lost) isn't one.
 */
const ASKED: Record<string, (all: T[]) => number> = {
  side: () => 2,
  market: all => [...new Set(all.map(t => t.market_id))].filter(m => all.filter(t => t.market_id === m).length >= 2).length,
  'leverage-band': all => BANDS.filter(([, f]) => all.filter(t => f(t.leverage)).length >= 2).length,
  because: all => byReason(all).length,
}
for (const key of ['chasing', 'revenge', 'against-trend', 'with-trend', 'at-level', 'own-levels', 'overtrading', 'planned', 'kept-advice', 'backed-off']) ASKED[key] = () => 1

/** Each finding with how often luck alone would do it, where that can be asked. One that's about all of your trades says nothing about any choice of yours, so it goes. */
function withLuck(fs: Finding[], all: T[]): Finding[] {
  return fs.flatMap(f => {
    const asked = ASKED[f.key.startsWith('because-') ? 'because' : f.key]
    if (!asked) return [f]
    const its = new Set(f.trades)
    if (its.size === all.length) return []
    const made = (ts: T[]) => ts.map(t => t.pnl ?? 0)
    return [{ ...f, luck: chanceOf(made(all.filter(t => its.has(t.id))), made(all.filter(t => !its.has(t.id))), { up: f.kind === 'best', of: asked(all) }) }]
  })
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

function strategyFrom(all: T[], best: Finding[], bad: Finding[]): Strategy {
  /** What makes a rule: a danger, or what lost by more than luck. */
  const has = (key: string) => bad.some(f => f.key === key && sure(f))
  /** "8 of your 14 trades", "All 14 of your trades" */
  const some = (n: number, of: T[]) => (n === of.length ? `All ${n} of your trades` : `${n} of your ${of.length} trades`)

  // Where it looks first: the markets you've made money on so far, else the ones you trade most. It trades any pair.
  // A market you can't trade today teaches habits, never where to trade.
  const byMarket = new Map<string, T[]>()
  for (const t of all) if (!t.market_id.startsWith('day-')) byMarket.set(t.market_id, [...(byMarket.get(t.market_id) ?? []), t])
  const ranked = [...byMarket.values()].sort((a, b) => sum(b) + 0.01 * b.length - (sum(a) + 0.01 * a.length))
  const profitable = ranked.filter(ts => sum(ts) > 0)
  const chosen = (profitable.length ? profitable : ranked).slice(0, 3)
  const markets = chosen.length ? chosen.map(ts => ({ id: ts[0].market_id, symbol: ts[0].symbol, maxLeverage: ts[0].max_leverage })) : [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }]

  // Which way: both, as you do. A way you hardly ever take stays out (1 in 10 of yours or less), and so does one that lost by more than luck.
  const dropped = bad.find(f => f.key === 'side' && sure(f))
  const lost = dropped && all.find(t => t.id === dropped.trades[0])!.side
  const going = (side: Side) => all.filter(t => t.side === side).length
  let sides = (['long', 'short'] as Side[]).filter(side => side !== lost && going(side) * 10 > all.length)
  if (!sides.length) sides = [lost === 'long' ? 'short' : 'long']

  // How it goes in: near a level when that's where most of yours went in, or when most went against the trend, else with
  // the trend after a pause. Against the trend only when more than half of yours went that way, and never when those lost
  // by more than luck.
  const read = all.filter(t => t.ctx?.atLevel != null)
  const near = read.filter(t => t.ctx!.atLevel).length
  const trended = all.filter(t => t.ctx?.withTrend != null)
  const withIt = trended.filter(t => t.ctx!.withTrend).length
  const mostNear = near > 1 && near * 2 >= read.length
  const mostAgainst = withIt * 2 < trended.length
  const entry: Strategy['entry'] = (mostNear || mostAgainst) && !has('against-trend') ? 'level' : 'trend'
  const withTrendOnly = entry === 'trend' || !mostAgainst
  const maxMove1h = has('chasing') || has('because-pump') ? 0.02 : 0.04

  // How big: your usual leverage and size, less after a liquidation or where high leverage took most of what you lost.
  const maxLev = Math.min(...markets.map(m => m.maxLeverage))
  let leverage = Math.round(median(all.map(t => t.leverage)) ?? 3)
  if (has('leverage') || has('liquidated')) leverage = Math.min(leverage, 5)
  // Leverage you lowered yourself before opening, more than once, is the one you meant.
  const lowered = all.flatMap(t => (t.ctx?.draft?.edits ?? []).filter(e => e.word === 'lev' && typeof e.to === 'number' && typeof e.from === 'number' && e.to < e.from).slice(-1).map(e => e.to as number))
  if (lowered.length >= 2) leverage = Math.min(leverage, Math.round(median(lowered)!))
  leverage = clamp(leverage, 1, Math.max(1, maxLev))
  let marginPct = clamp(median(all.map(t => t.ctx?.riskPct ?? 0.1)) ?? 0.1, 0.02, 0.2)
  if (has('liquidated')) marginPct = Math.min(marginPct, 0.1)

  // Exits: where your stops and take profits usually sit; always a stop, always further to the target.
  const atr = median(all.map(t => t.ctx?.atr1h).filter((x): x is number => x != null))
  const stops = all.map(t => t.ctx?.stopPct).filter((x): x is number => x != null)
  let stopPct = median(stops) ?? (atr ? 1.5 * atr : 0.02)
  stopPct = clamp(stopPct, 0.005, 0.08)
  // The stop must trigger well before liquidation.
  while (leverage > 1 && stopPct >= 0.8 * (1 / leverage - maintenanceRate(maxLev))) leverage -= 1
  // Trades that were up first and ended at a loss say how far your moves go: the take profit sits no further than that.
  const planned = median(all.map(t => t.ctx?.targetPct).filter((x): x is number => x != null)) ?? 0
  const reached = has('gave-back') ? median(all.filter(gaveBack).map(bestOf)) : null
  const targetPct = Math.max(1.5 * stopPct, reached != null ? Math.min(planned, reached) : planned)
  // The basics, as in every setup it comes with.
  const cooldownMin = 60
  const maxPerDay = has('overtrading') ? 3 : 6

  const list = andList(markets.map(m => m.symbol))
  const rules: string[] = []
  rules.push(`Looks at ${list} first, ${profitable.length ? 'where you made money so far' : 'where you trade most'}, then at any pair.`)
  if (sides.length === 2) rules.push(withTrendOnly ? 'Goes long when the 1-hour trend is up and short when it is down, never against it.' : 'Goes long and short, like you.')
  else rules.push(`Only goes ${sides[0]}${withTrendOnly ? `, and only when the 1-hour trend is ${sides[0] === 'long' ? 'up' : 'down'}` : ''}. ${lost ? `Your ${lost}s lost by more than luck.` : `${some(going(sides[0]), all)} did.`}`)
  rules.push(entry === 'level' ? 'Waits for price to come back near support before buying, or near resistance before shorting.' : 'Enters with the trend after a pause, not in the middle of a spike.')
  rules.push(`Skips anything that moved more than ${pct(maxMove1h, 0)} in the last hour${has('chasing') ? ': you lost chasing those moves' : has('because-pump') ? ': your “pump” trades lost' : ''}.`)
  rules.push(`Uses ${leverage}× and puts ${pct(marginPct, 0)} of the balance in each trade${has('leverage') ? ': your high-leverage trades were your biggest losses' : has('liquidated') ? ': you were liquidated before' : ''}.`)
  rules.push(`Every trade gets a stop loss ${pct(stopPct)} away and a take profit ${pct(targetPct)} away${has('no-stop') ? ': your trades without a stop lost the most' : has('gave-back') ? ': trades of yours were up first and ended at a loss' : ''}.`)
  rules.push(`Waits an hour after a loss before trading again${has('revenge') || has('because-after-loss') ? ': you lost by more than luck going straight back in' : ''}.`)
  rules.push(`At most ${maxPerDay} trades a day.`)

  const marked = all.filter(t => t.ctx?.marks?.entry != null).length
  const there = chosen.reduce((n, ts) => n + ts.length, 0)
  // What each rule says about how you trade, in whole numbers.
  const how: How = {
    trend: withIt > 1 ? `${some(withIt, trended)} went with it.` : undefined,
    entry: mostNear ? `${some(near, read)} went in near a level.` : mostAgainst ? `${some(trended.length - withIt, trended)} went against the trend.` : undefined,
    sides: `${some(going(sides[0]), all)} went ${sides[0]}.`,
    stop: stops.length ? 'About where your own stops were.' : undefined,
    leverage: lowered.length >= 2 ? `You lowered it before opening ${lowered.length} times.` : `${some(all.filter(t => Math.round(t.leverage) <= leverage).length, all)} ran at ${leverage}× or less.`,
    marks: marked >= 2 ? `${some(marked, all)} went in at one.` : undefined,
    where: there ? `${some(there, all)} ${there === 1 ? 'was' : 'were'} on ${list}.` : undefined,
  }
  const lines = plainLines({ list, sides, withTrendOnly, entry, leverage, stopPct, targetPct, cooldownMin, maxPerDay }, how, best, bad.filter(sure))
  return { markets, sides, withTrendOnly, entry, maxMove1h, leverage, marginPct, stopPct, targetPct, cooldownMin, maxPerDay, rules, lines }
}

/** Why a rule is the one it is, from how you trade. */
type How = Partial<Record<'trend' | 'entry' | 'sides' | 'stop' | 'leverage' | 'marks' | 'where', string>>
const BASICS = 'From the basics, the same for every agent.'

/**
 * The strategy as a few short rules a newcomer reads in a glance ("Always set a stop loss, about 2% away."), each with
 * what in your own trades put it there: how you trade, or the trades and money of a loss that was more than luck (`bad`
 * holds nothing else). Rules that cut a loss come first, the most expensive first.
 */
function plainLines(
  s: { list: string; sides: Side[]; withTrendOnly: boolean; entry: Strategy['entry']; leverage: number; stopPct: number; targetPct: number; cooldownMin: number; maxPerDay: number },
  how: How,
  best: Finding[],
  bad: Finding[],
): Rule[] {
  const n = (x: Finding) => plural(x.trades.length, 'trade')
  const out: Rule[] = []
  const add = (key: string, text: string, from?: Finding, why?: string) => out.push({ key, text, why: why ?? from?.detail, impact: from?.impact, ...(from?.from ? { from: from.from } : {}) })

  if (s.withTrendOnly) {
    const a = bad.find(x => x.key === 'against-trend')
    add('trend', 'Trade with the 1-hour trend.', a, a ? `${n(a)} against it lost ${dollars(a.impact)}.` : how.trend)
  }
  {
    const x = bad.find(y => y.key === 'no-stop')
    add('stop', `Always set a stop loss, about ${pct(s.stopPct)} away.`, x, x ? `${n(x)} without one lost ${dollars(x.impact)}.` : how.stop)
  }
  {
    const liq = bad.find(y => y.key === 'liquidated')
    const hi = bad.find(y => y.key === 'leverage')
    const why = hi ? `${n(hi)} at 10× or more lost ${dollars(hi.impact)}.` : liq ? `${liq.title}: ${dollars(liq.impact)} gone.` : how.leverage
    add('leverage', s.leverage <= 1 ? '1× only.' : `${s.leverage}× or less.`, hi ?? liq, why)
  }
  {
    const r = bad.find(y => y.key === 'revenge') ?? bad.find(y => y.key === 'because-after-loss')
    add('wait', `After a loss, wait ${s.cooldownMin >= 60 ? 'an hour' : `${s.cooldownMin} minutes`}.`, r, r ? `${n(r)} straight after a loss lost ${dollars(r.impact)}.` : BASICS)
  }
  {
    const c = bad.find(y => y.key === 'chasing')
    if (s.entry === 'level') add('entry', s.sides.length === 2 ? 'Buy dips to levels that held, short rallies that failed.' : s.sides[0] === 'long' ? 'Buy dips to a level that held before.' : 'Short rallies into a level that turned price down before.', undefined, how.entry)
    else if (c) add('entry', 'Never chase a big move.', c, `Getting in after a big move lost ${dollars(c.impact)}.`)
  }
  // One way only is a rule of its own: with both numbers beside it when the other one cost you, else with how you trade.
  if (s.sides.length === 1) add('sides', s.sides[0] === 'short' ? 'Short only.' : 'Long only.', bad.find(y => y.key === 'side'), bad.find(y => y.key === 'side')?.detail ?? how.sides)
  {
    const m = best.find(y => y.key === 'market')
    const o = bad.find(y => y.key === 'overtrading')
    add('where', `${s.list} first${s.sides.length === 2 ? ', long and short' : ''}. ${s.maxPerDay} trades a day at most.`, o ?? m, o ? `${o.trades.length} trades in one hour lost ${dollars(o.impact)}.` : m ? `${m.title}: ${dollars(m.impact)}.` : how.where)
  }
  {
    // Your marks come first in its read (lib/agent/market-read.ts): a rule once you go in at them yourself.
    if (how.marks) add('marks', 'Trade at your own marks first.', undefined, how.marks)
  }
  {
    const gave = bad.find(y => y.key === 'gave-back')
    if (gave) add('take', `Take the profit at ${pct(s.targetPct)}.`, gave, `${n(gave)} ${gave.trades.length === 1 ? 'was' : 'were'} up first, then lost ${dollars(gave.impact)}.`)
  }
  {
    // It never closes by hand or moves a stop further away: when yours cost you, those are rules too.
    const hand = bad.find(y => y.key === 'by-hand')
    if (hand) add('exits', 'Let the stop or the target close each trade.', hand, `${n(hand)} closed early by hand lost ${dollars(hand.impact)}.`)
    const wide = bad.find(y => y.key === 'widened')
    if (wide) add('stop-hold', 'Never move a stop further away.', wide, `${n(wide)} where you did lost ${dollars(wide.impact)}.`)
  }
  // Rules that cut a mistake first (most expensive first), then the rest in order.
  return out
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (a.r.impact != null && a.r.impact < 0 ? a.r.impact : 0) - (b.r.impact != null && b.r.impact < 0 ? b.r.impact : 0) || a.i - b.i)
    .map(x => x.r)
}

/** Everything the agent can say about your closed trades. */
export function learn(closed: Position[]): Learned {
  const all: T[] = closed.filter(p => p.status === 'closed' && p.pnl != null).map(p => ({ ...p, ctx: ctxOf(p) }))
  const byId = new Map(all.map(t => [t.id, t]))
  const sourced = (fs: Finding[]) =>
    fs.map(f => {
      const from = sourceOf(f.trades.map(id => byId.get(id)).filter((t): t is T => t != null), f.key === 'own-levels' ? 'at your marks' : '')
      return from ? { ...f, from } : f
    })
  const bad = sourced(withLuck(mistakes(all), all))
  const best = sourced(withLuck(bestMoves(all), all))
  const needed = Math.max(0, MIN_TRADES - all.length)
  return {
    v: LEARN_V,
    trades: all.length,
    wins: winsOf(all),
    pnl: all.reduce((s, t) => s + (t.pnl ?? 0), 0),
    best,
    mistakes: bad,
    strategy: needed === 0 ? strategyFrom(all, best, bad) : null,
    needed,
  }
}

export type Note = { good: string[]; bad: string[]; numbers: string }

/** The agent's take on one closed trade: what went right, what went wrong, and the costs. */
export function noteFor(p: Position): Note {
  const ctx = ctxOf(p)
  const good: string[] = []
  const bad: string[] = []
  const pnl = p.pnl ?? 0
  const worst = p.side === 'long' ? (p.entry - p.lo) / p.entry : (p.hi - p.entry) / p.entry
  const bestRun = bestOf(p)
  const moved = p.exit != null ? (p.side === 'long' ? p.exit / p.entry - 1 : 1 - p.exit / p.entry) : 0

  if (p.reason === 'liquidated') {
    bad.push(`Liquidated. At ${p.leverage}× your liquidation was ${pct(Math.abs(p.entry - p.liq) / p.entry)} away, and price got there.`)
    if (p.stop == null) bad.push('A stop loss before the liquidation price would have kept part of the margin.')
  } else if (p.reason === 'stop') {
    good.push(`Your stop did its job: you lost ${pct(Math.abs(pnl) / p.margin, 0)} of the margin, not all of it.`)
  } else if (p.reason === 'target') {
    good.push('Took profit at your target, as planned.')
  } else if (p.reason === 'rule' && ctx?.left) {
    good.push(`Closed by its rule: ${ctx.left}.`)
  } else if (pnl < 0 && p.stop == null) {
    bad.push(worst >= 0.002 ? `No stop loss. At worst it was ${pct(worst)} against you${p.leverage > 1 ? `, ${pct(worst * p.leverage, 0)} of the margin at ${p.leverage}×` : ''}.` : 'No stop loss: only liquidation would have closed it.')
  }
  if (pnl < 0 && ctx?.ran && !ctx.breakeven && bestRun >= Math.max(0.005, ctx.stopPct ?? 0.01)) bad.push(`It was up ${pct(bestRun)} at best, and it ended at a loss.`)
  if (pnl > 0 && bestRun > 2 * Math.max(moved, 0.001) && bestRun > 0.01) good.push(`It ran ${pct(bestRun)} your way at best; you closed at ${pct(moved)}.`)
  if (ctx?.chased) bad.push(`You got in after a move of ${pct(Math.abs(ctx.move1h ?? 0))} in the hour before.`)
  if (ctx?.lastResult === 'loss' && ctx.sinceLastMin != null && ctx.sinceLastMin <= 15) {
    // Bigger straight after a loss is a habit that costs you; the same size or smaller is only worth noting.
    const when = ctx.sinceLastMin < 1 ? 'right after a loss' : `${plural(ctx.sinceLastMin, 'minute')} after a loss`
    bad.push((ctx.sizeVsLast ?? 0) >= BIGGER_THAN ? `Opened ${when}, and bigger than that trade.` : `Opened ${when}, but not bigger. I’m noting it.`)
  }
  if (ctx?.withTrend === false && pnl < 0) bad.push('It went against the 1-hour trend.')
  if (ctx?.withTrend === true && pnl > 0) good.push('With the 1-hour trend.')
  if (ctx?.atLevel && pnl > 0) good.push(p.side === 'long' ? 'Bought at a level that held before.' : 'Shorted at a level that turned price down before.')
  if (p.leverage >= 10 && pnl < 0 && p.reason !== 'liquidated') bad.push(`At ${p.leverage}×, a move of ${pct(Math.abs(moved))} cost ${pct(Math.abs(pnl) / p.margin, 0)} of the margin.`)

  const fees = p.fee_open + (p.fee_close ?? 0)
  if (fees >= 0.01 * p.margin && p.leverage >= 10) bad.push(`Fees were ${pct(fees / p.margin, 1)} of your margin: at ${p.leverage}× you pay fees on the whole ${dollars(p.size)} position.`)
  const numbers = `${money(pnl)} after fees ${dollars(fees)}${Math.abs(p.funding) >= 0.005 ? ` and funding ${p.funding > 0 ? dollars(p.funding) : `+${dollars(p.funding)}`}` : ''}.`
  return { good: good.slice(0, 2), bad: bad.slice(0, 2), numbers }
}

import type { Position } from '@/lib/practice/book'
import { andList } from '@/lib/client/format'
import type { Learned } from './learn'
import { SAYS } from './lines'
import { WAY_LINE } from './ways'

/**
 * What your agent has learned from your trades, as six skills you can check. Each one is plain arithmetic
 * on your closed real trades (the same ones the learner reads), so every number traces back to them:
 * - Markets: where you make money, and where you don't.
 * - Direction: longs and shorts, with the trend and against it.
 * - Entries: the chart when you opened (at a level, chasing a run, or neither).
 * - Size: what you put at risk at the stop, and at what leverage.
 * - Exits: where the stop and take profit sit, and how your trades end.
 * - Habits: what costs you, which it never copies.
 */

export type SkillKey = 'markets' | 'direction' | 'entries' | 'size' | 'exits' | 'habits'

/** One group of your trades, and what it made or cost. */
export type Bar = { label: string; pnl: number; n: number; wins: number }

export type Skill = {
  key: SkillKey
  name: string
  state: 'learning' | 'learned'
  /** What it does now because of your trades, or what it's waiting for. One sentence or two. */
  line: string
  /** Your trades it read for this skill. */
  n: number
  /** More trades it needs before this skill is learned. */
  need: number
  bars: Bar[]
}

type Ctx = { withTrend?: boolean | null; atLevel?: boolean | null; chased?: boolean | null; riskPct?: number; stopPct?: number | null; leverage?: number }
type T = Position & { ctx: Ctx }

const parse = (p: Position): Ctx => {
  try {
    return p.context ? (JSON.parse(p.context) as Ctx) : {}
  } catch {
    return {}
  }
}

const sum = (ts: T[]) => ts.reduce((s, t) => s + (t.pnl ?? 0), 0)
const bar = (label: string, ts: T[]): Bar => ({ label, pnl: sum(ts), n: ts.length, wins: ts.filter(t => (t.pnl ?? 0) > 0).length })
const money = (n: number) => `${n < 0 ? '−' : '+'}$${Math.abs(n).toFixed(2)}`
const dollars = (n: number) => `$${Math.abs(n).toFixed(2)}`
const pct = (f: number) => `${(f * 100).toFixed(f < 0.1 ? 1 : 0).replace(/\.0$/, '')}%`
const trades = (n: number) => `${n} more ${n === 1 ? 'trade' : 'trades'}`
const median = (xs: number[]) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const nonEmpty = (bars: Bar[]) => bars.filter(b => b.n > 0)

/** The six skills, from your closed trades and what the learner made of them. */
export function skillsFrom(closed: Position[], learned: Learned): Skill[] {
  const all: T[] = closed.filter(p => p.status === 'closed' && p.pnl != null).map(p => ({ ...p, ctx: parse(p) }))
  const s = learned.strategy
  const out: Skill[] = []

  // Markets.
  {
    const by = new Map<string, T[]>()
    for (const t of all) by.set(t.symbol, [...(by.get(t.symbol) ?? []), t])
    const groups = [...by.entries()].map(([sym, ts]) => bar(sym, ts)).sort((a, b) => b.n - a.n || b.pnl - a.pnl)
    const need = Math.max(0, 3 - all.length)
    const picks = s?.markets.map(m => m.symbol) ?? []
    const leaves = groups.filter(g => g.n >= 2 && g.pnl < 0 && !picks.includes(g.label))
    out.push({
      key: 'markets',
      name: 'Markets',
      state: need === 0 && s ? 'learned' : 'learning',
      line:
        need === 0 && s
          ? `It looks at ${andList(picks)} first, then at any pair.${leaves.length ? ` You’re ${money(leaves.reduce((x, l) => x + l.pnl, 0))} on ${andList(leaves.map(l => l.label))}.` : ''}`
          : `It reads every market you trade. ${trades(Math.max(need, 1))} to know yours.`,
      n: all.length,
      need,
      bars: groups.slice(0, 4),
    })
  }

  // Direction.
  {
    const longs = all.filter(t => t.side === 'long')
    const shorts = all.filter(t => t.side === 'short')
    const withT = all.filter(t => t.ctx.withTrend === true)
    const against = all.filter(t => t.ctx.withTrend === false)
    const need = Math.max(0, 4 - all.length)
    let line = `It's watching which side you win on. ${trades(Math.max(need, 1))}.`
    if (need === 0 && s) {
      const trend = s.withTrendOnly ? ' only with the 1-hour trend' : ''
      if (s.sides.length === 2) line = `Long or short,${trend || ' with or against the trend'}.`
      else {
        const other = s.sides[0] === 'long' ? shorts : longs
        line = `Only ${s.sides[0]}${s.withTrendOnly ? `, and only when the 1-hour trend is ${s.sides[0] === 'long' ? 'up' : 'down'}` : ''}.${other.length && sum(other) < 0 ? ` Your ${s.sides[0] === 'long' ? 'shorts' : 'longs'} lost ${dollars(sum(other))}.` : ''}`
      }
      if (s.withTrendOnly && against.length && sum(against) < 0 && s.sides.length === 2) line += ` Against the trend you lost ${dollars(sum(against))}.`
    }
    out.push({
      key: 'direction',
      name: 'Direction',
      state: need === 0 && s ? 'learned' : 'learning',
      line,
      n: all.length,
      need,
      bars: nonEmpty([bar('Longs', longs), bar('Shorts', shorts), bar('With the trend', withT), bar('Against it', against)]),
    })
  }

  // Entries: needs the chart at entry.
  {
    const read = all.filter(t => t.ctx.atLevel != null || t.ctx.chased != null)
    const level = read.filter(t => t.ctx.atLevel === true)
    const chase = read.filter(t => t.ctx.chased === true && t.ctx.atLevel !== true)
    const other = read.filter(t => t.ctx.atLevel !== true && t.ctx.chased !== true)
    const need = Math.max(0, 4 - read.length)
    let line = `It reads the chart at every entry: at a level, chasing a run, or neither. ${trades(Math.max(need, 1))} with a read.`
    if (need === 0 && s) {
      line = s.entry === 'level' ? 'It waits for price to come back to a level, like your winning entries.' : WAY_LINE[s.entry]
      if (chase.length && sum(chase) < 0) line += ` Your chases cost ${dollars(sum(chase))}.`
    }
    out.push({
      key: 'entries',
      name: 'Entries',
      state: need === 0 && s ? 'learned' : 'learning',
      line,
      n: read.length,
      need,
      bars: nonEmpty([bar('At a level', level), bar('Chasing a run', chase), bar('Neither', other)]),
    })
  }

  // Size: what was at risk at the stop, against the account.
  {
    const known = all.filter(t => t.ctx.riskPct != null && t.ctx.stopPct != null)
    const atStop = known.map(t => t.ctx.riskPct! * (t.ctx.leverage ?? t.leverage) * t.ctx.stopPct!)
    const need = Math.max(0, 3 - known.length)
    const bands: [string, (l: number) => boolean][] = [
      ['1–3×', l => l <= 3],
      ['4–7×', l => l > 3 && l <= 7],
      ['8× and up', l => l > 7],
    ]
    const m = median(atStop)
    out.push({
      key: 'size',
      name: 'Size',
      state: need === 0 && s && m != null ? 'learned' : 'learning',
      line:
        need === 0 && s && m != null
          ? `Your trades put about ${pct(m)} of the account at risk at the stop. It trades at ${s.leverage}×, the leverage that worked for you, inside its limits.`
          : `It measures each trade against your account at the time. ${trades(Math.max(need, 1))} with a stop.`,
      n: known.length,
      need,
      bars: nonEmpty(bands.map(([label, f]) => bar(label, all.filter(t => f(t.leverage))))),
    })
  }

  // Exits.
  {
    const by = (r: Position['reason']) => all.filter(t => t.reason === r)
    const need = Math.max(0, 3 - all.length)
    const winners = all.filter(t => (t.pnl ?? 0) > 0)
    const losers = all.filter(t => (t.pnl ?? 0) <= 0)
    const avgWin = winners.length ? sum(winners) / winners.length : null
    const avgLoss = losers.length ? -sum(losers) / losers.length : null
    let line = `It watches how each of your trades ends. ${trades(Math.max(need, 1))}.`
    if (need === 0 && s) {
      line = s.own?.stop || s.own?.target ? `${SAYS.stop(s)} ${SAYS.target(s)}` : `Stop ${pct(s.stopPct)} away, take profit ${pct(s.targetPct)} away.`
      if (avgWin != null && avgLoss != null && avgLoss > 1.5 * avgWin) line += ` Your wins average ${dollars(avgWin)} and your losses ${dollars(avgLoss)}, so it lets winners reach the take profit.`
    }
    out.push({
      key: 'exits',
      name: 'Exits',
      state: need === 0 && s ? 'learned' : 'learning',
      line,
      n: all.length,
      need,
      bars: nonEmpty([bar('Stop', by('stop')), bar('Take profit', by('target')), bar('By hand', by('manual')), bar('Liquidated', by('liquidated'))]),
    })
  }

  // Habits.
  {
    const bad = learned.mistakes
    const need = Math.max(0, 3 - all.length)
    const cost = bad.reduce((x, f) => x + f.impact, 0)
    out.push({
      key: 'habits',
      name: 'Habits',
      state: need === 0 ? 'learned' : 'learning',
      line:
        need > 0
          ? `It looks for revenge trades, chases, widened stops and too much leverage. ${trades(need)}.`
          : bad.length
            ? `It never copies ${bad.length === 1 ? 'the habit' : `the ${bad.length} habits`} that cost you ${dollars(cost)}.`
            : `No costly habits in your ${all.length} trades.`,
      n: all.length,
      need,
      bars: bad.slice(0, 4).map(f => ({ label: f.title, pnl: f.impact, n: f.trades.length, wins: 0 })),
    })
  }

  return out
}

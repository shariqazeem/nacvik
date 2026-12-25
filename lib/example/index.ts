import { learn, noteFor } from '@/lib/agent/learn'
import { pairRecord } from '@/lib/agent/pairrecord'
import type { Change } from '@/lib/agent/adapt'
import type { PastRun } from '@/lib/agent/backtest'
import { LUCK_ODDS, luckOf, readinessOf, riskAtEntry, type PracticeTrade } from '@/lib/agent/readiness'
import { skillsFrom } from '@/lib/agent/skills'
import type { AgentPaths } from '@/lib/client/paths'
import type { Me } from '@/lib/client/hooks'
import type { Position } from '@/lib/practice/book'
import { TAKER_FEE, type Side } from '@/lib/practice/math'
import type { PositionView } from '@/lib/views'
import data from './data.json'
import ring from './ring.json'
import tried from './tries.json'

/**
 * One example agent, wherever there's none of your own to show: `?demo=`, a visitor's Agent page, the README's
 * pictures. It answers in the shapes your account does (GET /api/me, GET /api/agent/paths), so a screen never knows the
 * difference, except that it says Example.
 *
 * It's a real run, not a drawing (research/example): a made-up trader's 14 trades and the agent's practice, on real
 * Pacifica prices from November 2026. The files here hold only the trades. What it learned, its odds against luck and
 * whether it's ready are worked out by the code that does it for you. Load it only when it's on screen.
 */

export type ExampleState = 'learning' | 'ready' | 'trading'
export type Example = { state: ExampleState; me: Me; paths: AgentPaths; past: PastRun; tries: Tried[] }
/** One of its rules with another value, on the same 30 days as `past` (research/example/values.mts). Find one with sameEdit (lib/agent/edit.ts). */
export type Tried = {
  change: Change
  /** `at`: when each trade closed, in seconds: the moment of each step of the curve after its first. */
  run: Pick<PastRun, 'trades' | 'wins' | 'pnl' | 'worstDay' | 'days' | 'curve'> & { at: number[] }
}

/** While it's learning, it stands here in its practice: luck gets this far 1 time in 6. */
const LEARNING_AT = 40

/** symbol, side, opened, closed, entry, exit, stop, target, margin, leverage, how it ended, result, highest, lowest, liquidation, most leverage there. */
type Row = [string, Side, number, number, number, number, number, number, number, number, string, number, number, number, number, number]
type File = { why: string; yours: [...Row, Record<string, unknown>][]; its: Row[]; after: Row[]; past: PastRun }
/** symbol, 1 long or -1 short, when it closed, result, how it went. */
type StrandRow = [string, number, number, number, number[]]
const file = data as unknown as File
const strands = ring as unknown as Record<'yours' | 'its' | 'after', StrandRow[]>

const position = (r: Row, id: number, who: 'you' | 'agent', context: Record<string, unknown>): Position => {
  const [symbol, side, at, closed, entry, exit, stop, target, margin, leverage, how, pnl, hi, lo, liq, max] = r
  const size = margin * leverage
  return {
    id, wallet: 'example', who, market_id: `pac-${symbol}`, symbol, kind: 'perp', side, leverage, max_leverage: max, margin, size, qty: size / entry, entry, liq, stop, target,
    fee_open: size * TAKER_FEE, funding: 0, funded_at: at, liquidity: null, status: 'closed', opened_at: at, closed_at: closed, exit, fee_close: (size * exit * TAKER_FEE) / entry, pnl,
    reason: how as Position['reason'], hi, lo, context: JSON.stringify(context), note: null,
  }
}
const shown = (p: Position): PositionView => {
  const context = JSON.parse(p.context!) as PositionView['context'] & { why?: string }
  return { ...p, mark: null, upnl: null, note: noteFor(p), why: context.why ?? null, context }
}
const counted = (p: Position): PracticeTrade => ({ id: p.id, pnl: p.pnl, reason: p.reason, risk: riskAtEntry(p.size, Math.abs(p.entry - p.stop!) / p.entry, p.fee_open), at: p.opened_at, closed: p.closed_at })

const cents = (x: number) => Math.round(x * 100) / 100
const stats = (l: Position[]) => ({ trades: l.length, wins: l.filter(p => p.pnl! > 0).length, pnl: cents(l.reduce((s, p) => s + p.pnl!, 0)) })
const newest = <T extends { closed_at: number | null; id: number }>(l: T[]) => [...l].sort((a, b) => b.closed_at! - a.closed_at! || b.id - a.id)

/** Every id is one trade's alone, whoever took it. */
const [YOURS, ITS, REAL] = [1, 101, 201]
const its = (r: Row, id: number) => position(r, id, 'agent', { why: file.why, withTrend: true, stopPct: Math.abs(r[4] - r[6]) / r[4], targetPct: Math.abs(r[7] - r[4]) / r[4] })

export function example(state: ExampleState): Example {
  const yours = newest(file.yours.map((r, i) => position(r.slice(0, 16) as Row, YOURS + i, 'you', r[16])))
  const all = file.its.map((r, i) => its(r, ITS + i))
  const practice = newest(state === 'learning' ? all.slice(0, LEARNING_AT) : all)
  const real = state === 'trading' ? newest(file.after.map((r, i) => its(r, REAL + i))) : []
  const now = (real[0] ?? practice[0]).closed_at!

  const lessons = learn(yours)
  const learned = { ...lessons, skills: skillsFrom(yours, lessons) }
  const tested = practice.map(counted)
  const { steps, pot } = luckOf(tested)
  const symbols = [...new Set(practice.map(p => p.symbol))]
  const paths = (key: 'yours' | 'its' | 'after', from: number, n: number) => Object.fromEntries(strands[key].slice(0, n).map((s, i) => [String(from + i), s[4]]))

  return {
    state,
    past: file.past,
    tries: tried as Tried[],
    me: {
      wallet: 'example',
      guest: false,
      you: { open: [], closed: yours.map(shown), stats: stats(yours) },
      agent: {
        open: [],
        closed: practice.map(shown),
        stats: stats(practice),
        real: {
          ...stats(real),
          list: real.map(p => ({ key: `example-${p.id}`, symbol: p.symbol, side: p.side, pnl: p.pnl!, reason: p.reason!, stop: true, closedAt: p.closed_at! * 1000 })),
          closed: real.map(shown),
        },
        // As the server says it from the moment there's a strategy to practise; whether it may use your money is `readiness`.
        status: 'trading',
        learned,
        startedAt: yours[yours.length - 1].opened_at,
        version: 1,
        pairs: symbols.map(s => pairRecord(s, practice.filter(p => p.symbol === s).map(p => ({ pnl: p.pnl, closedAt: p.closed_at! })), now)),
        style: null,
      },
      readiness: readinessOf({ strategy: true, yours: yours.length, need: 0, marks: 0, practice: tested, open: 0, opens: [], past: file.past }),
      events: [],
      history: null,
      ai: true,
      aiPausedUntil: null,
      public: null,
    },
    paths: {
      you: paths('yours', YOURS, yours.length),
      agent: paths('its', ITS, practice.length),
      real: paths('after', REAL, real.length),
      climb: { steps: steps.map(s => ({ id: s.id, pot: cents(s.pot) })), pot: cents(pot), need: LUCK_ODDS },
    },
  }
}

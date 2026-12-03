'use client'

import { useEffect, useState } from 'react'
import { levels } from '@/lib/ta/structure'
import type { Candle, Market } from '@/lib/markets/types'
import type { PositionView } from '@/lib/views'
import { pct } from '@/lib/client/format'
import { levelWas, type LevelWas } from '@/lib/levels'

/** Helpers the venue shares: how it prints a market, and what the agent reads on a chart and in your trades. */

export type Tab = 'trade' | 'markets' | 'agent' | 'account'
export type Mode = 'practice' | 'real'

/** Funding per hour as a signed percentage, the way venues print it: +0.0013%. */
export function fundingText(f: number | null | undefined): string {
  if (f == null || !Number.isFinite(f)) return '—'
  const v = f * 100
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(4)}%`
}

/** What a position pays or earns in funding over an hour, in dollars (positive = it pays). */
export const fundingHour = (side: 'long' | 'short', size: number, rate: number | null | undefined) => (side === 'long' ? 1 : -1) * size * (rate ?? 0)

/** True on a desktop-width window. Phones first: false until the browser says otherwise. */
export function useWide(min = 1024): boolean {
  const [wide, setWide] = useState(false)
  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${min}px)`)
    const on = () => setWide(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [min])
  return wide
}

/** The symbol a venue prints for a market: SOL-PERP for perps, the token's own symbol otherwise. */
export const venueName = (m: Pick<Market, 'kind' | 'symbol'>) => (m.kind === 'perp' ? `${m.symbol}-PERP` : m.symbol)

// ---- the agent's read of a chart -----------------------------------------------------------------

export type AgentLevel = { price: number; role: 'support' | 'resistance'; touches: number; was: LevelWas; at: number[] }
export type AgentRead = { support: AgentLevel | null; resistance: AgentLevel | null; days: number }

/**
 * The same read the agent makes when it trades (lib/agent/read.ts): levels price respected at least twice
 * on the hourly chart, the nearest below and above. Real candles, so the magenta lines are real.
 */
export function agentRead(h1: Candle[] | undefined, price: number | null): AgentRead | null {
  if (!h1 || h1.length < 40 || price == null) return null
  const win = h1.slice(-130)
  const found = levels(win).filter(l => l.touches >= 2)
  const toLevel = (l: (typeof found)[number] | undefined, role: AgentLevel['role']): AgentLevel | null =>
    l ? { price: l.price, role, touches: l.touches, was: levelWas(l), at: l.points.map(p => win[p.i]?.ts).filter((t): t is number => typeof t === 'number') } : null
  const sup = found.filter(l => l.price < price).sort((a, b) => b.price - a.price)[0]
  const res = found.filter(l => l.price > price).sort((a, b) => a.price - b.price)[0]
  const days = Math.max(1, Math.round((win[win.length - 1].ts - win[0].ts) / 86_400_000))
  return { support: toLevel(sup, 'support'), resistance: toLevel(res, 'resistance'), days }
}

const times = (n: number) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`)
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const word = (n: number) => WORDS[n] ?? String(n)

/** The agent's one line about a chart, in its own voice. Each level is worded by what price did there. */
export function readLine(symbol: string, r: AgentRead | null, fmt: (n: number) => string): string {
  if (!r || (!r.support && !r.resistance)) return `I’m reading ${symbol}’s hourly chart for levels it respects. Nothing clean yet.`
  const span = r.days <= 1 ? 'today' : `in ${r.days} days`
  const did = (l: AgentLevel) => (l.was === 'held' ? `held ${fmt(l.price)}` : `${l.was} at ${fmt(l.price)}`) + ` ${times(l.touches)}`
  if (r.support && r.resistance) return `${symbol} ${did(r.support)} and ${did(r.resistance)} ${span}. Between them is where I’d trade it.`
  return `${symbol} ${did((r.support ?? r.resistance)!)} ${span}. That’s the level I’m watching.`
}

/**
 * The trade your agent would bring you on the real account: at whichever level is nearest the price
 * (long off support, short under resistance), with the stop just past that level. Risk is what the stop
 * would cost, fees in.
 */
export function agentIdea(r: AgentRead | null, price: number | null, margin = 20, lev = 3) {
  if (price == null) return null
  const dSup = r?.support ? (price - r.support.price) / price : Infinity
  const dRes = r?.resistance ? (r.resistance.price - price) / price : Infinity
  const side: 'long' | 'short' = dSup <= dRes ? 'long' : 'short'
  const level = side === 'long' ? (r?.support ?? null) : (r?.resistance ?? null)
  const stop = level ? (side === 'long' ? level.price * 0.994 : level.price * 1.006) : side === 'long' ? price * 0.98 : price * 1.02
  const size = margin * lev
  const risk = (size * Math.abs(price - stop)) / price + size * 0.0004 * 2
  const target = side === 'long' ? price + 2 * (price - stop) : price - 2 * (stop - price)
  return { side, level, stop, target, risk, size, margin, lev }
}

// ---- what the agent has noticed about you, from your real trades ---------------------------------------

type Ctx = {
  stopPct?: number | null
  riskPct?: number
  because?: string | null
  draft?: { edits?: { word: string; from: unknown; to: unknown }[] } | null
  withTrend?: boolean | null
  atLevel?: boolean | null
}
const ctxOf = (p: PositionView): Ctx => (p.context ?? {}) as Ctx

export type Habit = { key: string; text: string; count: string; ids: number[] }

const BECAUSE_WORD: Record<string, string> = { trend: 'with the trend', level: 'at levels', dip: 'on dips', pump: 'after pumps', 'after-loss': 'right after a loss', hunch: 'on hunches' }

/** True when the trade's draft shows leverage raised, then lowered again before opening. */
function backedOff(p: PositionView): boolean {
  const edits = (ctxOf(p).draft?.edits ?? []).filter(e => e.word === 'lev' && typeof e.from === 'number' && typeof e.to === 'number')
  let peak = 0
  for (const e of edits) {
    peak = Math.max(peak, e.from as number, e.to as number)
    if ((e.to as number) < peak) return true
  }
  return false
}

/** The three clearest things the agent noticed in your trades, as it would say them, each with the trades behind it. */
export function habitsOf(ps: PositionView[]): Habit[] {
  const all = ps.filter(p => p.context)
  const n = all.length
  if (!n) return []
  const out: Habit[] = []
  const stops = all.filter(p => ctxOf(p).stopPct != null)
  out.push(
    stops.length === n
      ? { key: 'stop', text: `You set a stop before opening, ${n === 1 ? 'on your first trade' : `${word(n)} times out of ${word(n)}`}. I’ll do the same.`, count: `${n} of ${n} trades`, ids: stops.map(p => p.id) }
      : { key: 'stop', text: `You set a stop before opening on ${stops.length} of ${n} trades. I always will.`, count: `${stops.length} of ${n} trades`, ids: stops.map(p => p.id) },
  )
  const backed = all.filter(backedOff)
  if (backed.length) out.push({ key: 'backed', text: `You lowered leverage after seeing the liquidation price${backed.length > 1 ? `, ${times(backed.length)}` : ''}. I keep to the leverage you settle on.`, count: `${backed.length} of ${n} trades`, ids: backed.map(p => p.id) })
  const reasons = new Map<string, PositionView[]>()
  for (const p of all) {
    const b = ctxOf(p).because
    if (b) reasons.set(b, [...(reasons.get(b) ?? []), p])
  }
  const top = [...reasons.entries()].sort((a, b) => b[1].length - a[1].length)[0]
  if (top) out.push({ key: 'because', text: `You trade ${BECAUSE_WORD[top[0]] ?? top[0]}${top[1].length > 1 ? ' most' : ''}. I’m tracking whether it pays you.`, count: `${top[1].length} of ${n} trades`, ids: top[1].map(p => p.id) })
  const sized = all.filter(p => typeof ctxOf(p).riskPct === 'number')
  if (sized.length) {
    const risks = sized.map(p => ctxOf(p).riskPct as number).sort((a, b) => a - b)
    const mid = risks[Math.floor(risks.length / 2)]
    out.push({ key: 'size', text: mid <= 0.12 ? `You keep trades small, about ${pct(mid, { dp: 0 })} of your balance. Small trades are how I learn how you trade fastest.` : `You put about ${pct(mid, { dp: 0 })} of your balance in a trade. I’d start smaller.`, count: `${sized.length} of ${n} trades`, ids: sized.map(p => p.id) })
  }
  return out.slice(0, 3)
}

/** How many small things the agent has on record from your trades: each trade, each word you changed, each reason. */
export function notedCount(ps: PositionView[]): number {
  let n = 0
  for (const p of ps) {
    if (!p.context) continue
    const c = ctxOf(p)
    n += 1 + (c.draft?.edits?.length ?? 0) + (c.because ? 1 : 0)
  }
  return n
}

export const shortAddr = (s: string, a = 4, b = 4) => (s.length > a + b + 1 ? `${s.slice(0, a)}…${s.slice(-b)}` : s)
export const solscanTx = (tx: string) => `https://solscan.io/tx/${tx}`

/** "Support" and "resistance" become what they mean. */
export function plain(s: string): string {
  return s.replace(/dipped to support at (\$[\d.,]+)/g, 'dipped to $1, a level it bounced off before,').replace(/pushed into resistance at (\$[\d.,]+)/g, 'pushed into $1, a level it turned down from before,')
}

/**
 * The real-money declaration: 18 or older, and not living where Pacifica isn't available. Self-declared
 * once per wallet on this device, on the first real-money step (Add USDC or Approve trading). Never in practice.
 */
const declaredKey = (wallet: string | null | undefined) => `nv-declared-${wallet ?? 'wallet'}`
export function isDeclared(wallet: string | null | undefined): boolean {
  try {
    return window.localStorage.getItem(declaredKey(wallet)) === '1'
  } catch {
    return false
  }
}
export function setDeclared(wallet: string | null | undefined, on: boolean) {
  try {
    if (on) window.localStorage.setItem(declaredKey(wallet), '1')
    else window.localStorage.removeItem(declaredKey(wallet))
  } catch {}
}

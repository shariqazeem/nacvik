import type { Sample } from './samples'

/**
 * A closed trade, run back point by point: the path price took while you were in, and three notes read off
 * it (where you went in, the worst it went against you, how it ended). Every note is computed from the
 * path; when a trade was too short to have a path, it says so instead of drawing one.
 */

export type How = 'hand' | 'stop' | 'target' | 'liquidated'
export type RunNote = { kind: 'in' | 'worst' | 'out'; t: number; p: number; text: string }
export type Runback = {
  /** The path, entry first and exit last (ms, price). Empty when there is too little to draw. */
  path: Sample[]
  /** A little of the price before the entry, for context. */
  before: Sample[]
  notes: RunNote[]
  /** Too few readings to show a path: draw In and Out, and say so. */
  short: boolean
  /** One line for the strip: "70 seconds. Too short to show a path." or "−0.2% against you at worst, then out by hand." */
  line: string
  heldMs: number
}

/** Fewer readings than this between the entry and the exit is too short to draw as a path. */
export const MIN_POINTS = 10
/** A move under this share of the price is "barely moved". */
const BARELY = 0.0005

const pctOf = (f: number) => {
  // Rounded first, so float noise (0.0999…) never reads as "0.10%"; trailing zeros go.
  const x = Math.round(Math.abs(f) * 1e6) / 1e4
  const s = x < 0.1 ? x.toFixed(2) : x < 10 ? x.toFixed(1) : x.toFixed(0)
  return `${s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s}%`
}

export function heldWords(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  if (s < 90) return `${s} second${s === 1 ? '' : 's'}`
  const m = Math.round(s / 60)
  if (m < 90) return `${m} minute${m === 1 ? '' : 's'}`
  const h = Math.round(m / 60)
  return `${h} hour${h === 1 ? '' : 's'}`
}

export function outWords(how: How): string {
  return how === 'stop' ? 'at your stop' : how === 'target' ? 'at your take profit' : how === 'liquidated' ? 'liquidated' : 'by hand'
}

export function runbackOf(o: {
  side: 'long' | 'short'
  entry: number
  exit: number
  /** ms */
  openedAt: number
  /** ms */
  closedAt: number
  how: How
  samples: Sample[]
  fmt: (p: number) => string
}): Runback {
  const { side, entry, exit, openedAt, closedAt, how, fmt } = o
  const heldMs = Math.max(0, closedAt - openedAt)
  const inside = o.samples.filter(s => s.t > openedAt && s.t < closedAt)
  const before = o.samples.filter(s => s.t <= openedAt && s.t >= openedAt - Math.max(heldMs * 0.6, 60_000))
  const dir = side === 'long' ? 1 : -1
  const inNote: RunNote = { kind: 'in', t: openedAt, p: entry, text: `In ${fmt(entry)}` }
  const outNote: RunNote = { kind: 'out', t: closedAt, p: exit, text: `Out ${fmt(exit)}, ${outWords(how)}` }
  if (inside.length < MIN_POINTS) {
    return {
      path: [],
      before,
      notes: [inNote, outNote],
      short: true,
      line: `${heldWords(heldMs)[0].toUpperCase()}${heldWords(heldMs).slice(1)}. Too short to show a path.`,
      heldMs,
    }
  }
  const path: Sample[] = [{ t: openedAt, p: entry }, ...inside, { t: closedAt, p: exit }]
  // The worst point: the furthest price went against your side while you were in.
  let worst = path[0]
  for (const s of path) if ((s.p - worst.p) * dir < 0) worst = s
  const against = ((entry - worst.p) * dir) / entry
  const end = ((exit - entry) * dir) / entry
  const notes: RunNote[] = [inNote]
  let line: string
  if (against < BARELY) {
    line = end > BARELY ? `It never went against you. Out ${pctOf(end)} up, ${outWords(how)}.` : `Price barely moved in ${heldWords(heldMs)}. Out ${outWords(how)}.`
  } else {
    const held = how === 'hand' && worst.t < closedAt - 1500 && end > -against + BARELY
    notes.push({ kind: 'worst', t: worst.t, p: worst.p, text: held ? `−${pctOf(against)}, you held` : `−${pctOf(against)} at worst` })
    line = how === 'stop' ? `It went ${pctOf(against)} against you and your stop closed it.` : held ? `It went ${pctOf(against)} against you, you held, and you closed it ${end >= 0 ? `${pctOf(end)} up` : `${pctOf(end)} down`}.` : `${pctOf(against)} against you at worst, then out ${outWords(how)}.`
  }
  notes.push(outNote)
  return { path, before, notes, short: false, line, heldMs }
}

/**
 * The move a trade needed before it made anything: both fees as a share of its size. "SOL had to rise 0.08%
 * before you made anything."
 */
export function breakEven(o: { side: 'long' | 'short'; symbol: string; size: number; fees: number }): { pct: number; line: string } {
  const f = o.size > 0 ? o.fees / o.size : 0
  return { pct: f, line: `${o.symbol} had to ${o.side === 'long' ? 'rise' : 'fall'} ${pctOf(f)} before you made anything.` }
}

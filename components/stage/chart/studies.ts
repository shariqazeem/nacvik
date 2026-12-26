import type { OwnOf } from '@/lib/agent/own'
import { OwnLine, type Row } from '@/lib/agent/ownline'
import { typical } from '@/lib/agent/ownread'
import type { Candle } from '@/lib/markets/types'
import type { View } from './camera'
import { lengthsOf, STUDIES, type Piece, type Study, type StudyKind } from './kinds'
import { clamp, decimals, priceWords } from './scale'
import { Spring } from './spring'
import type { Box } from './types'

/**
 * What you put on the chart: averages and bands over the candles, and strips under them. What each comes to at a candle,
 * and the room it takes. How it's painted is in overlay.ts: there's no canvas in here.
 */

/** 1,240,000 as `1.24M`. */
function shortly(x: number): string {
  const [by, unit] = x >= 1e9 ? [1e9, 'B'] : x >= 1e6 ? [1e6, 'M'] : x >= 1e4 ? [1e3, 'K'] : [1, '']
  const y = x / by
  return `${y.toFixed(y >= 100 ? 0 : y >= 10 ? 1 : 2)}${unit}`
}
/** A value as it's written beside the price it belongs to. MACD counts in dollars of it: one figure more than the price has. */
export function valueWords(kind: StudyKind, x: number, price: number): string {
  if (kind === 'volume') return shortly(x)
  if (kind === 'macd') return `${x < 0 ? '−' : ''}${price < 0.001 ? priceWords(Math.abs(x)) : Math.abs(x).toFixed(decimals(price) + 1)}`
  if (kind === 'atr') return `${x.toFixed(2)}%`
  return STUDIES[kind].strip ? x.toFixed(1) : priceWords(x)
}

const DAY = 86_400_000
const QUARTER = 900_000
/** Ichimoku's cloud stands this many candles ahead of the ones it's made of, as in lib/agent/ownread.ts. */
export const AHEAD = 25

/** One of its lines. `at`: what it comes to at a candle. `tip`: the newest one, on its way there while the price moves. */
export type Drawn = Piece & { at: Row; tip: Spring; ts: number }
/** `x`: where its name stands, in pixels from the first one. */
export type On = { s: Study; a: Spring; x: Spring; pieces: Drawn[] }
/** A strip under the candles. Those of one kind share theirs: RSI 7 and RSI 14 are read on one scale. */
export type Strip = {
  kind: StudyKind
  a: Spring
  /** Its top edge, counted up from the chart's floor, and how high it is, in pixels. */
  up: Spring
  h: Spring
  /** What stands at its bottom and at its top. */
  lo: Spring
  hi: Spring
}
/** Where a strip is on the frame that's painted. */
export type Lies = { strip: Strip; top: number; h: number; y: (x: number) => number; value: (y: number) => number }

export class Studies {
  /** In the order you put them on. */
  readonly on = new Map<string, On>()
  private readonly strips = new Map<StudyKind, Strip>()
  /** Where the names are on the frame that's painted, for a tap. */
  readonly names = new Map<string, Box>()
  private readonly own = new OwnLine()
  /** The day's 15-minute candles: your agent has VWAP and yesterday from them, on any size of candle. */
  private readonly fine = new OwnLine()
  private tf = 3_600_000
  private had: readonly Study[] = []

  // ================================================================ which

  take(list: readonly Study[], atOnce: boolean) {
    if (!list.length) this.names.clear()
    if (list === this.had) return
    this.had = list
    const named = new Set<string>()
    for (const s of list) {
      named.add(s.id)
      let q = this.on.get(s.id)
      if (!q) this.on.set(s.id, (q = { s, a: new Spring(atOnce ? 1 : 0, 13, 0.004), x: new Spring(NaN, 11, 0.05), pieces: this.piecesOf(s) }))
      else if (q.s !== s) Object.assign(q, { s, pieces: this.piecesOf(s) })
      q.a.go(1)
      // They stand in the order of the list, also one that was on its way out.
      this.on.delete(s.id)
      this.on.set(s.id, q)
    }
    for (const [id, q] of this.on) if (!named.has(id)) atOnce ? this.on.delete(id) : q.a.go(0)
    const kinds = new Set(list.map(s => s.kind).filter(k => STUDIES[k].strip))
    for (const kind of kinds) {
      let q = this.strips.get(kind)
      if (!q) this.strips.set(kind, (q = { kind, a: new Spring(atOnce ? 1 : 0, 9, 0.004), up: new Spring(NaN, 6.5, 0.05), h: new Spring(NaN, 6.5, 0.05), lo: new Spring(NaN, 9, 1e-9), hi: new Spring(NaN, 9, 1e-9) }))
      q.a.go(1)
      this.strips.delete(kind)
      this.strips.set(kind, q)
    }
    for (const [kind, q] of this.strips) if (!kinds.has(kind)) atOnce ? this.strips.delete(kind) : q.a.go(0)
  }
  private piecesOf(s: Study): Drawn[] {
    const { n, k } = lengthsOf(s)
    return STUDIES[s.kind].pieces.map(p => ({ ...p, at: p.of === 'vwap' || p.as === 'steps' ? this.byDay(p.of) : this.own.row(p.of, p.n ?? n, k), tip: new Spring(NaN, 20, 1e-9), ts: 0 }))
  }
  /** So many candles before the first one you see are needed for what's on it. */
  get reach(): number {
    let most = 0
    for (const { s, a } of this.on.values()) if (a.to) most = Math.max(most, (lengthsOf(s).n ?? 1) * (STUDIES[s.kind].back ?? 1))
    return Math.min(600, most)
  }

  // ================================================================ what they come to

  feed(cs: Candle[], tf: number, quarters: Candle[] | null | undefined) {
    if (tf !== this.tf) this.fresh()
    this.tf = tf
    this.own.take(cs)
    if (quarters && quarters !== this.fine.cs) {
      this.fine.take(quarters)
      this.sums.clear()
    }
  }
  /** Another market, or another size of candle: nothing glides there from what was. */
  private fresh() {
    for (const q of this.strips.values()) q.lo.set(NaN)
    for (const q of this.on.values()) for (const p of q.pieces) p.ts = 0
  }
  clear() {
    this.names.clear()
    this.own.take([])
    this.fine.take([])
    this.sums.clear()
    this.fresh()
  }

  /** What belongs to a day, on any size of candle. VWAP begins again with every day, so on a day's own candles there's nothing to draw. */
  private byDay(of: OwnOf): Row {
    const back = of === 'vwap' ? 0 : DAY
    return i => {
      const { tf, own, fine } = this
      const c = own.cs[i]
      if (!c || (!back && tf >= DAY)) return null
      const mine = tf <= QUARTER ? own.row(of)(i) : null
      if (mine != null) return mine
      if (!back && tf < QUARTER) return this.sinceMidnight(i)
      const q = fine.cs
      if (tf < DAY && q.length && q[0].ts <= Math.floor(c.ts / DAY) * DAY - back) {
        // The last of them that began inside this candle, or the one this candle is in.
        let [a, b] = [0, q.length]
        while (a < b) {
          const m = (a + b) >> 1
          if (q[m].ts < c.ts + tf) a = m + 1
          else b = m
        }
        if (a > 0 && q[a - 1].ts > c.ts - Math.max(tf, QUARTER)) return fine.row(of)(a - 1)
      }
      return own.row(of)(i)
    }
  }
  /** VWAP on candles too short to reach back to midnight: the day's quarters of an hour before this one, and this one's own candles. */
  private sinceMidnight(i: number): number | null {
    const { cs } = this.own
    const from = Math.floor(cs[i].ts / QUARTER) * QUARTER
    let [pv, v] = [0, 0]
    let j = i
    for (; j >= 0 && cs[j].ts >= from; j--) {
      pv += cs[j].v * typical(cs[j])
      v += cs[j].v
    }
    const before = cs[j + 1].ts === from ? this.quartersTo(from) : null
    return before && v + before[1] > 0 ? (pv + before[0]) / (v + before[1]) : null
  }
  private readonly sums = new Map<number, [pv: number, v: number] | null>()
  /** What was traded from midnight to `t`, by its quarters. null when they aren't all here. */
  private quartersTo(t: number): [pv: number, v: number] | null {
    if (t % DAY === 0) return [0, 0]
    const had = this.sums.get(t)
    if (had !== undefined) return had
    const { cs } = this.fine
    let k = cs.length - 1
    while (k >= 0 && cs[k].ts > t - QUARTER) k--
    const before = cs[k]?.ts === t - QUARTER ? this.quartersTo(t - QUARTER) : null
    const sum: [number, number] | null = before && [before[0] + cs[k].v * typical(cs[k]), before[1] + cs[k].v]
    this.sums.set(t, sum)
    return sum
  }
  /** Where the cloud at candle i runs. It goes on past the newest one. */
  cloud(i: number): { fast: number; slow: number } | null {
    const j = i - AHEAD
    const [a, b, hi, lo] = [this.own.row('conversion-line')(j), this.own.row('base-line')(j), this.own.row('highest', 52)(j), this.own.row('lowest', 52)(j)]
    return a == null || b == null || hi == null || lo == null ? null : { fast: (a + b) / 2, slow: (hi + lo) / 2 }
  }
  /** The least and the most of every line on the price, between two places: the chart makes room for those that aren't far. */
  beside(from: number, to: number): number[] {
    const out: number[] = []
    for (const { s, a, pieces } of this.on.values()) {
      if (!a.to || STUDIES[s.kind].strip) continue
      for (const p of pieces) out.push(...this.spanOf(p, from, to))
    }
    return out
  }
  private spanOf(p: Drawn, from: number, to: number): [] | [lo: number, hi: number] {
    let [lo, hi] = [Infinity, -Infinity]
    for (let i = Math.max(0, Math.floor(from)); i < Math.min(this.own.cs.length, Math.ceil(to)); i++) {
      const x = p.at(i)
      if (x == null) continue
      if (x < lo) lo = x
      if (x > hi) hi = x
    }
    return hi >= lo ? [lo, hi] : []
  }

  // ================================================================ the strips

  /** Where they go under a chart this high, and how much of it they take. The candles keep the larger part, so on a low chart the last ones wait. */
  settle(high: number, phone: boolean): number {
    const all = [...this.strips.values()].filter(q => q.a.to)
    const gap = phone ? 13 : 20
    const partOf = (q: Strip) => STUDIES[q.kind].strip!.high ?? 1
    const least = Math.max(phone ? 116 : 172, high * 0.46)
    let one = 0
    const there = all.slice()
    for (; there.length; there.pop()) {
      const parts = there.reduce((sum, q) => sum + partOf(q), 0)
      one = Math.min(phone ? 60 : clamp(high * 0.155, 52, 92), (high - least - gap * there.length) / parts)
      if (one >= 26) break
    }
    let up = 0
    for (const q of all.reverse()) {
      const h = there.includes(q) ? one * partOf(q) : 0
      up += h
      for (const [s, to] of [[q.up, up], [q.h, h]] as const) Number.isNaN(s.x) ? s.set(to) : s.go(to)
      if (h) up += gap
    }
    return up
  }
  /** The strips on this frame, from the top. `floor`: the bottom of the chart. */
  lie(floor: number): Lies[] {
    const out: Lies[] = []
    for (const strip of this.strips.values()) {
      const [h, lo, hi] = [strip.h.x, strip.lo.x, strip.hi.x]
      if (!(h > 8) || !(hi > lo)) continue
      const top = floor - strip.up.x
      out.push({ strip, top, h, y: x => top + h - ((x - lo) / (hi - lo)) * h, value: y => lo + ((top + h - y) / h) * (hi - lo) })
    }
    return out
  }
  /** Each strip's scale: what's in view, and always the part you read it by. */
  private see(from: number, to: number) {
    for (const strip of this.strips.values()) {
      const { sees = [Infinity, -Infinity] } = STUDIES[strip.kind].strip!
      let [lo, hi]: number[] = sees
      for (const { s, a, pieces } of this.on.values()) {
        if (s.kind !== strip.kind || !a.to) continue
        for (const p of pieces) {
          const [least, most] = this.spanOf(p, from, to)
          if (least == null || most == null) continue
          lo = Math.min(lo, least)
          hi = Math.max(hi, most)
        }
      }
      if (!(hi > lo)) continue
      const more = (hi - lo) * 0.05
      if (strip.kind !== 'volume') hi += more
      if (lo !== 0) lo -= more
      strip.lo.near = strip.hi.near = (hi - lo) * 1e-3
      const now = Number.isNaN(strip.lo.x)
      now ? strip.lo.set(lo) : strip.lo.go(lo)
      now ? strip.hi.set(hi) : strip.hi.go(hi)
    }
  }

  /** dt seconds on, for what this frame shows. True while something still moves. */
  tick(dt: number, v: View): boolean {
    if (!this.on.size && !this.strips.size) return false
    let busy = false
    const step = (s: Spring) => {
      if (!Number.isNaN(s.x) && s.step(dt)) busy = true
    }
    if (v.cs.length) this.see(v.at(v.box.x), v.at(v.box.x + v.box.w))
    const last = v.cs.length - 1
    for (const [id, q] of this.on) {
      step(q.a)
      step(q.x)
      if (q.a.x === 0 && !q.a.to) this.on.delete(id)
      for (const p of q.pieces) {
        const x = last < 0 ? null : p.at(last)
        const { ts } = v.cs[last] ?? { ts: 0 }
        if (x == null) p.tip.set(NaN)
        else if (p.ts !== ts || Number.isNaN(p.tip.x)) p.tip.set(x)
        else p.tip.go(x)
        p.ts = ts
        p.tip.near = Math.abs(x ?? 0) * 1e-6 + 1e-12
        step(p.tip)
      }
    }
    for (const [kind, q] of this.strips) {
      for (const s of [q.a, q.up, q.h, q.lo, q.hi]) step(s)
      if (q.a.x === 0 && !q.a.to) this.strips.delete(kind)
    }
    return busy
  }
}

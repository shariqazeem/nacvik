import type { View } from './camera'
import type { Label } from './column'
import { across, measures, roomFor, wide, words, type Pen } from './paint'
import { clamp, priceWords, smooth } from './scale'
import { AHEAD, valueWords, type Drawn, type Lies, type On, type Studies } from './studies'
import { lengthsOf, STUDIES, studyName, type Study } from './kinds'
import type { Look } from './types'

/** How what you put on the chart is painted: fills behind the candles, lines over them, strips under them, and the names. */

export type Over = {
  p: Pen
  dark: boolean
  v: View
  st: Studies
  /** The strips on this frame. */
  lies: Lies[]
  /** Where lines end, how much of the scales is there, and how far another market has faded in. */
  xe: number
  axis: number
  fresh: number
  /** Where words start, how far down the names begin, and how far they may go: with a trade on the chart its own words stand at the end. */
  edge: number
  top: number
  names: number
  /** How much the page's words stand where the names would. */
  under: number
  /** How much of a trade is on it. */
  trade: number
  /** The live price. */
  price: number
  /** The candle that's being read, and how much. */
  read: { i: number; a: number } | null
}

type Ink = { color: string; w: number; a: number; dash?: number[] }

/**
 * What a line of it is drawn with. It's all ink, like everything of yours: an average is broader and paler the more
 * candles it takes in, so the slow one is seen to be the slow one. The fastest on the chart is in ink, whatever its
 * length: two of them never look alike. `th`: the how-manieth of its kind, and of the averages the how-fastest.
 */
function inkOf(C: Look, s: Study, as: Drawn['as'], th: number): Ink {
  if (average(s)) {
    const [color, w, a] = [[C.ink, 1.25, 1], [C.grey, 2.5, 0.7], [C.grey, 3.75, 0.48], [C.grey, 5, 0.36]][Math.min(3, th)] as [string, number, number]
    return { color, w, a, dash: s.kind === 'sma' ? [w * 3.4, w * 1.8] : undefined }
  }
  if (as === 'thin') return { color: C.grey, w: 1.1, a: 0.9, dash: [4, 3] }
  if (s.kind === 'vwap') return { color: C.ink, w: 2, a: 1, dash: [0.01, 4.4] }
  if (s.kind === 'supertrend') return { color: C.ink, w: 2, a: 1 }
  if (s.kind === 'yesterday') return { color: C.ink, w: 1, a: 0.75, dash: [6, 4] }
  if (STUDIES[s.kind].strip) return th ? { color: C.grey, w: 1.5 + th * 0.75, a: 1 / th } : { color: C.ink, w: 1.5, a: 1 }
  return { color: C.grey, w: 1.25, a: 1 }
}
const average = (s: Study) => s.kind === 'ema' || s.kind === 'sma'
/** How many of its kind came before it; of the averages, both kinds together, how many are faster. */
const thOf = (st: Studies, q: On) => {
  const on = [...st.on.values()].filter(o => (o.a.to || o === q) && (average(q.s) ? average(o.s) : o.s.kind === q.s.kind))
  return (average(q.s) ? on.sort((a, b) => (lengthsOf(a.s).n ?? 0) - (lengthsOf(b.s).n ?? 0)) : on).indexOf(q)
}

const see = (color: string, a: number) => (/^#[0-9a-f]{6}$/i.test(color) ? `${color}${Math.round(clamp(a) * 255).toString(16).padStart(2, '0')}` : color)
/** A colour that's there as much as the candles are: it comes in at the left, and goes out under the prices. */
function faded({ p, v, xe, axis }: Over, color: string): CanvasGradient {
  const { x, w } = v.box
  const g = p.g.createLinearGradient(x, 0, x + w, 0)
  const stop = (at: number, a: number) => g.addColorStop(clamp((at - x) / w), see(color, a))
  stop(x, 0)
  stop(x + Math.min(p.phone ? 60 : 130, w * 0.25), 1)
  stop(xe - 30, 1)
  stop(xe - 16, 1 - clamp(axis) / 2)
  stop(xe - 2, 1 - clamp(axis))
  return g
}

/** From the first candle that shows to the last. */
const shown = ({ v, xe }: Over): [from: number, to: number] => [Math.max(0, Math.floor(v.at(v.box.x)) - 1), Math.min(v.cs.length - 1, Math.ceil(v.at(xe)) + 1)]
const valueAt = (o: Over, d: Drawn, i: number) => (i === o.v.cs.length - 1 && !Number.isNaN(d.tip.x) ? d.tip.x : d.at(i))

/** Its line through the middle of every candle, as a path. `side`: where that changes, it begins again somewhere else. */
function trace(o: Over, d: Drawn, y: (x: number) => number, side?: (i: number, x: number) => boolean) {
  const { g } = o.p
  const [from, to] = shown(o)
  let on = false
  let was: boolean | undefined
  g.beginPath()
  for (let i = from; i <= to; i++) {
    const x = valueAt(o, d, i)
    if (x == null) {
      on = false
      continue
    }
    const is = side?.(i, x)
    if (is !== was) on = false
    was = is
    on ? g.lineTo(o.v.x(i + 0.5), y(x)) : g.moveTo(o.v.x(i + 0.5), y(x))
    on = true
  }
}
/** Strokes the path that was just made. `halo`: paper on both sides, so it stands off the candles. */
function stroke(o: Over, ink: Ink, a: number, halo = 0) {
  const { g, look } = o.p
  if (a <= 0.004) return
  g.lineJoin = g.lineCap = 'round'
  g.globalAlpha = a
  if (halo) {
    g.strokeStyle = faded(o, look.paper)
    g.lineWidth = ink.w + halo
    g.stroke()
  }
  if (ink.dash) g.setLineDash(ink.dash)
  if (ink.dash && ink.dash[0] > 1) g.lineCap = 'butt'
  g.globalAlpha = a * ink.a
  g.strokeStyle = faded(o, ink.color)
  g.lineWidth = ink.w
  g.stroke()
  g.setLineDash([])
  g.lineCap = 'butt'
  g.globalAlpha = 1
}
const fill = (o: Over, color: string, a: number) => {
  const { g } = o.p
  if (a <= 0.004) return
  g.globalAlpha = a
  g.fillStyle = faded(o, color)
  g.fill()
  g.globalAlpha = 1
}

/** What lies behind the candles: the inside of a band, and the cloud. */
export function behind(o: Over) {
  const { p, v, st } = o
  const { g, look: C } = p
  const night = o.dark ? 1.6 : 1
  for (const q of st.on.values()) {
    const a = q.a.x * o.axis * o.fresh
    if (a <= 0.004) continue
    if (q.s.kind === 'bollinger' || q.s.kind === 'range') {
      const [low, high] = q.pieces.filter(d => d.as === 'line')
      const [from, to] = shown(o)
      g.beginPath()
      let on = false
      for (const [d, i0, i1, by] of [[high, from, to, 1], [low, to, from, -1]] as const)
        for (let i = i0; i !== i1 + by; i += by) {
          const x = valueAt(o, d, i)
          if (x == null) continue
          on ? g.lineTo(v.x(i + 0.5), v.y(x)) : g.moveTo(v.x(i + 0.5), v.y(x))
          on = true
        }
      g.closePath()
      fill(o, C.ink, a * (q.s.kind === 'range' ? 0.025 : 0.04) * night)
    }
    if (q.s.kind === 'ichimoku') cloud(o, a * night)
  }
}
/** Ichimoku's cloud, from its older edge to 25 candles past the newest one. Up is the light part and down is the dark one, as with the candles. */
function cloud(o: Over, a: number) {
  const { p, v, st } = o
  const { g, look: C } = p
  const from = Math.max(0, Math.floor(v.at(v.box.x)) - 1)
  const to = Math.min(v.cs.length - 1 + AHEAD, Math.ceil(v.at(o.xe)) + 1)
  let run: { x: number; f: number; s: number }[] = []
  const paint = (up: boolean) => {
    if (run.length > 1) {
      g.beginPath()
      run.forEach((q, i) => (i ? g.lineTo(q.x, q.f) : g.moveTo(q.x, q.f)))
      for (const q of [...run].reverse()) g.lineTo(q.x, q.s)
      g.closePath()
      fill(o, C.ink, a * (up ? 0.035 : 0.11))
    }
    run = []
  }
  const edges = [new Path2D(), new Path2D()]
  let was: { x: number; f: number; s: number } | null = null
  for (let i = from; i <= to; i++) {
    const c = st.cloud(i)
    if (!c) {
      if (was) paint(was.f <= was.s)
      was = null
      continue
    }
    const now = { x: v.x(i + 0.5), f: v.y(c.fast), s: v.y(c.slow) }
    edges.forEach((e, k) => (was ? e.lineTo(now.x, k ? now.s : now.f) : e.moveTo(now.x, k ? now.s : now.f)))
    if (was && was.f <= was.s !== now.f <= now.s) {
      // Where its two edges cross, one part ends and the other begins.
      const [d0, d1] = [was.s - was.f, now.s - now.f]
      const k = d0 / (d0 - d1)
      const at = { x: was.x + (now.x - was.x) * k, f: was.f + (now.f - was.f) * k, s: was.f + (now.f - was.f) * k }
      run.push(at)
      paint(was.f <= was.s)
      run.push(at)
    }
    run.push(now)
    was = now
  }
  if (was) paint(was.f <= was.s)
  g.globalAlpha = Math.min(1, a) * 0.45
  g.strokeStyle = faded(o, C.grey)
  g.lineWidth = 1
  for (const e of edges) g.stroke(e)
  g.globalAlpha = 1
}

/** The lines on the price, over the candles. */
export function overlaid(o: Over) {
  const { p, v, st } = o
  const { look: C, g } = p
  const { cs } = v
  // The broad pale ones lie under the thin dark ones.
  const list = [...st.on.values()].filter(q => !STUDIES[q.s.kind].strip).map(q => ({ q, th: Math.max(0, thOf(st, q)), wide: inkOf(C, q.s, 'line', Math.max(0, thOf(st, q))).w }))
  for (const { q, th } of list.sort((a, b) => b.wide - a.wide)) {
    const a = q.a.x * o.axis * o.fresh
    if (a <= 0.004) continue
    for (const d of q.pieces) {
      const ink = inkOf(C, q.s, d.as, th)
      if (d.as === 'steps') {
        // As far as its day goes, and today's on to its number.
        const [from, to] = shown(o)
        g.beginPath()
        for (let i = from; i <= to; ) {
          const x = d.at(i)
          let j = i + 1
          while (j <= to && d.at(j) === x) j++
          if (x != null) {
            g.moveTo(v.x(i), v.y(x))
            g.lineTo(j > cs.length - 1 ? o.xe : v.x(j), v.y(x))
          }
          i = j
        }
        stroke(o, ink, a)
        continue
      }
      trace(o, d, x => v.y(x), q.s.kind === 'supertrend' ? (i, x) => cs[i].c >= x : undefined)
      stroke(o, ink, a, ink.a < 1 ? 0 : 1.75)
    }
  }
}

/** The strips under the candles, each on a scale of its own. */
export function strips(o: Over) {
  const { p, v, st } = o
  const { g, look: C, dpr } = p
  const { box, cs } = v
  const { body } = measures(v.step, dpr)
  const first = box.x + (p.phone ? 16 : 24)
  for (const l of o.lies) {
    const { kind } = l.strip
    const spec = STUDIES[kind].strip!
    const on = o.axis * o.fresh * clamp(l.h / 20)
    const all = l.strip.a.x * on
    if (all <= 0.004) continue
    g.save()
    g.beginPath()
    g.rect(box.x, l.top - 3, o.xe - box.x, l.h + 6)
    g.clip()
    for (const x of spec.guides ?? []) {
      const y = l.y(x)
      if (y > l.top - 2 && y < l.top + l.h + 2) across(p, first, o.xe, y, C.line, 1, all)
    }
    const [from, to] = shown(o)
    for (const q of st.on.values()) {
      if (q.s.kind !== kind) continue
      const a = q.a.x * on
      if (a <= 0.004) continue
      const th = Math.max(0, thOf(st, q))
      for (const d of q.pieces) {
        const ink = inkOf(C, q.s, d.as, th)
        if (d.as === 'bars') {
          const zero = l.y(0)
          const near = nearness(o)
          for (let i = from; i <= to; i++) {
            const x = valueAt(o, d, i)
            if (x == null) continue
            const mid = v.x(i + 0.5)
            const y = l.y(x)
            // A candle that went up is a light column, one that went down a dark one. With MACD it's a gap that opens or closes.
            const up = kind === 'volume' ? cs[i].c >= cs[i].o : Math.abs(x) >= Math.abs(d.at(i - 1) ?? 0)
            const left = Math.round(mid * dpr - body / 2) / dpr
            const [y0, y1] = [Math.round(Math.min(y, zero) * dpr) / dpr, Math.round(Math.max(y, zero) * dpr) / dpr]
            g.globalAlpha = a * near(mid)
            g.fillStyle = up ? C.faint : C.grey
            g.fillRect(left, y0, body / dpr, Math.max(1 / dpr, y1 - y0))
          }
          g.globalAlpha = 1
          continue
        }
        const guides = spec.guides ?? []
        if (d.as === 'line' && guides.length === 2) {
          // What's past a guide is filled up to it: that's where you look.
          for (const [k, x] of [[1, guides[1]], [-1, guides[0]]] as const) {
            g.save()
            g.beginPath()
            const y = l.y(x)
            k > 0 ? g.rect(box.x, l.top - 3, o.xe - box.x, y - l.top + 3) : g.rect(box.x, y, o.xe - box.x, l.top + l.h + 3 - y)
            g.clip()
            trace(o, d, l.y)
            g.lineTo(v.x(to + 0.5), y)
            g.lineTo(v.x(from + 0.5), y)
            g.closePath()
            fill(o, ink.color, a * (th ? 0.08 : 0.14))
            g.restore()
          }
        }
        trace(o, d, l.y)
        stroke(o, ink, a)
      }
    }
    g.restore()
  }
}
const nearness = ({ p, v, xe, axis }: Over) => {
  const soft = Math.min(p.phone ? 60 : 130, v.box.w * 0.25)
  return (x: number) => clamp((x - v.box.x) / soft) * (1 - clamp(axis) * smooth((x - xe + 30) / 28))
}

/**
 * The numbers beside the chart: where a strip's lines are now, its guides, and yesterday's prices, which run on to theirs.
 * What an average comes to stands with its name: here the prices are the ones you read the candles by.
 */
export function numbers(o: Over): Label[] {
  const { p, v, st } = o
  const { look: C } = p
  const out: Label[] = []
  const add = (key: string, y: number, s: string, a: number, rank: number, weight = 500) => out.push({ key, y, s, color: C.grey, weight, size: 13, a, rank })
  for (const q of st.on.values()) {
    const { kind } = q.s
    const l = o.lies.find(l => l.strip.kind === kind)
    if (STUDIES[kind].strip && !l) continue
    for (const d of q.pieces) {
      if (Number.isNaN(d.tip.x) || d.as !== (l ? 'line' : 'steps')) continue
      const y = l ? l.y(d.tip.x) : v.y(d.tip.x)
      const [top, bottom] = l ? [l.top - 4, l.top + l.h + 4] : [v.box.y - 8, v.box.y + v.box.h + 8]
      if (y < top || y > bottom) continue
      add(`${q.s.id} ${d.of}`, y, valueWords(kind, d.tip.to, o.price), q.a.x * o.fresh, l ? 1 : 1.5)
    }
  }
  for (const l of o.lies) for (const x of STUDIES[l.strip.kind].strip!.guides ?? []) if (x) add(`${l.strip.kind} guide ${x}`, l.y(x), String(x), l.strip.a.x * o.fresh * clamp(l.h / 20), 2, 450)
  return out
}

/** Their names: over the candles for what's on the price, and in a strip's corner for what's in it. */
export function named(o: Over) {
  const { p, v, st, read } = o
  const { look: C, phone } = p
  const { box } = v
  st.names.clear()
  const last = v.cs.length - 1
  const x0 = box.x + o.edge
  const size = phone ? 12.5 : 13
  const rows = new Map<string, { x: number; y: number }>()
  const low = Math.max(o.trade * (1 - smooth((box.h - 104) / 16)), o.under)
  for (const q of st.on.values()) {
    const { kind } = q.s
    // A strip there's no room for: its name and what it comes to stand over the candles, so nothing you put on is lost.
    // With a trade there what that says comes first: these go, and on a very low chart so do the names of the lines.
    const l = STUDIES[kind].strip && o.lies.find(l => l.strip.kind === kind)
    const bare = STUDIES[kind].strip && !l
    const gone = l ? 0 : bare ? Math.max(o.trade, o.under) : low
    if (gone > 0.99) continue
    const row = l ? kind : 'price'
    const at = rows.get(row) ?? { x: x0, y: l ? l.top + (phone ? 6 : 7) : o.top }
    const name = studyName(q.s)
    const i = read && read.a > 0.5 ? read.i : last
    // The one you read, as it is now or at the candle under the crosshair. Of a band, both its edges.
    const main = q.pieces[q.pieces.length - 1]
    const value = !phone || (read && read.a > 0.5) || l || bare ? comesTo(q, i, i === last, o.price) : ''
    // Alone in its strip, nobody has to be told which line it is.
    const mark = bare || (l && main.as === 'line' && alone(st, q)) ? 0 : 21
    const w = mark + wide(p, name, size, 600) + (value ? 6 + roomFor(p, value, size, 450) : 0)
    if (!l && at.x > x0 && at.x + w > o.names) {
      at.x = x0
      at.y += phone ? 17 : 18
    }
    if (Number.isNaN(q.x.x)) q.x.set(at.x - x0)
    else if (q.a.to) q.x.go(at.x - x0)
    const a = q.a.x * o.axis * o.fresh * (l ? clamp((l.h - 12) / 14) : 1 - gone)
    const left = x0 + q.x.x
    if (a > 0.004) {
      if (mark && main.as === 'bars') {
        for (const [k, h] of [6, 10, 7.5].entries()) across(p, left + 1 + k * 4.5, left + 4 + k * 4.5, at.y + 5 - h / 2, k === 1 ? C.grey : C.faint, h, a)
      } else if (mark) sample(p, left, left + 14, at.y, inkOf(C, q.s, main.as, Math.max(0, thOf(st, q))), a)
      words(p, name, left + mark, at.y, { size, weight: 600, color: C.ink, a, halo: 5 })
      if (value) words(p, value, left + mark + wide(p, name, size, 600) + 6, at.y, { size, weight: 450, color: C.grey, a, halo: 5 })
    }
    if (q.a.to && gone < 0.5) st.names.set(q.s.id, { x: left - 6, y: at.y - 11, w: w + 12, h: 22 })
    if (q.a.to) rows.set(row, { x: at.x + w + (phone ? 14 : 20), y: at.y })
  }
}
const alone = (st: Studies, q: On) => [...st.on.values()].every(o => o === q || o.s.kind !== q.s.kind || !o.a.to)
/** What it says beside its name. The cloud is looked at, not read. */
function comesTo(q: On, i: number, newest: boolean, price: number): string {
  const { kind } = q.s
  if (kind === 'ichimoku') return ''
  const of = (d: Drawn) => (newest && !Number.isNaN(d.tip.x) ? d.tip.to : d.at(i))
  const main = q.pieces.filter(d => d.as !== 'thin')
  if (!STUDIES[kind].strip && main.length === 2) {
    const [low, high] = main.map(of)
    return low == null || high == null ? '' : `${valueWords(kind, low, price)}–${valueWords(kind, high, price)}`
  }
  const x = of(main[main.length - 1])
  // A candle that has only just begun: how much is traded in it isn't known yet.
  if (kind === 'volume' && newest && !x) return valueWords(kind, main[0].at(i - 1) ?? 0, price)
  return x == null ? '' : valueWords(kind, x, price)
}
function sample(p: Pen, x0: number, x1: number, y: number, ink: Ink, a: number) {
  const { g } = p
  g.lineCap = ink.dash && ink.dash[0] <= 1 ? 'round' : 'butt'
  for (const [color, w, k] of [[p.look.paper, ink.w + 4, a], [ink.color, ink.w, a * ink.a]] as const) {
    g.globalAlpha = k
    g.strokeStyle = color
    g.lineWidth = w
    g.setLineDash(color === ink.color && ink.dash ? ink.dash : [])
    g.beginPath()
    g.moveTo(x0, y)
    g.lineTo(x1, y)
    g.stroke()
  }
  g.setLineDash([])
  g.lineCap = 'butt'
  g.globalAlpha = 1
}

/** What the crosshair's height is worth: a price, or a strip's own value. Nothing between two of them. */
export function heightWords(o: { v: View; lies: Lies[]; price: number }, y: number): string {
  const { box } = o.v
  if (y <= box.y + box.h + 8) return priceWords(o.v.price(y))
  const l = o.lies.find(l => y > l.top - 6 && y < l.top + l.h + 6)
  return l ? valueWords(l.strip.kind, l.value(y), o.price) : ''
}

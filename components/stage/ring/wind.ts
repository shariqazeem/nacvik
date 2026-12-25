import { clamp, mix, smooth } from '../chart/scale'

/**
 * How a trade becomes a loop of the ring. Only sums: no canvas, no page.
 *
 * A tube is S points, four numbers each: x to the right, y down and z towards you, in pixels of the page, and how much
 * light falls on it there.
 */

/** Points along a tube. */
export const S = 121
export type Tube = Float32Array
export const tube = (): Tube => new Float32Array(S * 4)
export type Points = [x: number, y: number][]

const { PI } = Math
const TAU = PI * 2
/** Any whole number to one between 0 and 1, the same every time: what makes one loop lie a little differently from the next. */
export const hash = (n: number) => {
  const x = Math.sin(n * 127.1 + 11.7) * 43758.5453
  return x - Math.floor(x)
}

/** The ring as it stands in one frame. */
export type RingAt = {
  /** Its middle and its radius. */
  x: number
  y: number
  R: number
  /** How far it leans back, and how far it has turned. */
  tilt: number
  spin: number
  /** 1 is a slack coil, 0 is pulled tight. */
  loose: number
  /** Half the width of one wire, and of the whole bundle. */
  wire: number
  thick: number
  /** So many wires have room in it. */
  most: number
  /** How far it reaches from its middle, and how far one slack loop may. */
  out: number
  reach: number
}

/** The ring's measures at a radius. Its wires stay thick enough to see, so a small ring has fewer of them. `n`: its loops. */
export function measure(R: number, n: number, loose: number) {
  const wire = 1 + R * 0.0061
  const most = R * 0.36
  const thick = wire * (1.07 * Math.sqrt(Math.min(n, most) + 0.35) + 1)
  const l = loose * smooth((R - 12) / 70)
  return { wire, most, thick, loose: l, out: R * (1 + 0.1 * l) + thick, reach: R * (1 + 0.244 * l) + thick }
}

/** It's wire: it bends, it doesn't fold. */
const soft = (a: Float32Array) =>
  a.map((_, i) => {
    let sum = 0
    let n = 0
    for (let j = Math.max(0, i - 7); j <= Math.min(S - 1, i + 7); j++) {
      sum += a[j]
      n++
    }
    return sum / n
  })

/** A trade as it went (lib/agent/path.ts: 0 where it opened, −1 at its stop), in S points. */
export function bend(path: number[]): Float32Array {
  const out = new Float32Array(S)
  const n = path.length - 1
  if (n < 1) return out
  for (let i = 0; i < S; i++) {
    const f = (i / (S - 1)) * n
    const k = Math.min(n - 1, Math.floor(f))
    out[i] = mix(path[k], path[k + 1], f - k)
  }
  return soft(soft(out))
}

/** No ring has room for more loops than this, and its face is looked at in so many parts, from three sides: at the ring's foot, its left and its top. */
const DRAWN = 96
const PARTS = 7
const SIDES = [-0.26, 0, 0.26]
/**
 * Where loops lie in the bundle: 0 is the hoop they're wound on, higher is further out. A small ring only draws the first
 * ones, so there's one of yours in every few, from the middle out (or one of its own in every few of yours). Which one of
 * those few: the one that keeps what you see of the bundle nearest to its share, all of it and each part of it, with less
 * of yours at its two edges. So at every size the ring is the agent's from afar, with a few lines of yours in it: never
 * half of it, never one band and never none.
 */
export function lanes(yours: number, its: number): { you: number[]; agent: number[] } {
  const n = yours + its
  const few = Math.min(yours, its)
  const every = n / Math.max(1, few)
  const want = 0.15 + (0.7 * few) / Math.max(1, n)
  const edge = yours <= its ? want * 0.7 : 1 - (1 - want) * 0.7
  const heart = (want * PARTS - 2 * edge) / (PARTS - 2)
  const top = Math.min(n, DRAWN)
  // What each one covers when it's laid. A place on the bundle's face is an eighth of a wire.
  const half = Math.ceil(4.3 * Math.sqrt(top + 1)) + 8
  const wide = 2 * half + 1
  const high = new Float32Array(SIDES.length * wide).fill(-Infinity)
  const covers = Array.from({ length: top }, (_, i) => {
    const rho = 1.07 * Math.sqrt(i + 1.35)
    const list: number[] = []
    SIDES.forEach((turn, side) => {
      const x = rho * Math.cos((i + 1) * 2.399963 + turn)
      const y = rho * Math.sin((i + 1) * 2.399963 + turn)
      for (let s = Math.ceil((x - 1) * 4); s < (x + 1) * 4; s++) {
        const z = y + Math.sqrt(1 - (s / 4 - x) ** 2)
        const at = side * wide + half + s
        if (z <= high[at]) continue
        high[at] = z
        list.push(at)
      }
    })
    return list
  })
  // Who's on top at each place: 1 the many, 2 the few.
  const lay = (face: Uint8Array, i: number, who: 1 | 2) => covers[i].forEach(at => (face[at] = who))
  const off = (face: Uint8Array) => {
    let all = 0
    let mine = 0
    let sum = 0
    for (let side = 0; side < SIDES.length; side++) {
      let a = side * wide
      let b = a + wide
      while (a < b && !face[a]) a++
      while (b > a && !face[b - 1]) b--
      for (let p = 0; p < PARTS; p++) {
        let seen = 0
        let rare = 0
        for (let at = a + Math.floor((p * (b - a)) / PARTS); at < a + Math.floor(((p + 1) * (b - a)) / PARTS); at++) {
          if (face[at]) seen++
          if (face[at] === 2) rare++
        }
        all += seen
        mine += rare
        if (seen) sum += Math.abs(rare / seen - (p % (PARTS - 1) ? heart : edge))
      }
    }
    return Math.abs(mine / all - want) + sum / PARTS
  }
  const face = new Uint8Array(high.length)
  const rare: number[] = []
  const rest: number[] = []
  for (let k = 0; k < Math.max(1, few); k++) {
    const from = Math.floor(k * every)
    const to = Math.floor((k + 1) * every + 1e-6)
    const end = Math.min(top, Math.round(to + every))
    let best = few ? from : -1
    let least = Infinity
    for (let i = from; few && i < Math.min(to, top); i++) {
      const f = face.slice()
      let sum = 0
      for (let m = from; m < end; m++) {
        lay(f, m, m === i ? 2 : 1)
        sum += off(f)
      }
      if (sum >= least) continue
      least = sum
      best = i
    }
    for (let m = from; m < to; m++) {
      if (m < top) lay(face, m, m === best ? 2 : 1)
      ;(m === best ? rare : rest).push(m + 1)
    }
  }
  return yours <= its ? { you: rare, agent: rest } : { you: rest, agent: rare }
}
/** Where on the ring a trade begins, in radians: 0 is its foot, ±π its top, −π/2 its left. */
export const startOf = (lane: number) => hash(lane + 83) * TAU
/** One that flies in comes from the left, over the top. */
export const comesIn = (spin: number) => -PI / 2 - 0.5 - spin

/** One loop, wound clockwise, so wire that comes from the left goes on over the top. `path`: how it bends, or null for the hoop. */
export function loop(out: Tube, lane: number, path: Float32Array | null, start: number, ring: RingAt): Tube {
  const { x: cx, y: cy, R, tilt, spin, loose, wire, thick } = ring
  const gold = lane * 2.399963
  const rho = wire * 1.07 * Math.sqrt(lane + 0.35) // packed side by side
  const a = hash(lane + 1)
  const b = hash(lane + 41)
  const c = hash(lane + 83)
  const e = hash(lane + 131)
  const grow = loose * 0.24 * (a - 0.45) * R
  const ox = loose * R * 0.085 * Math.cos(b * TAU)
  const oy = loose * R * 0.085 * Math.sin(b * TAU)
  const lean = loose * R * 0.09 * (0.4 + c)
  const high = e * TAU
  const ct = Math.cos(tilt)
  const st = Math.sin(tilt)
  // Light falls on top of the bundle.
  const light = mix(0.16 + 0.84 * smooth(0.42 + (0.62 * rho * Math.sin(gold)) / thick), 1, loose * 0.7)
  for (let k = 0; k < S; k++) {
    const q = k / (S - 1)
    const f = start + spin - q * TAU
    const edge = smooth(q / 0.14) * smooth((1 - q) / 0.14) // it closes on itself
    const went = path ? clamp(path[k], -1.2, 2.2) : 0
    const r = R + grow + rho * Math.cos(gold) + went * edge * R * (0.006 + 0.085 * loose)
    const h = rho * Math.sin(gold) + lean * (1 + Math.sin(f - high)) * 0.5
    const X = Math.sin(f) * r + ox
    const Y = Math.cos(f) * r + oy
    const o = k * 4
    out[o] = cx + X
    out[o + 1] = cy + Y * ct - h * st
    out[o + 2] = Y * st + h * ct
    out[o + 3] = light
  }
  return out
}

/** So many points on a line, evenly along it, and one on each of its corners for as long as they last. */
export function even(pts: Points, count = S): Float32Array {
  const n = pts.length
  const out = new Float32Array(count * 2)
  const put = (k: number, x: number, y: number) => {
    out[k * 2] = x
    out[k * 2 + 1] = y
  }
  if (!n) return out
  const len: number[] = []
  let L = 0
  for (let i = 1; i < n; i++) {
    len.push(Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
    L += len[i - 1]
  }
  if (n > count || n < 2) {
    for (let k = 0, i = 0, d = 0; k < count; k++) {
      const w = (L * k) / (count - 1)
      while (i < n - 2 && d + len[i] < w) d += len[i++]
      const m = clamp((w - d) / (len[i] || 1))
      const p = pts[i]
      const q = pts[i + 1] ?? p
      put(k, mix(p[0], q[0], m), mix(p[1], q[1], m))
    }
    return out
  }
  // Every stretch gets its share, and what's left goes to the longest steps.
  const parts = len.map(l => 1 + Math.floor((l / (L || 1)) * (count - n)))
  for (let left = count - 1 - parts.reduce((a, b) => a + b, 0); left > 0; left--) {
    let b = 0
    for (let i = 1; i < len.length; i++) if (len[i] / parts[i] > len[b] / parts[b]) b = i
    parts[b]++
  }
  let k = 0
  parts.forEach((m, i) => {
    for (let q = 0; q < m; q++) put(k++, mix(pts[i][0], pts[i + 1][0], q / m), mix(pts[i][1], pts[i + 1][1], q / m))
  })
  put(k, pts[n - 1][0], pts[n - 1][1])
  return out
}

/** The first part of a tube: its rest lies on its end. */
export function cutAt(t: Tube, e: number) {
  const q = Math.floor(clamp(e) * (S - 1)) * 4
  for (let z = q + 4; z < S * 4; z += 4) t.copyWithin(z, q, q + 3)
}
/** The last part of a tube, from e on. */
export function cutTo(t: Tube, e: number) {
  const q = Math.ceil(clamp(e) * (S - 1)) * 4
  for (let z = 0; z < q; z += 4) t.copyWithin(z, q, q + 3)
}

/**
 * The way a trade travels into the ring: along its own way on the chart, off its end, and round.
 * `line`: S points of x, y on the chart. `to`: its loop. `p`: 0 is still on the chart, 1 is wound. `out` may not be `to`.
 */
export function fly(out: Tube, line: Float32Array, to: Tube, p: number): Tube {
  const gap = 0.55
  const all = 1 + gap
  const L = S - 1
  const ex = line[L * 2]
  const ey = line[L * 2 + 1]
  let bx = ex - line[(L - 8) * 2]
  let by = ey - line[(L - 8) * 2 + 1]
  const bl = Math.hypot(bx, by) || 1
  bx /= bl
  by /= bl
  const lx = to[0]
  const ly = to[1]
  const lz = to[2]
  let tx = to[12] - lx
  let ty = to[13] - ly
  const tl = Math.hypot(tx, ty) || 1
  tx /= tl
  ty /= tl
  const pull = Math.hypot(lx - ex, ly - ey) * 0.45
  const c1x = ex + (bx * 0.6 + 0.4) * pull
  const c1y = ey + by * 0.35 * pull
  const c2x = lx - tx * pull
  const c2y = ly - ty * pull
  // The dot stands where it leaves the chart: there it runs under it, and comes up towards you on either side.
  const up = (o: number, z: number) => mix(2, z, smooth((Math.hypot(out[o] - ex, out[o + 1] - ey) - 9) / 20))
  for (let k = 0; k < S; k++) {
    const u = k / L + p * all
    const o = k * 4
    if (u <= 1) {
      const f = u * L
      const i = Math.min(L - 1, Math.floor(f))
      const m = f - i
      out[o] = mix(line[i * 2], line[i * 2 + 2], m)
      out[o + 1] = mix(line[i * 2 + 1], line[i * 2 + 3], m)
      out[o + 2] = up(o, 3 + 9 * smooth(p * 3))
      out[o + 3] = 1
    } else if (u < 1 + gap) {
      const t = (u - 1) / gap
      const i = 1 - t
      out[o] = i * i * i * ex + 3 * i * i * t * c1x + 3 * i * t * t * c2x + t * t * t * lx
      out[o + 1] = i * i * i * ey + 3 * i * i * t * c1y + 3 * i * t * t * c2y + t * t * t * ly
      out[o + 2] = up(o, mix(12, lz, smooth(t)) + 14 * Math.sin(PI * t))
      out[o + 3] = 1
    } else {
      const f = clamp((u - 1 - gap) * L, 0, L - 0.001)
      const i = Math.floor(f)
      const m = f - i
      const q = i * 4
      for (let z = 0; z < 4; z++) out[o + z] = mix(to[q + z], to[q + 4 + z], m)
    }
  }
  return out
}

type Curve = [number, number, number, number, number, number, number, number]
const onCurve = (c: Curve, t: number): [number, number] => {
  const i = 1 - t
  const a = i * i * i
  const b = 3 * i * i * t
  const d = 3 * i * t * t
  const e = t * t * t
  return [a * c[0] + b * c[2] + d * c[4] + e * c[6], a * c[1] + b * c[3] + d * c[5] + e * c[7]]
}

/**
 * A thread between a line on the page and the ring, pulled taut: along the line, then straight to where it touches its
 * loop, then a little way round with it.
 *
 * `line`: as few points as it needs, each of them kept. `you`: the dot, and how far round it a wire keeps. A line that
 * ends right beside it runs through it, like wire through a bead; any other goes over the top of it. `through` says which.
 * False while there's nowhere to touch.
 */
export function thread(out: Tube, line: Float32Array, to: Tube, you: { x: number; y: number; r: number } | null, through?: boolean): boolean {
  const L = S - 1
  const M = line.length / 2
  const ex = line[M * 2 - 2]
  const ey = line[M * 2 - 1]
  const round = (k: number) => (((k % L) + L) % L) * 4
  const X = (k: number) => to[round(k)]
  const Y = (k: number) => to[round(k) + 1]
  const on = (f: number, z: number) => {
    const i = Math.floor(f)
    return mix(to[round(i) + z], to[round(i + 1) + z], f - i)
  }
  /** Where wire from a point only just touches the loop. */
  const touch = (px: number, py: number): number | null => {
    const side = (k: number) => (X(k) - px) * (Y(k + 1) - Y(k - 1)) - (Y(k) - py) * (X(k + 1) - X(k - 1))
    for (let k = 0, a = side(0); k < L; k++) {
      const b = side(k + 1)
      if (a < 0 !== b < 0 && (X(k) - px) * (X(k + 1) - X(k - 1)) + (Y(k) - py) * (Y(k + 1) - Y(k - 1)) > 0) return k + a / (a - b)
      a = b
    }
    return null
  }
  /** From a point to where it touches: off the way it was going, and onto the loop without a corner. */
  const way = (px: number, py: number, dx: number, dy: number, j: number, stiff: number): { far: number; c: Curve } => {
    const tx = on(j, 0)
    const ty = on(j, 1)
    const wx = on(j + 0.6, 0) - on(j - 0.6, 0)
    const wy = on(j + 0.6, 1) - on(j - 0.6, 1)
    const far = Math.hypot(tx - px, ty - py) || 1
    const tl = Math.hypot(wx, wy) || 1
    const lift = Math.min(stiff, far * 0.26)
    return { far, c: [px, py, px + dx * lift, py + dy * lift, tx - (wx / tl) * far * 0.6, ty - (wy / tl) * far * 0.6, tx, ty] }
  }
  const back = Math.max(0, M - 9)
  let bx = ex - line[back * 2]
  let by = ey - line[back * 2 + 1]
  const bl = Math.hypot(bx, by) || 1
  bx /= bl
  by /= bl
  let first: Curve | null = null
  let len = 0
  let j: number | null
  let last: { far: number; c: Curve }
  const gap = you ? Math.hypot(ex - you.x, ey - you.y) : Infinity
  if (you && (through ?? gap < you.r + 34)) {
    j = touch(you.x, you.y)
    if (j == null) return false
    const dx = on(j, 0) - you.x
    const dy = on(j, 1) - you.y
    const d = Math.hypot(dx, dy) || 1
    first = [ex, ey, mix(ex, you.x, 0.33), mix(ey, you.y, 0.33), mix(ex, you.x, 0.67), mix(ey, you.y, 0.67), you.x, you.y]
    len = gap
    last = way(you.x, you.y, dx / d, dy / d, j, 1e3)
  } else {
    j = touch(ex, ey)
    if (j == null) return false
    last = way(ex, ey, 0.45 + 0.55 * bx, 0.5 * by, j, 64)
    const over = () => {
      for (let q = 0; q < 24; q++) {
        const [x, y] = onCurve(last.c, q / 23)
        if (Math.hypot(x - you!.x, y - you!.y) < you!.r) return true
      }
      return false
    }
    if (you && ex < you.x && over()) {
      // Two bends, as one.
      const vx = you.x
      const vy = you.y - you.r
      const k = touch(vx, vy)
      if (k != null) {
        const down = Math.min(0, on(k, 1) - ey)
        const dl = Math.hypot(on(k, 0) - ex, down) || 1
        const dx = (on(k, 0) - ex) / dl
        const dy = down / dl
        len = Math.hypot(vx - ex, vy - ey)
        const off = Math.min(64, len * 0.3)
        first = [ex, ey, ex + (0.45 + 0.55 * bx) * off, ey + 0.5 * by * off, vx - dx * len * 0.45, vy - dy * len * 0.45, vx, vy]
        j = k
        last = way(vx, vy, dx, dy, k, 1e3)
      }
    }
  }
  // How the points are shared out: the line, the way up, and the ring.
  const turn = 17
  const up = L - turn - (M - 1)
  const mid = first ? Math.max(2, Math.round((up * len) / (len + last.far))) : 0
  const lift = on(j, 2) + 2
  for (let k = 0; k < S; k++) {
    const o = k * 4
    const q = k - (M - 1)
    if (q <= 0) {
      out[o] = line[k * 2]
      out[o + 1] = line[k * 2 + 1]
      out[o + 2] = 5
      out[o + 3] = 1
    } else if (q <= up) {
      const [x, y] = first && q <= mid ? onCurve(first, q / mid) : onCurve(last.c, (q - mid) / (up - mid))
      out[o] = x
      out[o + 1] = y
      out[o + 2] = mix(5, lift, q / up)
      out[o + 3] = 1
    } else {
      const at = j + ((q - up) / turn) * L * 0.16
      out[o] = on(at, 0)
      out[o + 1] = on(at, 1)
      out[o + 2] = on(at, 2) + 2
      out[o + 3] = on(at, 3)
    }
  }
  return true
}

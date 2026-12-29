import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitting, folded, indexAt, priceThen, smoothly } from '../components/stage/candles'
import { SIZE_MS } from '../components/stage/chart/types'
import { along, climbOf, pick, wayTo } from '../components/stage/climb'
import { standing, type Page, type Place } from '../components/stage/places'
import { laid, Ring, slackOf, type LoopIn } from '../components/stage/ring/ring'
import { bend, cutAt, cutTo, even, fly, lanes, loop, measure, S, thread, tube, type RingAt, type Tube } from '../components/stage/ring/wind'
import { curve, Story } from '../components/stage/story'
import { flat } from '../components/stage/wire'
import type { Candle } from '../lib/markets/types'

/** The ring, the climb and the home's story: where everything stands, before anything is painted. */

const HOUR = 3_600_000
const near = (a: number, b: number, by = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is ${Math.abs(a - b)} from ${b}`)
const between = (x: number, a: number, b: number, what = '') => assert.ok(x >= a && x <= b, `${what} ${x} isn't between ${a} and ${b}`)

/** Four-hour candles from a midnight in UTC, each opening where the last one closed. */
function fours(n: number, from = Date.UTC(2026, 10, 1)): Candle[] {
  let p = 100
  return Array.from({ length: n }, (_, i) => {
    const o = p
    p = 100 + 8 * Math.sin(i / 7) + 3 * Math.sin(i / 1.7)
    return { ts: from + i * 4 * HOUR, o, c: p, h: Math.max(o, p) + 0.5, l: Math.min(o, p) - 0.5, v: 2 }
  })
}

// ================================================================ candles

test('longer candles keep the open, the close and both ends of the short ones', () => {
  const cs = fours(13)
  const days = folded(cs, 24 * HOUR)
  assert.deepEqual(days.map(d => new Date(d.ts).getUTCHours()), [0, 0, 0])
  assert.equal(days[0].o, cs[0].o)
  assert.equal(days[0].c, cs[5].c)
  assert.equal(days[1].h, Math.max(...cs.slice(6, 12).map(c => c.h)))
  assert.equal(days[1].l, Math.min(...cs.slice(6, 12).map(c => c.l)))
  assert.deepEqual(days.map(d => d.v), [12, 12, 2])
  // Begun in the middle of a day, the first one still stands on the clock.
  assert.equal(folded(cs.slice(4), 24 * HOUR)[0].ts, cs[0].ts)
})

test('a long stretch gets the finest candles that still look like candles', () => {
  const cs = fours(400)
  const since = cs[200].ts
  assert.equal(fitting(cs, 4 * HOUR, since, 1000).tf, '4h')
  assert.equal(fitting(cs, 4 * HOUR, since, 600).tf, '8h')
  assert.equal(fitting(cs, 4 * HOUR, since, 200).tf, '1d')
  for (const room of [200, 600, 1000]) {
    const f = fitting(cs, 4 * HOUR, since, room)
    near(f.step * f.candles.length, room, 1e-9)
    between(f.candles[0].ts, since - SIZE_MS[f.tf], since)
    assert.equal(f.candles.at(-1)!.c, cs.at(-1)!.c)
  }
})

test('the price at a moment is on its candle, and without its noise it stays close', () => {
  const cs = fours(60)
  assert.equal(indexAt(cs, cs[0].ts - 1), 0)
  assert.equal(indexAt(cs, cs[17].ts), 17)
  assert.equal(indexAt(cs, cs[17].ts + 4 * HOUR - 1), 17)
  assert.equal(indexAt(cs, cs[59].ts + 99 * HOUR), 59)
  assert.equal(priceThen(cs, 4 * HOUR, cs[9].ts), cs[9].o)
  near(priceThen(cs, 4 * HOUR, cs[9].ts + 2 * HOUR), (cs[9].o + cs[9].c) / 2)
  assert.equal(smoothly(cs, 4 * HOUR, cs[20].ts, 0), cs[20].o)
  for (let t = cs[0].ts; t < cs[59].ts; t += HOUR) between(smoothly(cs, 4 * HOUR, t, 1), 88, 112)
})

// ================================================================ the climb

const ROOM = { x: 40, w: 720, y0: 200, y1: 700 }
const ids = (n: number, by: string) => Array.from({ length: n }, (_, i) => `${by}${i + 1}`)
const steps = (pots: number[]) => pots.map((pot, i) => ({ id: `p${i + 1}`, pot }))

test('the climb is as high as the odds: luck at the foot, Ready at the top', () => {
  near(wayTo(1), 0)
  near(wayTo(20), 1)
  const c = climbOf({ yours: ids(14, 'y'), steps: steps([1, 2, 5, 3, 10, 20]) }, ROOM, false)
  assert.equal(c.its[0].y, ROOM.y1)
  assert.equal(c.its[5].y, ROOM.y0)
  assert.equal(c.height, ROOM.y0)
  assert.ok(c.its[3].y > c.its[2].y, 'a losing trade takes it down')
  // Worse than luck is under the line, but only a little.
  const down = climbOf({ yours: ids(5, 'y'), steps: steps([0.4]) }, ROOM, false).its[0].y
  between(down, ROOM.y1 + 1, ROOM.y1 + 0.15 * (ROOM.y1 - ROOM.y0))
})

test('every trade has its own place on it, from left to right and inside its room', () => {
  for (const phone of [false, true])
    for (const [y, p] of [[0, 0], [1, 0], [5, 0], [14, 1], [14, 51], [3, 300], [200, 400]]) {
      const c = climbOf({ yours: ids(y, 'y'), steps: steps(Array.from({ length: p }, (_, i) => 1 + (i % 9))) }, phone ? { x: 20, w: 250, y0: 142, y1: 420 } : ROOM, phone)
      assert.equal(c.yours.filter(s => s.id != null).length, y)
      assert.equal(c.its.length, p)
      // Before it has practised there are five places to fill.
      if (!p) assert.equal(c.yours.length, Math.max(5, y))
      for (let i = 1; i < c.all.length; i++) assert.ok(c.all[i].x > c.all[i - 1].x)
      between(c.all[0].x, c.room.x, c.room.x + c.room.w)
      between(c.last.x, c.room.x, c.room.x + c.room.w + 1e-6)
    }
})

test('unlocking takes you along every trade and into the ring', () => {
  const c = climbOf({ yours: ids(14, 'y'), steps: steps([1.4, 2, 5, 3, 10, 20]) }, ROOM, false)
  const ring = { x: 860, y: c.height, R: 90 }
  assert.deepEqual(along(c, 0, ring), c.start)
  const end = along(c, 1, ring)
  near(end.x, ring.x)
  near(end.y, ring.y)
  let was = along(c, 0, ring)
  for (let k = 0.004; k <= 1; k += 0.004) {
    const at = along(c, k, ring)
    assert.ok(at.x >= was.x - 1e-9, 'never back')
    assert.ok(Math.hypot(at.x - was.x, at.y - was.y) < 20, `no jump at ${k}`)
    was = at
  }
})

test('a point finds the trade beside it, and nothing far from one', () => {
  const c = climbOf({ yours: ids(2, 'y'), steps: [] }, ROOM, false)
  assert.equal(pick(c, c.yours[1].x + 4, c.yours[1].y - 4)?.id, 'y2')
  assert.equal(pick(c, c.yours[1].x, c.yours[1].y - 60), null)
  // One that's still to come isn't a trade.
  assert.equal(pick(c, c.yours[4].x, c.yours[4].y), null)
})

// ================================================================ the ring

const AT: RingAt = (() => {
  const { wire, most, thick, loose, out, reach } = measure(100, 65, 0.4)
  return { x: 400, y: 300, R: 100, tilt: 0.26, spin: 0.6, loose, wire, most, thick, out, reach }
})()
const xy = (t: Tube, k: number): [number, number] => [t[k * 4], t[k * 4 + 1]]

test('every trade has its own place in the bundle, and yours are spread through it', () => {
  for (const [y, p] of [[0, 0], [1, 0], [5, 0], [0, 7], [14, 51], [14, 8], [40, 3], [100, 100]]) {
    const { you, agent } = lanes(y, p)
    assert.equal(you.length, y)
    assert.equal(agent.length, p)
    assert.deepEqual([...you, ...agent].sort((a, b) => a - b), Array.from({ length: y + p }, (_, i) => i + 1))
  }
  // A small ring draws the first ones only: it has its share of both.
  const { you } = lanes(14, 51)
  for (const n of [15, 30, 45]) near(you.filter(l => l <= n).length / n, 14 / 65, 0.1)
})

test('a loop closes on itself, and stays as near its ring as the page was told', () => {
  for (const loose of [0, 0.4, 1])
    for (let lane = 1; lane <= 65; lane += 4) {
      const m = measure(100, 65, loose)
      const at = { ...AT, ...m, thick: m.thick }
      const t = loop(tube(), lane, bend([0, 1, -1.2, 2.2, -0.5, 1]), lane, at)
      near(t[0], t[(S - 1) * 4], 0.01)
      near(t[1], t[(S - 1) * 4 + 1], 0.01)
      for (let k = 0; k < S; k++) assert.ok(Math.hypot(...([t[k * 4] - at.x, t[k * 4 + 1] - at.y] as [number, number])) <= m.reach * 1.12, `lane ${lane}, slack ${loose}`)
    }
})

test('a trade bends its loop the way it went, without a fold', () => {
  const b = bend([0, -0.9, -0.2, 1.4, 1.1])
  assert.equal(b.length, S)
  between(Math.min(...b), -0.9, 0)
  between(Math.max(...b), 1, 1.4)
  for (let i = 1; i < S; i++) assert.ok(Math.abs(b[i] - b[i - 1]) < 0.12)
  assert.ok(bend([]).every(x => x === 0))
  assert.ok(bend([1]).every(x => x === 0))
})

test('a line keeps its ends and its corners', () => {
  const pts: [number, number][] = [[0, 0], [100, 0], [100, 50], [220, 90]]
  const e = even(pts, 60)
  for (const [x, y] of pts) assert.ok(Array.from({ length: 60 }, (_, k) => Math.hypot(e[k * 2] - x, e[k * 2 + 1] - y)).some(d => d < 1e-3), `${x}, ${y} is gone`)
  // More corners than points: the ends at least.
  const many = even(Array.from({ length: 500 }, (_, i): [number, number] => [i, (i % 2) * 5]), 60)
  assert.deepEqual([many[0], many[118]], [0, 499])
  assert.ok(even([]).every(x => x === 0))
  assert.ok(even([[7, 9]]).every((x, i) => x === (i % 2 ? 9 : 7)))
})

test('a trade leaves the chart where it was and ends as its loop, without a jump on the way', () => {
  const line = even([[40, 420], [120, 380], [180, 460], [240, 400]])
  const to = loop(tube(), 9, bend([0, 1, 0.4]), 2, AT)
  const out = tube()
  fly(out, line, to, 0)
  for (let k = 0; k < S; k += 10) near(Math.hypot(xy(out, k)[0] - line[k * 2], xy(out, k)[1] - line[k * 2 + 1]), 0, 1e-3)
  fly(out, line, to, 1)
  for (let k = 0; k < S; k += 10) near(Math.hypot(xy(out, k)[0] - xy(to, k)[0], xy(out, k)[1] - xy(to, k)[1]), 0, 0.1)
  const was = tube()
  fly(was, line, to, 0)
  for (let p = 0.01; p <= 1; p += 0.01) {
    fly(out, line, to, p)
    for (let k = 0; k < S; k++) assert.ok(Math.hypot(out[k * 4] - was[k * 4], out[k * 4 + 1] - was[k * 4 + 1]) < 24, `point ${k} at ${p.toFixed(2)}`)
    was.set(out)
  }
})

test('it runs under the dot it leaves by, and comes up past it', () => {
  const line = even([[40, 420], [120, 380], [180, 460], [240, 400]])
  const to = loop(tube(), 9, null, 2, AT)
  const out = tube()
  for (let p = 0.02; p < 0.95; p += 0.03) {
    fly(out, line, to, p)
    for (let k = 0; k < S; k++) if (Math.hypot(xy(out, k)[0] - 240, xy(out, k)[1] - 400) < 9) assert.ok(out[k * 4 + 2] <= 2.01, `point ${k} at ${p.toFixed(2)} is ${out[k * 4 + 2].toFixed(1)} high`)
  }
  fly(out, line, to, 0.5)
  assert.ok(Math.max(...Array.from({ length: S }, (_, k) => out[k * 4 + 2])) > 12, 'it never leaves the page')
})

test('half a wire is half a wire: the rest lies on its end', () => {
  const a = loop(tube(), 1, null, 0, AT)
  const b = Float32Array.from(a)
  cutAt(a, 0.5)
  assert.deepEqual(xy(a, S - 1), xy(a, 60))
  assert.deepEqual(xy(a, 30), xy(b, 30))
  const c = Float32Array.from(b)
  cutTo(c, 0.5)
  assert.deepEqual(xy(c, 0), xy(b, 60))
  assert.deepEqual(xy(c, 90), xy(b, 90))
})

test('the thread begins on your line, passes through you and ends on the ring', () => {
  const hoop = loop(tube(), 1, null, 0, AT)
  const out = tube()
  const line = even([[60, 420], [150, 380], [220, 400]], 40)
  assert.equal(thread(out, line, hoop, { x: 224, y: 402, r: 24 }), true)
  assert.deepEqual(xy(out, 0), [60, 420])
  const rim = (k: number) => Math.min(...Array.from({ length: S }, (_, j) => Math.hypot(out[k * 4] - hoop[j * 4], out[k * 4 + 1] - hoop[j * 4 + 1])))
  assert.ok(rim(S - 1) < 3, `it ends ${rim(S - 1)} from the ring`)
  assert.ok(Math.min(...Array.from({ length: S }, (_, k) => Math.hypot(out[k * 4] - 224, out[k * 4 + 1] - 402))) < 4, 'through the dot')
  // From inside the ring there's nowhere to touch it.
  assert.equal(thread(out, even([[395, 300], [400, 300]], 40), hoop, null), false)
})

test('once it runs through you the thread goes on doing so, however far candles take its end', () => {
  const none: [number, number, number] = [0, 0, 0]
  const dot = { x: 900, y: 420, r: 11 }
  const tied = (from: number) => {
    const ring = new Ring()
    const own = { end: from }
    ring.wear({ key: 'a', loops: ['y1', 'y2'].map((id): LoopIn => ({ id, by: 'you', path: [0, 0.5, 1] })), pot: 1 }, 0, true)
    ring.tie({ key: 'trade y2', by: 'you', id: 'y2', chart: true, line: () => [[own.end - 300, 470], [own.end - 120, 330], [own.end, 430]] }, true)
    const at = (now: number) => {
      const f = ring.frame({ x: 1120, y: 320, R: 120, a: 1, phone: false, chart: 1, touched: 0, colours: { ink: none, agent: none, quiet: none }, dot }, 0.016, now)
      return { strung: f.strung, line: Array.from({ length: S }, (_, k) => xy(f.tied!, k)) }
    }
    return { own, at }
  }
  /** How far the furthest point of one line is from another. */
  const apart = (a: [number, number][], b: [number, number][]) =>
    Math.max(...a.map(([x, y]) => Math.min(...b.slice(1).map(([x1, y1], k) => {
      const [x0, y0] = b[k]
      const long = (x1 - x0) ** 2 + (y1 - y0) ** 2
      const t = long ? Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / long)) : 0
      return Math.hypot(x - x0 - t * (x1 - x0), y - y0 - t * (y1 - y0))
    }))))
  const { own, at } = tied(886)
  let was = at(1000)
  for (let t = 1016; own.end > 700; t += 16) {
    own.end -= 3
    const is = at(t)
    assert.ok(is.strung, `let go of you ${dot.x - own.end} px away`)
    const far = Math.max(apart(is.line, was.line), apart(was.line, is.line))
    assert.ok(far < 5, `${dot.x - own.end} px away it jumped ${far.toFixed(1)} px`)
    was = is
  }
  // One that ended further off from the start goes past you.
  assert.equal(tied(700).at(1000).strung, false)
})

test('the ring is slack while luck does as well, and tight once it trades', () => {
  const loops = (n: number) => Array.from({ length: n }, (_, i): LoopIn => ({ id: i, by: 'agent', path: [0, 1] }))
  const at = [1, 3, 8, 20].map(pot => slackOf({ loops: loops(20), pot }))
  for (let i = 1; i < at.length; i++) assert.ok(at[i] < at[i - 1])
  assert.equal(slackOf({ loops: loops(20), pot: 20, trading: true }), 0)
})

test('a new trade is one more loop; another agent is another ring', () => {
  const own = (id: number, by: 'you' | 'agent' = 'you'): LoopIn => ({ id, by, path: [0, 0.5, 1] })
  const ring = new Ring()
  ring.wear({ key: 'a', loops: [own(1), own(2), own(3)], pot: 1 }, 0, true)
  const [first] = ring.loops
  ring.wear({ key: 'a', loops: [own(1), own(2), own(3), own(4)], pot: 1 }, 1000, true)
  assert.deepEqual(ring.loops.filter(l => l.gone == null).map(l => l.id), [1, 2, 3, 4])
  assert.equal(ring.loops[0], first, 'the others stay where they are')
  ring.wear({ key: 'a', loops: [own(2), own(3), own(4)], pot: 1 }, 2000, true)
  assert.deepEqual(ring.loops.filter(l => l.gone == null).map(l => l.id), [2, 3, 4])
  ring.wear({ key: 'b', loops: [own(1)], pot: 1 }, 3000, true)
  assert.deepEqual(ring.loops.filter(l => l.gone == null).map(l => l.id), [1])
  ring.wear(null, 4000, true)
  assert.equal(ring.loops.filter(l => l.gone == null).length, 0)
})

test('a trade that was a straight line bends the way it went once its candles are read, and one that has its way keeps it', () => {
  const ring = new Ring()
  const none: [number, number, number] = [0, 0, 0]
  const frame = (now: number) => ring.frame({ x: 400, y: 300, R: 150, a: 1, phone: false, chart: 0, touched: -1e9, colours: { ink: none, agent: none, quiet: none }, dot: null }, 0.03, now)
  const wavy = [0, 1, -0.6, 0.8, 1]
  const loops = (a: number[], b: number[]): LoopIn[] => [{ id: 1, by: 'you', path: a }, { id: 2, by: 'you', path: b }]
  ring.wear({ key: 'a', loops: loops([0, 1], wavy), pot: 1 }, 0, true)
  frame(3000)
  const [first, second] = ring.loops
  assert.deepEqual([...first.bent], [...bend([0, 1])])
  // Its way comes; the other one's list says a straight line for a while, as after a trade that flew in.
  ring.wear({ key: 'a', loops: loops(wavy, [0, 1]), pot: 1 }, 3100, false)
  const before = [...first.bent]
  assert.equal(frame(3130).busy, true, 'it moves there, over some frames')
  const step = Math.max(...first.bent.map((x, i) => Math.abs(x - before[i])))
  between(step, 0.001, 0.3, 'a frame bends it a little')
  for (let i = 0; i < 90; i++) frame(3160 + i * 30)
  assert.deepEqual([[...first.bent], first.bends], [[...bend(wavy)], null])
  assert.deepEqual([...second.bent], [...bend(wavy)], 'never back to a straight line')
  assert.deepEqual(ring.loops, [first, second])
  assert.equal(frame(9000).busy, false, 'and then it rests')
})

test('a loop the small ring has no room for cannot be pointed at', () => {
  const own = (id: number): LoopIn => ({ id, by: 'agent', path: [0, 0.5, 1] })
  const ring = new Ring()
  ring.wear({ key: 'a', loops: Array.from({ length: 65 }, (_, i) => own(i)), pot: 1 }, 0, true)
  const none: [number, number, number] = [0, 0, 0]
  const frame = (R: number, now: number) => ring.frame({ x: 400, y: 300, R, a: 1, phone: false, chart: 0, touched: -1e9, colours: { ink: none, agent: none, quiet: none }, dot: null }, 0.03, now)
  const found = () => {
    const ids = new Set<unknown>()
    for (let x = 220; x <= 580; x += 2) for (let y = 120; y <= 480; y += 6) {
      const l = ring.pick(x, y, 4)
      if (l) ids.add(l.id)
    }
    return ids
  }
  frame(150, 5000)
  const all = found().size
  const { wires } = frame(58, 5100)
  const few = found()
  assert.ok(few.size < all, `${few.size} of ${all}`)
  assert.ok(few.size <= wires.length - 1, `${few.size} found, ${wires.length - 1} drawn`)
})

test('a trade that flew in is the one your account lists a moment later', () => {
  const T = Date.UTC(2026, 11, 24, 12)
  const own = (id: string, closed: number): LoopIn => ({ id, by: 'you', path: [0, 0.5, 1], closed })
  const ids = (r: Ring) => r.loops.filter(l => l.gone == null).map(l => l.id)
  const old = [own('y10', T - 9e6), own('y11', T - 6e6)]
  const ring = new Ring()
  ring.wear({ key: 'a', loops: old, pot: 1 }, 0, true)
  ring.fly(own('y SOL:long:1', T), [[10, 10], [60, 40]], 1000)
  const flown = ring.loops[2]
  // A frame after its flight: it has landed.
  const none: [number, number, number] = [0, 0, 0]
  ring.frame({ x: 400, y: 300, R: 100, a: 1, phone: false, chart: 1, touched: 0, colours: { ink: none, agent: none, quiet: none }, dot: null }, 0.03, 3000)
  assert.equal(flown.flight, null)
  // The next page asks for the list as it is, before the trade is in it: the loop stays.
  ring.wear({ key: 'a', loops: old, pot: 1 }, 4000, true)
  assert.deepEqual(ids(ring), ['y10', 'y11', 'y SOL:long:1'])
  // And then with it, a few seconds off, as an exchange tells it: one loop, with its number, where it was.
  ring.wear({ key: 'a', loops: [...old, own('y12', T + 4000)], pot: 1 }, 6000, true)
  assert.deepEqual(ids(ring), ['y10', 'y11', 'y12'])
  assert.equal(ring.loops[2], flown)
  // Back to a page that still calls it by its first name.
  ring.wear({ key: 'a', loops: [...old, own('y SOL:long:1', T)], pot: 1 }, 7000, true)
  assert.equal(ring.loops[2], flown)
  assert.deepEqual(ids(ring), ['y10', 'y11', 'y SOL:long:1'])

  // Another trade that closed much later isn't it: that one winds on, and one the list never had is gone in the end.
  ring.wear({ key: 'a', loops: [...old, own('y13', T + 9e5)], pot: 1 }, 8000, true)
  assert.deepEqual(ids(ring), ['y10', 'y11', 'y SOL:long:1', 'y13'])
  ring.wear({ key: 'a', loops: [...old, own('y13', T + 9e5)], pot: 1 }, 200_000, true)
  assert.deepEqual(ids(ring), ['y10', 'y11', 'y13'])
})

// ================================================================ the story

test('its way never turns back, and slows into the end', () => {
  const at = curve([[0, 0], [2200, 700], [3750, 800], [5400, 2000]])
  for (const [x, y] of [[0, 0], [2200, 700], [3750, 800], [5400, 2000]]) near(at(x), y, 1e-9)
  let was = at(0)
  for (let x = 10; x <= 5400; x += 10) {
    assert.ok(at(x) >= was - 1e-9, `back at ${x}`)
    was = at(x)
  }
  assert.ok(at(5400) - at(5350) < 0.2 * (at(4700) - at(4650)))
})

test('in the story each trade closes once, in its order, and all have by its end', () => {
  const cs = fours(200)
  const on = (i: number, h = 0) => cs[i].ts + h * HOUR
  const loops: LoopIn[] = [
    ...[20, 24, 31, 40].map((i, k): LoopIn => ({ id: k + 1, by: 'you', path: [0, 1], opened: on(i), closed: on(i, 7) })),
    ...[60, 61, 90, 90, 120].map((i, k): LoopIn => ({ id: 101 + k, by: 'agent', path: [0, 1], opened: on(i), closed: on(i, 7) })),
  ]
  for (const phone of [false, true]) {
    const s = new Story({ key: 'x', loops, pot: 20 }, cs, 4 * HOUR, 123.4, 1000, phone)
    assert.equal(s.step(1100), false, 'it waits a moment')
    assert.deepEqual(s.due(), [])
    const seen: LoopIn[] = []
    let price = s.price
    for (let now = 1350; now <= 1350 + 5400; now += 16) {
      assert.equal(s.step(now), true)
      const due = s.due()
      for (const [l] of due) assert.ok(l.closed! <= s.at)
      seen.push(...due.map(d => d[0]))
      assert.ok(Math.abs(s.price - price) < 6, 'you run, you never jump')
      price = s.price
      if (phone) assert.ok(s.cut.at(-1)!.ts <= s.at)
    }
    s.step(1350 + 5400)
    assert.equal(s.done(1350 + 5400), true)
    assert.equal(s.price, 123.4)
    seen.push(...s.due().map(d => d[0]), ...s.rest().map(d => d[0]))
    assert.deepEqual(seen.map(l => l.id), [1, 2, 3, 4, 101, 102, 103, 104, 105])
    assert.deepEqual(s.rest(), [])
  }
})

test('every loop has a lane of its own, yours and its', () => {
  const loops = [...ids(3, 'y').map((id): LoopIn => ({ id, by: 'you', path: [] })), ...ids(4, 'p').map((id): LoopIn => ({ id, by: 'agent', path: [] }))]
  const all = laid(loops)
  assert.deepEqual(all.map(([l]) => l.id), ['y1', 'y2', 'y3', 'p1', 'p2', 'p3', 'p4'])
  assert.equal(new Set(all.map(([, lane]) => lane)).size, 7)
})

// ================================================================ where things stand

const PLACES: Place[] = ['first', 'after', 'answer', 'trade', 'past', 'setup', 'agent', 'share', 'wire', 'account', 'corner']
/** Real windows, and what the words leave free in them: a phone's stack begins near its middle. */
const WINDOWS = [[1440, 900], [1440, 780], [1366, 650], [1280, 720], [1920, 1080], [1024, 768], [820, 700], [390, 844], [360, 640], [430, 932]]
const pageOf = (W: number, H: number, more: Partial<Page> = {}): Page => {
  const phone = W < 760
  return { W, H, phone, slack: 0.4, free: { top: phone ? H * 0.58 : null, over: null, under: null, beside: null }, ...more }
}

test('on every page and in every window the ring is all there, clear of the bar and the button', () => {
  for (const [W, H] of WINDOWS)
    for (const place of PLACES)
      for (const step of [false, true]) {
        const page = pageOf(W, H, { step })
        const s = standing(place, page)
        const what = `${place} ${W}x${H}${step ? ' with a step' : ''}`
        const m = measure(s.ring.R, 65, page.slack)
        const [top, bottom] = s.ring.ride ?? s.ring.stay ?? [s.ring.y, s.ring.y]
        for (const y of [Math.max(top, Math.min(bottom, s.ring.y)), top]) {
          assert.ok(s.ring.x - m.out >= 0 && s.ring.x + m.out <= W, `${what}: off the side`)
          assert.ok(y - m.out >= 48, `${what}: under the bar, ${(y - m.out).toFixed(0)}`)
        }
        assert.ok(s.act > s.foot - 80 && s.foot < H, what)
        assert.ok(s.chart.box.w >= 0 && s.chart.box.h >= 0, `${what}: a chart without room`)
        assert.ok(s.room.w > 0 && s.room.y1 > s.room.y0, `${what}: a picture without room`)
      }
})

test('where the prices stand beside the chart, the live one is clear of them: nearer than this the chart fades it', () => {
  // Their column is up to 72 px wide (BTC), and the dot is gone within 12 px of it, going from 46 (chart.ts).
  let looked = 0
  for (const [W, H] of WINDOWS)
    for (const place of PLACES) {
      const s = standing(place, pageOf(W, H))
      if (!s.chart.on || s.dot.at !== 'price' || s.chart.quiet > 0) continue
      looked++
      const column = W < 760 ? 58 : 72
      assert.ok(s.chart.now <= s.chart.box.x + s.chart.box.w - column - 46, `${place} ${W}x${H}: ${(s.chart.box.x + s.chart.box.w - s.chart.now).toFixed(0)} from the edge`)
    }
  assert.ok(looked >= 14, `${looked}`)
})

test('ready and trading stand in the same place, so nothing moves aside as you go in', () => {
  const ready = slackOf({ loops: Array.from({ length: 65 }, (_, i): LoopIn => ({ id: i, by: 'agent', path: [] })), pot: 20.7 })
  assert.ok(ready > 0)
  for (const [W, H] of WINDOWS) {
    const [a, b] = [ready, 0].map(slack => standing('agent', pageOf(W, H, { slack })))
    assert.deepEqual([a.ring.x, a.ring.R, a.room], [b.ring.x, b.ring.R, b.room], `${W}x${H}`)
  }
})

test('its practice climbs beside the column, never into it', () => {
  for (const [W, H] of WINDOWS.filter(([w]) => w >= 760)) {
    const page = pageOf(W, H)
    const s = standing('agent', page)
    const m = measure(s.ring.R, 65, page.slack)
    assert.ok(s.ring.x + m.out <= s.colX, `${W}x${H}: ${(s.ring.x + m.out).toFixed(0)} against ${s.colX}`)
    assert.ok(s.ring.x - m.out >= s.room.x + s.room.w - 30, `${W}x${H}: over its own climb`)
  }
})

/** The bundle as you see it at a radius, from the ring's foot, its left and its top: how much of it is yours, and the widest stretch of only yours. */
function seen(R: number, yours: number, its: number) {
  const { most } = measure(R, yours + its, 0)
  const you = new Set(lanes(yours, its).you)
  let mine = 0
  let all = 0
  let widest = 0
  for (const turn of [-0.26, 0, 0.26]) {
    const loops = [{ x: 0, z: 0, r: 0.8, you: false }]
    for (let l = 1; l <= yours + its && l <= most + 0.5; l++) {
      const rho = 1.07 * Math.sqrt(l + 0.35)
      loops.push({ x: rho * Math.cos(l * 2.399963 + turn), z: rho * Math.sin(l * 2.399963 + turn), r: 1, you: you.has(l) })
    }
    let run = 0
    let wide = 0
    let here = 0
    for (let x = -12; x <= 12; x += 0.05) {
      const top = loops.filter(l => Math.abs(x - l.x) < l.r).sort((a, b) => b.z + Math.sqrt(b.r ** 2 - (x - b.x) ** 2) - a.z - Math.sqrt(a.r ** 2 - (x - a.x) ** 2))[0]
      if (!top) continue
      here++
      if (top.you) mine++
      run = top.you ? run + 1 : 0
      wide = Math.max(wide, run)
    }
    all += here
    widest = Math.max(widest, wide / here)
  }
  return { mine: mine / all, widest }
}

test('at every size the ring is its own from afar, with a few lines of yours in it', () => {
  for (const [y, p] of [[14, 51], [14, 40], [14, 59]])
    for (const R of [47, 58, 62, 84, 92, 104, 118, 130, 142, 155, 169, 176]) {
      const { mine, widest } = seen(R, y, p)
      between(mine, 0.16, 0.46, `R ${R}, ${y} of yours and ${p} of its own:`)
      between(widest, 0, 0.24, `R ${R}, ${y} of yours and ${p} of its own, the widest stretch:`)
    }
})

test('a trade that flies into a full ring is still there once it has landed', () => {
  const none: [number, number, number] = [0, 0, 0]
  const own = (id: string, by: 'you' | 'agent'): LoopIn => ({ id, by, path: [0, 0.5, 1] })
  const loops = [...ids(14, 'y').map(id => own(id, 'you')), ...ids(51, 'p').map(id => own(id, 'agent'))]
  for (const R of [21, 56, 104, 150]) {
    const ring = new Ring()
    const frame = (now: number) => ring.frame({ x: 400, y: 300, R, a: 1, phone: false, chart: 1, touched: 0, colours: { ink: none, agent: none, quiet: none }, dot: null }, 0.016, now)
    const seen = (by: 'you' | 'agent') => ring.loops.filter(l => l.gone == null && l.by === by && l.a > 0).length
    ring.wear({ key: 'a', loops, pot: 20 }, 0, true)
    frame(3000)
    const was = { you: seen('you'), agent: seen('agent') }
    ;(['you', 'agent', 'you'] as const).forEach((by, k) => {
      const t0 = 4000 + k * 4000
      ring.fly(own(`new ${k}`, by), [[10, 10], [60, 40]], t0)
      const flown = ring.loops.at(-1)!
      for (let t = t0; t < t0 + 2000; t += 16) frame(t)
      assert.equal(flown.flight, null)
      between(flown.r, measure(R, 65, 0).wire * 0.99, 3, `R ${R}, ${by}: its thickness once it's there,`)
      assert.ok(flown.a > 0, `R ${R}: the one of ${by === 'you' ? 'yours' : 'its own'} that landed can't be seen`)
      assert.deepEqual({ you: seen('you'), agent: seen('agent') }, was, `R ${R}: the ring keeps its look`)
    })
    // Two at once, the second while the first is in the air: each finds a place, and neither loses it.
    ring.fly(own('one', 'you'), [[10, 10], [60, 40]], 20_000)
    for (let t = 20_000; t < 20_400; t += 16) frame(t)
    ring.fly(own('two', 'you'), [[10, 10], [60, 40]], 20_400)
    const both = ring.loops.slice(-2)
    for (let t = 20_400; t < 23_000; t += 16) frame(t)
    for (const l of both) assert.ok(!l.flight && l.a > 0 && l.r > 0, `R ${R}: ${l.id} can't be seen`)
    assert.deepEqual({ you: seen('you'), agent: seen('agent') }, was, `R ${R}: after two at once`)
    // And every loop still has a place of its own, as thick as it should be.
    assert.deepEqual(ring.loops.map(l => l.lane).sort((a, b) => a - b), Array.from({ length: 70 }, (_, i) => i + 1))
    assert.ok(ring.loops.every(l => l.thin === 0))
  }
})

test('where the ring cannot be drawn in the round, yours still show in it', () => {
  const none: [number, number, number] = [0, 0, 0]
  const loops: LoopIn[] = [...ids(14, 'y').map(id => ({ id, by: 'you' as const, path: [0, 0.5, 1] })), ...ids(51, 'p').map(id => ({ id, by: 'agent' as const, path: [0, 0.5, 1] }))]
  for (const R of [21, 56, 104, 150]) {
    const ring = new Ring()
    ring.wear({ key: 'a', loops, pot: 20 }, 0, true)
    const f = ring.frame({ x: 400, y: 300, R, a: 1, phone: false, chart: 1, touched: -1e9, colours: { ink: none, agent: none, quiet: none }, dot: null }, 0.016, 3000)
    // A canvas that only keeps what lies on top across the ring's left side, a tenth of a pixel at a time.
    const top = new Map<number, string>()
    let way: [number, number][] = []
    const g = {
      ...{ lineWidth: 1, strokeStyle: '', save() {}, restore() {}, beginPath: () => (way = []) },
      ...{ moveTo: (x: number, y: number) => way.push([x, y]), lineTo: (x: number, y: number) => way.push([x, y]) },
      stroke() {
        const k = way.findIndex(([x, y], i) => i > 0 && x < 400 && y > 300 !== way[i - 1][1] > 300)
        if (k > 0) for (let x = Math.ceil((way[k][0] - g.lineWidth / 2) * 10); x < (way[k][0] + g.lineWidth / 2) * 10; x++) top.set(x, g.strokeStyle)
      },
    }
    flat({ g: g as unknown as CanvasRenderingContext2D, look: { ink: 'you', agent: 'agent' } }, f, false)
    const grey = [...top.values()].filter(c => c[1] === c[3] && c[1] !== 'F').length
    between(grey / top.size, 0.12, 0.5, `R ${R}: what you see of yours`)
  }
})

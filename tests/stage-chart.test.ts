import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { cleaned, fading, flick, giving, join, momentOf, olderThan, placeOf, rangeOf, speedOf, stepToSee, ungiving, View, withPrice } from '../components/stage/chart/camera'
import { folded } from '../components/stage/candles'
import { bringIndicators, createChart } from '../components/stage/chart/chart'
import { decimals, priceTicks, priceWords, spread, timeTicks } from '../components/stage/chart/scale'
import { bounce, Shown, Spring } from '../components/stage/chart/spring'
import { Column, type Label } from '../components/stage/chart/column'
import { clearOf, spanWords, sums, through, upTo } from '../components/stage/chart/draw'
import { candles, measures, type Pen } from '../components/stage/chart/paint'
import { Stand, type Subject } from '../components/stage/chart/stand'
import type { Study } from '../components/stage/chart/kinds'
import type { Studies } from '../components/stage/chart/studies'
import { boundsOf, drawn, hitOf, movedTo, onStep, OVER, pulled, spotAt, whole } from '../components/stage/chart/touch'
import { SIZE_MS, type ChartEvent, type ChartIn, type Level, type OnChart, type Press } from '../components/stage/chart/types'
import type { Candle } from '../lib/markets/types'

/** The chart: its sums, where it stands, and what a hand does to it. No browser: the canvas here only listens. */

before(bringIndicators)

const HOUR = 3_600_000
const near = (a: number, b: number, by = 1e-6, what = '') => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is ${Math.abs(a - b)} from ${b}`)

/** Hours that walk up and down around 100, ending with the one that's running now. */
function hours(n: number, end = Math.floor(Date.now() / HOUR) * HOUR): Candle[] {
  let p = 100
  return Array.from({ length: n }, (_, i) => {
    const o = p
    p = 100 + 6 * Math.sin(i / 9) + 2 * Math.sin(i / 2.3)
    const c = p
    return { ts: end - (n - 1 - i) * HOUR, o, c, h: Math.max(o, c) + 0.6, l: Math.min(o, c) - 0.6, v: 1 }
  })
}

// ================================================================ scales

test('prices on the scale are round, apart, and written alike', () => {
  const t = priceTicks(55.3, 60.9, 5)
  assert.deepEqual(t.list, [56, 58, 60])
  assert.equal(t.step, 2)
  assert.equal(priceTicks(3410, 3512, 6).step, 20)
  assert.equal(priceTicks(0.00001231, 0.0000131, 5).list.every((p, i, a) => i === 0 || p > a[i - 1]), true)
  assert.deepEqual([64_300, 3412, 57.8, 1.234, 0.512, 0.0123].map(decimals), [0, 1, 2, 3, 4, 5])
  assert.equal(priceWords(64_312.4), '64,312')
  assert.equal(priceWords(57.8), '57.80')
})

test('moments on the scale are round on the clock on the wall, and a day begins at its midnight', () => {
  const from = Date.UTC(2026, 11, 20, 3)
  const zone = () => 5 * HOUR
  const t = timeTicks(from, from + 72 * HOUR, 8 / HOUR, '1h', 92, zone)
  assert.equal(t.length > 3, true)
  const midnight = t.find(q => q.day)!
  assert.equal(new Date(midnight.t + 5 * HOUR).getUTCHours(), 0)
  assert.equal(midnight.words, '21 Dec')
  for (let i = 1; i < t.length; i++) assert.ok(((t[i].t - t[i - 1].t) * 8) / HOUR >= 92)
  // The same moments when the chart has moved on a little: labels don't jump about.
  const later = timeTicks(from + 2 * HOUR, from + 74 * HOUR, 8 / HOUR, '1h', 92, zone)
  assert.equal(later.filter(q => t.some(k => k.t === q.t)).length >= t.length - 1, true)
  assert.equal(timeTicks(from, from + 40 * 24 * HOUR, 0.3 / HOUR, '1d', 92, zone)[0].words.length > 0, true)
})

test('labels keep apart, and what is fixed stays', () => {
  const at = spread([{ y: 100, fixed: true }, { y: 104 }, { y: 300 }], 17)
  assert.equal(at[0], 100)
  assert.equal(at[1], 117)
  assert.equal(at[2], 300)
})

// ================================================================ where candles stand

test('a moment has its place, also between two candles, before the first and after the last', () => {
  const cs = hours(10)
  near(placeOf(cs, HOUR, cs[4].ts), 4)
  near(placeOf(cs, HOUR, cs[4].ts + HOUR / 4), 4.25)
  near(placeOf(cs, HOUR, cs[0].ts - 3 * HOUR), -3)
  near(placeOf(cs, HOUR, cs[9].ts + 2 * HOUR), 11)
  for (const p of [-2.5, 0, 3.3, 9.9, 14]) near(placeOf(cs, HOUR, momentOf(cs, HOUR, p)), p)
  // Hours nobody traded: the candles stand next to each other, and a moment in between waits at the gap.
  const gap = [...cs.slice(0, 4), ...cs.slice(7)]
  near(placeOf(gap, HOUR, cs[5].ts), 4)
  near(placeOf(gap, HOUR, cs[7].ts), 4)
})

test('a view goes from places to pixels and back', () => {
  const cs = hours(50)
  const v = new View({ x: 10, y: 100, w: 800, h: 300 }, 600, 50, 8, 90, 110, cs, HOUR)
  near(v.x(50), 600)
  near(v.at(v.x(12.7)), 12.7)
  near(v.y(90), 400)
  near(v.y(110), 100)
  near(v.price(v.y(97.31)), 97.31)
  near(v.time(v.when(cs[20].ts + 999)), cs[20].ts + 999, 1)
  near(v.middle(cs[20].ts + 999), v.x(20.5))
})

test('the prices shown: the candles in view, a level when it is near, and lines only so far', () => {
  const cs = hours(200)
  const lo = Math.min(...cs.slice(100).map(c => c.l))
  const hi = Math.max(...cs.slice(100).map(c => c.h))
  const plain = rangeOf(cs, 100, 200, { h: 400 })!
  near(plain.lo, lo)
  near(plain.hi, hi)
  assert.ok(rangeOf(cs, 100, 200, { h: 400, near: [hi + 1] })!.hi >= hi + 1)
  near(rangeOf(cs, 100, 200, { h: 400, near: [hi * 2] })!.hi, hi)
  // The lines of a trade are there as long as the candles keep a quarter of the height.
  const span = hi - lo
  const share = (o: Parameters<typeof rangeOf>[3]) => (r => span / (r.hi - r.lo))(rangeOf(cs, 100, 200, o)!)
  near(share({ h: 400, lines: [hi + span * 2.9] }), 1 / 3.9, 1e-6)
  // One far away waits at the edge, and leaves the candles theirs, up to the room for its words there.
  near(share({ h: 400, lines: [hi + span * 6] }), 1, 1e-6)
  const far = rangeOf(cs, 100, 200, { h: 400, margin: 20, pin: 46, lines: [hi + span * 6] })!
  near(((far.hi - hi) / (far.hi - far.lo)) * 400, 46, 0.5)
  near(((lo - far.lo) / (far.hi - far.lo)) * 400, 20, 0.5)
  // A target three times the price away takes nothing from the stop close by: that one is in its place, with its words.
  const stop = lo - span * 0.2
  const one = rangeOf(cs, 100, 200, { h: 400, margin: 20, pin: 46, lines: [stop, (lo + hi) / 2, hi + span * 9] })!
  near(((stop - one.lo) / (one.hi - one.lo)) * 400, 46, 0.5)
  near(((one.hi - hi) / (one.hi - one.lo)) * 400, 46, 0.5)
  // As one goes further off, the scale never jumps: it gives way little by little.
  for (const beside of [[], [lo - span * 0.7]]) {
    let was: { lo: number; hi: number } | null = null
    for (let d = 0; d < 8; d += 0.05) {
      const r = rangeOf(cs, 100, 200, { h: 400, lines: [...beside, hi + span * d] })!
      if (was) assert.ok(Math.abs(r.hi - was.hi) + Math.abs(r.lo - was.lo) < span * 0.13, `${beside.length} and one ${d} away`)
      was = r
    }
    near(was!.hi, hi)
    near(was!.lo, beside[0] ?? lo)
  }
  // A line with words on it has room for them, whatever the candles do.
  const pins = rangeOf(cs, 100, 200, { h: 400, margin: 20, pin: 46, lines: [lo - 3, hi + 2] })!
  const px = 400 / (pins.hi - pins.lo)
  near((lo - 3 - pins.lo) * px, 46, 0.5)
  near((pins.hi - hi - 2) * px, 46, 0.5)
  // The dot can always be pulled both ways.
  const at = rangeOf(cs, 100, 200, { h: 400, price: hi })!
  near((at.hi - hi) / (at.hi - at.lo), 0.17, 0.005)
  assert.equal(rangeOf(cs, 900, 950, { h: 400 }), null)
})

test('it opens far enough back to show where price turned, when that can still be read', () => {
  near(stepToSee(100, 200, 700, 8, false), 700 / 103)
  assert.equal(stepToSee(100, 300, 700, 8, false), 5)
  assert.equal(stepToSee(0, 2000, 700, 8, false), 8)
  assert.equal(stepToSee(195, 200, 700, 8, false), 8)
})

test('the live price moves the newest candle, and starts the next one when it is time', () => {
  const cs = hours(5, 100 * HOUR)
  const last = cs[4]
  const moved = withPrice(cs, HOUR, last.h + 2, 100 * HOUR + 5)
  assert.equal(moved.length, 5)
  assert.equal(moved[4].h, last.h + 2)
  assert.equal(moved[4].c, last.h + 2)
  assert.equal(cs[4], last)
  const next = withPrice(cs, HOUR, 101, 101 * HOUR + 5)
  assert.equal(next.length, 6)
  assert.equal(next[5].ts, 101 * HOUR)
  assert.equal(next[5].o, last.c)
  assert.equal(withPrice(cs, HOUR, null, 0), cs)
  // Long asleep: it doesn't invent the hours it missed.
  assert.equal(withPrice(cs, HOUR, 101, 140 * HOUR).length, 5)
})

test('older candles join the newer ones without a double', () => {
  const cs = hours(30)
  assert.deepEqual(join(cs.slice(0, 20), cs.slice(15)), cs)
  assert.deepEqual(join([], cs), cs)
  assert.equal(join(cs.slice(20), cs), cs)
  const bad = [cs[0], { ...cs[1], l: 0 }, cs[3], cs[2], cs[4]]
  assert.deepEqual(cleaned(bad), [cs[0], cs[3], cs[4]])
  assert.equal(cleaned(cs), cs)
})

test('which candles to ask for next: in blocks cut at the same moments for everyone, six months at most', () => {
  const now = 1_000_000 * HOUR
  const first = now - 300 * HOUR
  assert.equal(olderThan(first, 200, 100, HOUR, now), null)
  const q = olderThan(first, 20, 100, HOUR, now)!
  assert.equal(q.from % (500 * HOUR), 0)
  assert.ok(q.from < first && q.to >= first)
  assert.ok((q.to - q.from) / HOUR <= 600)
  assert.deepEqual(olderThan(first + HOUR, 20, 100, HOUR, now), q)
  const old = now - 180 * 24 * HOUR + 1.5 * HOUR
  assert.equal(olderThan(old, 0, 100, HOUR, now), null)
})

test('a candle has whole pixels, its wick in the middle, and a hole when there is room for one', () => {
  for (const dpr of [1, 2]) {
    let last = 0
    for (let step = 2; step < 30; step += 0.5) {
      const { body, wick } = measures(step, dpr)
      assert.equal((body - wick) % 2, 0)
      assert.ok(body >= last, 'wider as you zoom in')
      assert.ok(body < step * dpr, 'and never into the next one')
      last = body
    }
  }
  assert.deepEqual(measures(7, 1), { body: 5, wick: 1 })
  assert.deepEqual(measures(6, 2), { body: 8, wick: 2 })
  // A month on a phone: thinner than 3 pixels each, and still candles.
  assert.deepEqual(measures(1.8, 2), { body: 3, wick: 1 })
  assert.deepEqual(measures(1.8, 3), { body: 4, wick: 2 })
})

test('a candle that runs out of the range is gone by the end of the paper, not cut off there', () => {
  /** How much of a candle from `l` to `h` is there, in a chart of 200 px that shows 98 to 108. */
  const there = (l: number, h: number) => {
    const cs = [{ ts: 0, o: l, c: h, h, l, v: 1 }]
    const seen: number[] = [0]
    const paint = () => void seen.push(g.globalAlpha)
    const g = { globalAlpha: 1, fillRect: paint, strokeRect: paint }
    candles({ g, dpr: 1, phone: false, look: { ink: '#000' } } as unknown as Pen, new View({ x: 0, y: 100, w: 400, h: 200 }, 380, 1, 20, 98, 108, cs, HOUR), cs, { from: 0, to: 1, a: 1, edge: () => 1 })
    return Math.max(...seen)
  }
  assert.equal(there(99, 105), 1)
  assert.equal(there(98, 108), 1)
  // 20 px over the top, half of it is there; from 40 px on, where the paper ends, nothing.
  near(there(103, 109), 0.5)
  assert.equal(there(103, 110), 0)
  assert.equal(there(103, 150), 0)
  // There's less room under it, where the dates are.
  near(there(97.7, 105), 0.5)
  assert.equal(there(97, 105), 0)
})

test('a number beside the chart is there or it is not', () => {
  const c = new Column()
  const label = (key: string, y: number, rank: number, o: Partial<Label> = {}): Label => ({ key, y, s: key, color: '', weight: 450, size: 13, a: 1, rank, ...o })
  const names = (list: Label[], read: number | null = null, atOnce = true) => c.settle(list, read, atOnce).filter(q => q.seen > 0.99).map(q => q.key)
  const live = (y: number) => label('live', y, 0, { fixed: true })
  assert.deepEqual(names([live(100), label('round', 110, 3), label('level', 130, 2), label('mark', 134, 1)]), ['live', 'mark'])
  // One that's there may come a little closer before it goes, and comes back only when there's room again.
  assert.deepEqual(names([live(100), label('level', 115, 2)]), ['live'])
  assert.deepEqual(names([live(100), label('level', 118, 2)]), ['live', 'level'])
  assert.deepEqual(names([live(100), label('level', 115, 2)]), ['live', 'level'])
  assert.deepEqual(names([live(100), label('level', 113, 2)]), ['live'])
  assert.deepEqual(names([live(100), label('level', 115, 2)]), ['live'])
  // A round price keeps further away from a number that says something, but not from the crosshair's.
  c.clear()
  assert.deepEqual(names([live(100), label('round', 122, 3)]), ['live'])
  assert.deepEqual(names([live(100), label('round', 129, 3)]), ['live', 'round'])
  assert.deepEqual(names([live(100), label('round', 126, 3)]), ['live', 'round'])
  assert.deepEqual(names([live(100), label('round', 123, 3)]), ['live'])
  assert.deepEqual(names([label('round', 200, 3)], 218), ['round'])
  // Two that must be there move apart; the crosshair's own number comes before all of them.
  const [a, b] = c.settle([live(100), label('stop', 104, 0)], null, true)
  assert.deepEqual([a.at, b.at], [100, 116])
  assert.deepEqual(names([live(100), label('stop', 160, 0)], 104), ['stop'])
  // One that's only sometimes there stays away until it's wanted, and keeps no other one out meanwhile.
  c.clear()
  assert.deepEqual(names([live(100), label('line', 150, 1, { out: true }), label('level', 155, 2)]), ['live', 'level'])
  assert.deepEqual(names([live(100), label('line', 150, 1), label('level', 155, 2)]), ['live', 'line'])
  // It goes in a moment, and is never read through another one on the way.
  c.clear()
  names([live(100), label('level', 130, 2)])
  const going = c.settle([live(100), label('level', 107, 2)], null)
  assert.equal(c.busy, true)
  assert.equal(going.find(q => q.key === 'level')!.seen, 0)
  c.step(1)
  assert.equal(c.busy, false)
})

// ================================================================ springs

test('a spring arrives without going past, the same at any frame rate', () => {
  const run = (hz: number) => {
    const s = new Spring(0, 9, 1e-4)
    s.go(100)
    let most = 0
    for (let i = 0; i < hz * 0.4; i++) {
      s.step(1 / hz)
      most = Math.max(most, s.x)
    }
    return [s.x, most]
  }
  near(run(60)[0], run(144)[0], 0.8)
  assert.ok(run(60)[1] <= 100)
  const s = new Spring(5, 9, 0.01)
  assert.equal(s.step(1), false)
  s.go(6)
  assert.equal(s.step(20), false)
  assert.equal(s.x, 6)
  let b: { x: number; v: number } | null = { x: 80, v: 0 }
  let least = 80
  for (let i = 0; i < 90 && b; i++) if ((b = bounce(b, 1 / 60))) least = Math.min(least, b.x)
  assert.equal(b, null)
  assert.ok(least < -4 && least > -20)
})

test('what is named fades in, what is not fades out and is gone', () => {
  const s = new Shown<number>()
  s.sync([['a', 1]], true)
  assert.equal(s.all.get('a')!.a.x, 1)
  s.sync([['b', 2]])
  assert.equal(s.step(1 / 60), true)
  assert.ok(s.all.get('a')!.a.x < 1 && s.all.get('b')!.a.x > 0)
  s.step(5)
  s.step(0)
  assert.deepEqual([...s.all.keys()], ['b'])
})

test('a flick runs as far at 30 frames a second as at 120', () => {
  const run = (hz: number) => {
    let v = 1500
    let x = 0
    for (let i = 0; i < hz; i++) {
      const f = flick(v, 1 / hz)
      x += f.dx
      v = f.v
    }
    return x
  }
  near(run(30), run(120), 1e-6)
  near(speedOf([[0, 0], [100, 50], [150, 100], [170, 120]], 175), 1000)
  assert.equal(speedOf([[0, 0], [100, 50]], 400), 0)
})

test('past the end a drag gives way, and can be taken up again where it stands', () => {
  assert.equal(giving(5, 0, 100, 8, 600), 5)
  const shown = giving(-20, 0, 100, 8, 600)
  assert.ok(shown < 0 && shown > -20)
  near(ungiving(shown, 0, 100, 8, 600), -20, 1e-6)
  near(ungiving(giving(140, 0, 100, 8, 600), 0, 100, 8, 600), 140, 1e-6)
  assert.ok(giving(-4000, 0, 100, 8, 600) * 8 > -300)
})

// ================================================================ what's under a finger

test('a point takes the end of a wick within 10 pixels', () => {
  const cs = hours(50)
  const v = new View({ x: 0, y: 0, w: 800, h: 400 }, 600, 50, 12, 90, 110, cs, HOUR)
  const x = v.x(30.4)
  assert.equal(spotAt(v, x, v.y(cs[30].h) - 9).wick, cs[30].h)
  assert.equal(spotAt(v, x, v.y(cs[30].h) - 11).wick, null)
  assert.equal(spotAt(v, x, v.y(cs[30].l) + 9).wick, cs[30].l)
  assert.equal(spotAt(v, x, 40).t, cs[30].ts)
  near(spotAt(v, x, 40).price, v.price(40))
  assert.equal(spotAt(v, v.x(55.5), 40).t, cs[49].ts + 6 * HOUR)
})

test('pulled down is long, up is short, and close to the price it is nothing yet', () => {
  assert.equal(pulled(100, 98, 60), 'long')
  assert.equal(pulled(100, 101, -40), 'short')
  assert.equal(pulled(100, 99.8, 20), null)
  assert.equal(pulled(100, 98, 6), null)
})

test('a line keeps to its own side, and a stop inside liquidation', () => {
  const t: OnChart = { kind: 'draft', by: 'you', side: 'long', entry: 100, stop: 98, target: 104, liq: 70 }
  const [a, b] = boundsOf(t, 'stop', 100)
  assert.ok(a > 70 && b < 100)
  assert.ok(boundsOf(t, 'target', 100)[0] > 100)
  assert.ok(boundsOf({ ...t, side: 'short', liq: 130 }, 'stop', 100)[1] < 130)
  assert.ok(boundsOf({ ...t, side: 'short', liq: 130 }, 'target', 100)[1] < 100)
  assert.deepEqual(boundsOf({ ...t, bounds: { stop: [90, 97] } }, 'stop', 100), [90, 97])
})

test('what a touch draws, and what a moved point changes', () => {
  const at = (price: number, i: number, wick: number | null = null) => ({ price, t: i * HOUR, wick })
  assert.deepEqual(drawn('level', at(100, 1), at(101, 4), 0.006), { kind: 'level', price: 101, price2: null, t1: null, t2: null })
  const zone = drawn('zone', at(100, 1), at(100.05, 1), 0.006)
  near(zone.price, 99.7)
  near(zone.price2!, 100.3)
  assert.equal(drawn('zone', at(100, 1), at(102, 1), 0.006).price2, 102)
  const line = drawn('trend', at(100, 1, 99.5), at(104, 9, 104.4), 0.006)
  assert.deepEqual([line.price, line.price2, line.t1, line.t2], [99.5, 104.4, 3600, 9 * 3600])
  assert.equal(whole(line), true)
  assert.equal(whole(drawn('trend', at(100, 1), at(104, 1), 0.006)), false)
  const m = { id: 7, kind: 'trend' as const, price: 99.5, price2: 104.4, t1: 3600, t2: 9 * 3600 }
  assert.deepEqual(movedTo(m, 'b', at(105, 12)), { price2: 105, t2: 12 * 3600 })
  // Its two points stay on different candles.
  assert.deepEqual(movedTo(m, 'b', at(105, 1)), { price2: 105 })
  assert.deepEqual(hitOf('mark:7:b', [m]), { on: 'mark', id: 7, part: 'b' })
  assert.equal(hitOf('mark:8:b', [m]), null)
})

// ================================================================ how it stands

const BOX = { x: 0, y: 100, w: 1000, h: 400 }
const looks = (cs: Candle[], o: Partial<Subject> = {}): Subject => ({ cs, tf: HOUR, at: null, window: null, seen: null, since: null, ...o })
function standing(cs = hours(400), how = {}) {
  const s = new Stand()
  s.place(BOX, { room: 200, dot: 10, step: 8, ...how })
  s.look(looks(cs))
  s.follow(0, { lines: [], near: [], price: null, quick: false })
  return s
}

test('the newest candle ends just before the dot, and the dot keeps its room', () => {
  const s = standing()
  near(s.now, 800)
  near(s.right(), 783)
  near(s.see().x(400), 783)
  s.place(BOX, { dot: 0, instant: true })
  near(s.right(), 800)
})

test('placed at once it is exactly there, frame after frame', () => {
  const s = standing()
  for (let i = 0; i < 20; i++) {
    const box = { x: 0, y: 100 - i, w: 1000 - i * 7, h: 400 - i * 3 }
    s.place(box, { room: 200 - i * 10, step: 8 - i * 0.1, instant: true })
    s.tick(1 / 60)
    const v = s.see()
    assert.deepEqual(v.box, box)
    near(s.now, box.w - (200 - i * 10))
    near(v.step, 8 - i * 0.1, 1e-9)
  }
  s.place(BOX, { room: 200 })
  assert.equal(s.see().box.w < 1000, true)
  s.tick(5)
  assert.equal(s.see().box.w, 1000)
})

test('what goes along with a price goes straight to where it will stand, while the scale is still moving', () => {
  const cs = hours(400)
  const s = standing(cs)
  const price = cs[399].c
  // Its box moves, and a trade far off comes into view: the scale takes its time over both.
  s.place({ x: 0, y: 60, w: 700, h: 520 }, { room: 160 })
  const lines = [price * 1.2, price * 0.97]
  const next = () => {
    s.tick(1 / 60)
    s.follow(1 / 60, { lines, near: [], price: null, quick: false })
  }
  next()
  const goes = s.rest(price)
  const from = s.see().y(price)
  const way: number[] = []
  for (let i = 0; i < 240; i++) {
    next()
    way.push(s.see().y(price))
    near(s.rest(price), goes, 0.5, `frame ${i}`)
  }
  near(s.see().y(price), goes, 0.1)
  assert.ok(Math.abs(from - goes) > 40, `it had ${(goes - from).toFixed(0)} to go`)
  // The price itself went another way there: that's what the ring did too, and shouldn't.
  assert.ok(way.some(y => Math.abs(y - goes) > 40))
  // While a hand holds something against the prices, they're where you see them.
  s.against(null, 0, 9)
  near(s.rest(price), s.see().y(price), 0.1)
})

test('where a price will stand at the end is known before the candles there are', () => {
  const cs = hours(400)
  const price = cs[399].c
  for (const box of [BOX, { x: 0, y: 132, w: 370, h: 300 }]) {
    const s = new Stand()
    s.place(box, { room: 130, dot: 10, step: 6 })
    // The phone's home while it tells its story: the candles so far, and the prices it asks for.
    s.look(looks(cs.slice(0, 300)))
    s.show([90, 110], 1 / 60)
    const goes = s.restAt(price, cs)
    assert.ok(Number.isFinite(goes))
    s.look(looks(cs))
    for (let i = 0; i < 400; i++) {
      s.tick(1 / 60)
      s.follow(1 / 60, { lines: [], near: [], price, quick: false })
    }
    near(s.see().y(price), goes, 0.1, `${box.w} wide`)
    near(s.rest(price), goes, 0.1)
  }
})

test('a new candle slides in; looking back, nothing moves', () => {
  const cs = hours(400)
  const s = standing(cs.slice(0, 399))
  const next = looks(cs)
  const x = s.see().when(cs[300].ts)
  s.look(next)
  near(s.see().when(cs[300].ts), x)
  s.tick(5)
  near(s.see().when(cs[300].ts), x - 8, 0.05)

  const back = standing(cs.slice(0, 399))
  back.grab()
  back.drag(240)
  back.settle()
  const y = back.see().when(cs[300].ts)
  back.look(next)
  near(back.see().when(cs[300].ts), y)
  back.tick(5)
  near(back.see().when(cs[300].ts), y, 0.05)
})

test('older candles joining on the left never move the picture', () => {
  const cs = hours(900)
  for (const pulled of [0, 900]) {
    const s = standing(cs.slice(500))
    s.grab()
    s.drag(pulled)
    const x = s.see().when(cs[700].ts)
    s.look(looks(cs))
    near(s.see().when(cs[700].ts), x, 1e-6, `pulled ${pulled}`)
    s.drag(10)
    near(s.see().when(cs[700].ts), x + 10, 1e-6)
  }
})

test('a clock of its own: it slides exactly one candle a candle, both ways', () => {
  const cs = hours(400)
  const s = standing()
  const end = cs[380].ts
  const at = (ms: number) => s.look(looks(cs.filter(c => c.ts <= ms), { at: ms }))
  at(end)
  s.tick(9)
  // The candle being made has only just begun, and it already stands clear of the dot.
  const gap = s.right() - s.see().when(end)
  near(gap, (0.9 - 3 / 8) * 8, 0.05)
  const x = s.see().when(cs[350].ts)
  for (const h of [0.25, 0.5, 1, 2.75, 1.5, -3]) {
    at(end + h * HOUR)
    s.tick(1 / 60)
    near(s.see().when(cs[350].ts), x - 8 * h, 0.05, `${h} h on`)
    near(s.right() - s.see().when(end + h * HOUR), gap, 0.05)
    assert.ok(s.see().x(s.cs.length) <= s.right() + 4, `${h} h on, it ends at ${s.see().x(s.cs.length)}`)
  }
})

test('two fingers: the candle between them stays between them', () => {
  const s = standing()
  const at = s.see().at(420)
  s.grip(420, 120)
  for (const [x, apart] of [[430, 160], [455, 240], [470, 300], [380, 90]] as const) {
    s.squeeze(x, apart)
    s.tick(1 / 60)
    near(s.see().at(x), at, 1e-6)
  }
  near(s.see().step, (8 * 90) / 120, 1e-9)
})

test('the wheel keeps the newest candle at now, and the candle under it further back', () => {
  const s = standing()
  s.zoomBy(1.6, null)
  for (let i = 0; i < 90; i++) s.tick(1 / 60)
  near(s.see().step, 12.8, 0.01)
  near(s.see().x(400), 783, 0.01)
  s.shove(700)
  const at = s.see().at(300)
  s.zoomBy(0.7, 300)
  for (let i = 0; i < 6; i++) {
    s.tick(1 / 60)
    near(s.see().at(300), at, 1e-6)
  }
  s.fit()
  for (let i = 0; i < 200; i++) s.tick(1 / 60)
  near(s.see().step, 8, 0.01)
  near(s.see().x(400), 783, 0.05)
  assert.equal(s.here, true)
})

test('let go near now and it goes home; let go with speed and it runs on, never past the ends', () => {
  const s = standing()
  s.grab()
  s.drag(18)
  s.drop(0)
  s.tick(5)
  assert.equal(s.pan.x, 0)
  s.grab()
  s.drag(300)
  s.drop(1800)
  const from = s.pan.x
  for (let i = 0; i < 400; i++) s.tick(1 / 60)
  near((s.pan.x - from) * 8, 1800 / 3.4, 12)
  s.grab()
  s.drop(5200)
  for (let i = 0; i < 40; i++) {
    s.grab()
    s.drop(5200)
    for (let k = 0; k < 60; k++) s.tick(1 / 60)
  }
  s.tick(9)
  assert.ok(s.see().x(0) < 783 && s.see().x(0) > 0)
})

test('another candle size keeps the moment you were looking at', () => {
  const cs = hours(1600)
  const day = cs.filter((_, i) => i % 4 === 0).map(c => ({ ...c, ts: Math.floor(c.ts / (4 * HOUR)) * 4 * HOUR }))
  const s = standing(cs)
  s.grab()
  s.drag(2400)
  s.settle()
  const right = s.see().time(s.right())
  s.look(looks(day, { tf: 4 * HOUR }))
  near(s.see().time(s.right()), right, HOUR)
  s.tick(9)
  near(s.see().time(s.right()), right, HOUR)
  near(s.see().step, 8, 0.01)
})

test('nothing you see leaves the chart while it finds its scale', () => {
  // A quarter of an hour at a time, with days that go somewhere and a spike now and then.
  const T = Math.floor(Date.now() / (24 * HOUR)) * 24 * HOUR
  let p = 100
  let seed = 7
  const any = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5
  const m15 = Array.from({ length: 9600 }, (_, i): Candle => {
    const o = p
    p = Math.max(40, p * (1 + any() * 0.012 + 0.0009 * Math.sin(i / 300)))
    const far = i % 97 === 0 ? 0.03 : 0.003
    return { ts: T - (9600 - i) * (HOUR / 4), o, c: p, h: Math.max(o, p) * (1 + far * Math.abs(any())), l: Math.min(o, p) * (1 - far * Math.abs(any())), v: 1 }
  })
  const of = { '15m': m15, '1h': folded(m15, HOUR), '4h': folded(m15, 4 * HOUR) }
  const step = { '15m': 6, '1h': 8, '4h': 8 }
  const ways = [['1h', '15m'], ['15m', '1h'], ['1h', '4h'], ['4h', '1h'], ['4h', '15m'], ['15m', '4h']] as const
  for (const box of [BOX, { x: 0, y: 150, w: 370, h: 330 }])
    for (const [a, b] of ways) {
      const s = new Stand()
      s.place(box, { room: 120, dot: 10, step: step[a] })
      const go = (tf: keyof typeof of) => s.look({ cs: of[tf], tf: SIZE_MS[tf], at: null, window: null, seen: null, since: null })
      // The other candles fade in, as the chart does it.
      const fresh = new Spring(1, 11, 0.004)
      const follow = () => s.follow(1 / 60, { lines: [], near: [], price: null, quick: false, fresh: fresh.x })
      go(a)
      follow()
      s.tick(9)
      for (let i = 0; i < 200; i++) follow()
      go(b)
      fresh.set(0)
      fresh.go(1)
      s.place(box, { room: 120, dot: 10, step: step[b] })
      const spans = [s.hi.x - s.lo.x]
      for (let i = 0; i < 180; i++) {
        s.tick(1 / 60)
        fresh.step(1 / 60)
        follow()
        const v = s.see()
        const shows = fading(v.box, v.box.x + v.box.w - s.col.x, 1, box.w < 560)
        for (let k = Math.max(0, Math.floor(v.at(v.box.x))); k < of[b].length; k++) {
          if (shows(v.x(k + 0.5)) * fresh.x < 0.999) continue
          const c = of[b][k]
          assert.ok(v.y(c.h) >= v.box.y - 0.01 && v.y(c.l) <= v.box.y + v.box.h + 0.01, `${a} to ${b}, frame ${i}: ${v.y(c.h).toFixed(1)} to ${v.y(c.l).toFixed(1)} in ${v.box.y} to ${v.box.y + v.box.h}`)
        }
        spans.push(v.hi - v.lo)
      }
      // And it glides there: never more than a quarter of the whole way in one frame.
      const way = Math.max(...spans) - Math.min(...spans)
      const most = Math.max(...spans.slice(1).map((x, i) => Math.abs(x - spans[i])))
      assert.ok(most < way / 4, `${a} to ${b}: ${(most / way).toFixed(2)} of the way in one frame`)
      // Where it ends up has nothing of the way there in it.
      for (let i = 0; i < 200; i++) follow()
      const v = s.see()
      assert.equal(v.lo, s.lo.x)
      const inView = of[b].slice(Math.floor(v.at(v.box.x)))
      assert.ok(v.hi - v.lo < (Math.max(...inView.map(c => c.h)) - Math.min(...inView.map(c => c.l))) * 1.2)
    }
})

test('the live price stands still while the candles change their size, when that is where it will stand', () => {
  // Far higher two months ago, and little waves since: what the home shows, and then Trade.
  const p = (k: number) => 60 + 40 * Math.max(0, 1 - k / 1400) + 2.4 * Math.sin((k - 1600) / 20 + 3.9)
  const end = Math.floor(Date.now() / (8 * HOUR)) * 8 * HOUR
  const h1 = Array.from({ length: 1600 }, (_, i): Candle => {
    const [o, c] = [p(i), p(i + 1)]
    return { ts: end - (1600 - i) * HOUR, o, c, h: Math.max(o, c) + 0.4, l: Math.min(o, c) - 0.4, v: 1 }
  })
  const price = h1[1599].c
  const s = new Stand()
  const fresh = new Spring(1, 11, 0.004)
  const go = (cs: Candle[], tf: number, step: number) => {
    s.look(looks(cs, { tf }))
    s.place(BOX, { room: 200, dot: 10, step })
  }
  const next = () => {
    s.tick(1 / 60)
    fresh.step(1 / 60)
    s.follow(1 / 60, { lines: [], near: [], price, quick: false, fresh: fresh.x })
    return s.see().y(price)
  }
  go(folded(h1, 8 * HOUR), 8 * HOUR, 5.5)
  for (let i = 0; i < 300; i++) next()
  const from = s.see().y(price)
  go(h1, HOUR, 8)
  fresh.set(0)
  fresh.go(1)
  const way = Array.from({ length: 300 }, next)
  near(way[299], from, 1)
  for (const [i, y] of way.entries()) near(y, from, 2, `frame ${i}`)
})

test('a hand that pulls the prices apart sees less, and nothing brings the rest back', () => {
  const s = standing()
  const follow = () => s.follow(1 / 60, { lines: [], near: [], price: null, quick: true })
  const was = s.see()
  s.stretch.set(0.4)
  for (let i = 0; i < 200; i++) follow()
  near((s.see().hi - s.see().lo) / (was.hi - was.lo), 0.4, 0.01)
})

test('a stretch of time: all of it is in view, and then back to now', () => {
  const cs = hours(400)
  const s = standing(cs)
  const window: [number, number] = [cs[300].ts, cs[340].ts]
  s.look(looks(cs, { window }))
  for (let i = 0; i < 200; i++) s.tick(1 / 60)
  const v = s.see()
  assert.ok(v.when(window[0]) > 80 && v.when(window[1]) < 783 * 0.8)
  assert.ok(v.when(window[1]) - v.when(window[0]) > 250)
  assert.ok(s.elsewhere)
  s.look(looks(cs))
  for (let i = 0; i < 200; i++) s.tick(1 / 60)
  near(s.see().x(400), 783, 0.05)
})

test('behind the home it goes back to now by itself', () => {
  const s = standing()
  s.grab()
  s.drag(500)
  s.settle()
  s.zoomBy(2, null)
  s.place(BOX, { quiet: 1 })
  s.tick(9)
  assert.equal(s.pan.x, 0)
  near(s.see().step, 8)
  assert.equal(s.working, false)
})

test('a trade that is still open is there from its entry on', () => {
  const cs = hours(400)
  const s = new Stand()
  s.place(BOX, { room: 200, dot: 10, step: null })
  s.look(looks(cs))
  const own = s.see().step
  s.look(looks(cs, { since: cs[395].ts }))
  s.tick(9)
  assert.equal(s.see().step, own)
  s.look(looks(cs, { since: cs[220].ts }))
  s.tick(9)
  assert.ok(s.see().step < own)
  assert.ok(s.see().when(cs[220].ts) >= 0)
  // So far back that candles wouldn't be candles any more: then it begins outside.
  s.look(looks(cs, { since: cs[2].ts }))
  s.tick(9)
  assert.equal(s.see().step, 3)
})

test('it needs older candles once you see where these end', () => {
  const s = standing(hours(300))
  assert.equal(s.needs(Date.now()), null)
  s.grab()
  s.drag(1700)
  s.settle()
  assert.ok(s.needs(Date.now()))
})

// ================================================================ the chart, with a canvas that only listens

function listening() {
  const calls: string[] = []
  const g = new Proxy({ font: '', globalAlpha: 1 } as Record<string, unknown>, {
    get: (o, k) => (k in o ? o[k as string] : k === 'measureText' ? (s: string) => ({ width: s.length * 7 }) : k === 'getTransform' ? () => ({ a: 2 }) : k === 'createLinearGradient' ? () => ({ addColorStop() {} }) : (...a: unknown[]) => void calls.push(`${String(k)} ${a.join(' ')}`)),
    set: (o, k, v) => ((o[k as string] = v), true),
  })
  return { g: g as unknown as CanvasRenderingContext2D, calls }
}
const CS = hours(400)
const LAST = CS[399].c
function working(given: Partial<ChartIn> = {}, how = {}) {
  const chart = createChart()
  const { g, calls } = listening()
  const said: ChartEvent[] = []
  chart.on(e => e.what !== 'wake' && said.push(e))
  let now = 1e7
  let t = now
  let scene: ChartIn = { market: 'pac-SOL', tf: '1h', candles: CS, price: LAST, pull: true, ...given }
  chart.place(BOX, { room: 200, dot: 10, step: 8, instant: true, ...how })
  chart.set(scene)
  const paint = (frames = 1, ms = 1000 / 60) => {
    let busy = false
    for (let i = 0; i < frames; i++) busy = chart.paint(g, (now += ms))
    return busy
  }
  const hand = (x: number, y: number, o: Partial<Press> = {}): Press => ({ id: 1, x, y, kind: 'mouse', t: (t = Math.max(t + 8, now)), ...o })
  const set = (more: Partial<ChartIn>) => chart.set((scene = { ...scene, ...more }))
  paint()
  return { chart, paint, hand, set, said, calls, rest: () => (paint(400), paint()) }
}

test('it rests when nothing moves, and wakes for a new price', () => {
  const { rest, paint, set } = working()
  assert.equal(rest(), false)
  set({ price: LAST * 1.001 })
  assert.equal(paint(), true)
  assert.equal(rest(), false)
  // The same things again are nothing new.
  let woke = 0
  const { chart, set: again } = working()
  chart.on(e => e.what === 'wake' && woke++)
  again({})
  assert.equal(woke, 0)
})

test('where pictures are slow to come, things still arrive on time', () => {
  const { chart, paint, set, rest } = working()
  rest()
  set({ price: LAST * 1.004 })
  assert.equal(paint(1, 5000), true)
  const from = chart.dot().y
  // A rest is no slow frame: the first step after one is small.
  assert.ok(Math.abs(from - chart.y(LAST)) < Math.abs(chart.y(LAST * 1.004) - chart.y(LAST)) * 0.2, `${from}`)
  paint(10, 400)
  near(chart.dot().y, chart.y(LAST * 1.004), 0.5)
})

test('x and y are true for the picture on screen, until the next one', () => {
  const { chart, paint, set, rest } = working()
  rest()
  const x = chart.x(CS[380].ts)
  const y = chart.y(100)
  near(chart.time(x), CS[380].ts, 1)
  near(chart.price(y), 100, 1e-9)
  near(chart.x(CS[380].ts + HOUR / 2) - x, 4, 1e-9)
  set({ candles: [...hours(300, CS[0].ts - HOUR), ...CS] })
  near(chart.x(CS[380].ts), x, 1e-9)
  paint()
  near(chart.x(CS[380].ts), x, 1e-6)
  assert.ok(chart.x(Date.now() + 30 * 24 * HOUR) > 5000)
})

test('the dot is at the live price, under the finger from its first pixel, and springs back', () => {
  const { chart, paint, hand, said, rest } = working()
  rest()
  const at = chart.dot()
  near(at.x, 800)
  near(at.y, chart.y(LAST), 1e-6)
  assert.equal(at.a, 1)
  assert.deepEqual(chart.hit(at.x + 6, at.y - 4, 'touch'), { on: 'dot' })
  assert.equal(chart.down(hand(at.x + 6, at.y - 4, { kind: 'touch' })), true)
  assert.equal(chart.holding, true)
  chart.move(hand(at.x + 6, at.y - 3, { kind: 'touch' }))
  paint()
  near(chart.dot().y, at.y + 1, 1e-6)
  chart.move(hand(at.x + 6, at.y + 56, { kind: 'touch' }))
  paint()
  near(chart.dot().y, at.y + 60, 1e-6)
  const pull = said.filter(e => e.what === 'pull')
  assert.equal(pull[0].phase, 'start')
  assert.equal(pull.at(-1)!.side, 'long')
  near(pull.at(-1)!.stop!, chart.price(at.y + 60), 1e-9)
  near(pull.at(-1)!.target! - LAST, LAST - pull.at(-1)!.stop!, 1e-9)
  // The words on them can be counted from the trade they belong to: the one this pull is making.
  const made = chart.handles()[2].trade!
  assert.deepEqual([made.side, made.entry, made.stop], ['long', LAST, pull.at(-1)!.stop])
  // Its lines are there to read, without handles of their own while the finger is down.
  assert.deepEqual(chart.handles().map(h => [h.key, h.bare]), [['dot', false], ['target', true], ['stop', true]])
  chart.up(hand(at.x + 6, at.y + 56, { kind: 'touch' }))
  assert.equal(said.at(-1)!.what === 'pull' && (said.at(-1) as { phase: string }).phase, 'end')
  let past = 0
  for (let i = 0; i < 60; i++) {
    paint()
    past = Math.min(past, chart.dot().y - chart.y(LAST))
  }
  assert.ok(past < -2, 'it goes a little past')
  near(chart.dot().y, chart.y(LAST), 0.2)
})

test('the handles of a trade that closes fade where its lines are, and nobody can take hold of them', () => {
  const trade: OnChart = { kind: 'open', by: 'you', id: 'x', side: 'long', entry: LAST * 0.99, stop: LAST * 0.97, target: LAST * 1.04, openedAt: CS[390].ts, moves: ['stop', 'target'] }
  const { chart, paint, set, rest } = working({ trade, pull: false })
  rest()
  const was = chart.handles()
  assert.deepEqual(was.map(h => [h.key, h.gone ?? false]), [['target', false], ['stop', false]])
  assert.deepEqual(chart.hit(was[1].x, was[1].y, 'touch'), { on: 'line', part: 'stop' })
  // It's on its way out before it's closed: from there on nothing can be moved.
  set({ trade: { ...trade, moves: [] } })
  paint(2)
  const now = chart.handles()
  assert.deepEqual(now.map(h => [h.key, h.gone ?? false]), [['target', true], ['stop', true]])
  near(now[1].y, was[1].y, 0.5)
  assert.ok(now[1].a > 0.5 && now[1].a < 1, `${now[1].a}`)
  assert.notEqual(chart.hit(now[1].x, now[1].y, 'touch')?.on, 'line')
  // And closed: its lines stay where they are, and don't begin again.
  set({ trade: { ...trade, kind: 'past', id: 'x closed', exit: LAST, closedAt: Date.now(), moves: undefined } })
  paint(6)
  const last = chart.handles()
  assert.ok(last[1].a < now[1].a && last[1].a > 0, `${last[1].a}`)
  paint(12)
  assert.deepEqual(chart.handles(), [])
  // Someone else's trade in its place takes none of them along.
  set({ trade })
  rest()
  set({ trade: { ...trade, by: 'agent', id: 'y', side: 'short', stop: LAST * 1.02, target: LAST * 0.95, moves: [] } })
  paint()
  assert.deepEqual(chart.handles(), [])
})

test('on a page without a chart there is nothing of it left to take hold of', () => {
  const trade: OnChart = { kind: 'open', by: 'you', id: 'x', side: 'long', entry: LAST * 0.99, stop: LAST * 0.97, target: LAST * 1.04, openedAt: CS[390].ts, moves: ['stop', 'target'] }
  const { chart, paint, hand, set, said, rest } = working({ trade, marks: [{ id: 9, kind: 'level', price: LAST * 0.985 }], chosen: 9, pull: false })
  chart.seen(1, true)
  rest()
  const was = chart.handles()
  assert.deepEqual(was.map(h => [h.key, h.a > 0.99, h.gone ?? false]), [['target', true, false], ['stop', true, false], ['mark:9:p', true, false]])
  // The stop is in your hand as the page goes: it's let go, and stays where it was.
  assert.equal(chart.down(hand(was[1].x, was[1].y, { on: 'stop' })), true)
  chart.move(hand(was[1].x, was[1].y + 30))
  chart.seen(0.6, false)
  paint()
  assert.equal(chart.holding, false)
  assert.equal((said.filter(e => e.what === 'line').at(-1) as { phase: string }).phase, 'cancel')
  for (const h of chart.handles()) assert.ok(h.gone && h.a <= 0.6, `${h.key} ${h.a}`)
  assert.equal(chart.hit(was[0].x, was[0].y, 'touch'), null)
  assert.equal(chart.hit(300, chart.y(LAST)), null)
  assert.equal(chart.down(hand(300, chart.y(LAST))), false)
  assert.equal(chart.wheel({ x: 300, y: 300, dx: 0, dy: 40, pinch: false, t: 1 }), false)
  assert.equal(chart.key({ key: 'ArrowLeft', shiftKey: false }), false)
  chart.seen(0, false)
  assert.deepEqual(chart.handles(), [])
  // Nor is there a dot to pull, though the page had one.
  set({ trade: null, pull: true })
  assert.deepEqual(chart.handles(), [])
  // And back again, it comes with the chart.
  set({ trade, pull: false })
  chart.seen(0.3, true)
  paint()
  const back = chart.handles().find(h => h.key === 'stop')!
  assert.ok(!back.gone && back.a <= 0.3 && back.a >= 0, `${back.a}`)
})

test('a trade that has just closed still runs into you, and lets go once, without a jump', () => {
  const clock = Date.now
  try {
    const at = clock()
    const trade: OnChart = { kind: 'past', by: 'you', id: 'x', side: 'long', entry: CS[380].c, exit: LAST, stop: LAST * 0.9, target: LAST * 1.1, openedAt: CS[380].ts, closedAt: at }
    const over = (more: Partial<ChartIn> = {}, how = {}) => {
      const made = working({ trade, pull: false, ...more }, how)
      const { chart, paint, calls } = made
      made.rest()
      const end = () => chart.way(trade).at(-1)!
      return {
        ...made,
        end,
        /** How far its end is from you. */
        off: () => Math.hypot(end()[0] - chart.dot().x, end()[1] - chart.dot().y),
        /** Something round is painted where it ended. */
        mark: () => {
          calls.length = 0
          paint()
          return calls.some(c => c.startsWith('arc ') && Math.hypot(Number(c.split(' ')[1]) - chart.x(at), Number(c.split(' ')[2]) - chart.y(LAST)) < 1)
        },
      }
    }
    const later = (k: number) => [...CS, ...Array.from({ length: k }, (_, i) => ({ ts: CS[399].ts + (i + 1) * HOUR, o: LAST, c: LAST, h: LAST, l: LAST, v: 1 }))]

    // The next candle leaves it as it is, and the one after that doesn't.
    const one = over()
    near(one.off(), 0, 0.01)
    assert.equal(one.mark(), false, 'no second dot beside yours')
    let most = 0
    for (const k of [1, 2]) {
      Date.now = () => at + k * HOUR
      one.set({ candles: later(k) })
      let was = one.end()[0] - one.chart.x(at)
      for (let i = 0; i < 120; i++) {
        one.paint()
        const is = one.end()[0] - one.chart.x(at)
        most = Math.max(most, Math.abs(is - was))
        was = is
      }
      if (k === 1) near(one.off(), 0, 0.01)
    }
    near(one.end()[0], one.chart.x(at), 0.01)
    near(one.end()[1], one.chart.y(LAST), 0.01)
    assert.equal(one.mark(), true, 'now it has its own end')
    assert.ok(most < 6, `${most}`)
    Date.now = clock

    // The price goes somewhere else: it doesn't follow. And it doesn't come back to you when the price does.
    const two = over()
    two.set({ price: LAST * 1.04 })
    two.paint(200)
    near(two.end()[0], two.chart.x(at), 0.01)
    two.set({ price: LAST })
    two.paint(200)
    near(two.end()[0], two.chart.x(at), 0.01)

    // Where the page looks at its own stretch of time, and where there's no dot, it ends where it ended.
    const three = over({ window: [CS[300].ts, CS[390].ts] })
    near(three.end()[0], three.chart.x(at), 0.01)
    const four = over({}, { dot: 0 })
    near(four.end()[0], four.chart.x(at), 0.01)
    assert.equal(four.mark(), true)
  } finally {
    Date.now = clock
  }
})

test('words over a finger have the price’s thin line out of their way', () => {
  const thin = (kind: Press['kind'], down: number) => {
    const { chart, paint, hand, calls, rest } = working()
    rest()
    const at = chart.dot()
    chart.down(hand(at.x, at.y, { kind }))
    for (let i = 1; i <= 8; i++) chart.move(hand(at.x, at.y + (down * i) / 8, { kind })), paint(12)
    calls.length = 0
    paint()
    const y = chart.y(LAST)
    return calls.some(c => {
      const [what, x0, y0, w, h] = c.split(' ')
      return what === 'fillRect' && Math.abs(Number(x0) - at.x - 18) < 0.5 && Math.abs(Number(y0) - y) < 1.5 && Number(w) > 40 && Number(h) < 1.5
    })
  }
  assert.equal(thin('touch', OVER), false, 'they stand on it')
  assert.equal(thin('touch', OVER + 40), true, 'they stand under it')
  assert.equal(thin('mouse', OVER), true, 'beside a mouse they stand on the other side')
})

test('words over a finger never cut another handle in two, or lie over its words', () => {
  const { chart, paint, hand, set, rest } = working()
  rest()
  const step = (chart.y(LAST) - chart.y(LAST * 1.001)) / (LAST * 0.001)
  const at = (px: number) => LAST - px / step
  // A target so close to the price that its handle stands beside the way, and a stop further down.
  set({ trade: { kind: 'draft', by: 'you', side: 'long', entry: LAST, stop: at(70), target: at(-26), moves: ['stop', 'target'] } })
  rest()
  const of = (k: string) => chart.handles().find(h => h.key === k)!
  const [x, y] = [of('stop').x, of('stop').y]
  assert.ok(of('target').x > x + 3 && !of('target').bare && of('target').a > 0.99)
  chart.down(hand(x, y, { kind: 'touch', on: 'stop' }))
  let [knob, words] = [0, 0]
  for (let up = 0; up <= 64; up += 2) {
    chart.move(hand(x, y - up, { kind: 'touch' }))
    paint(20)
    const [s, t] = [of('stop'), of('target')]
    assert.ok(s.covered && !s.bare && s.a > 0.99)
    const over = s.y - OVER
    if (t.a > 0.5 && !t.bare && t.x > s.x + 3) assert.ok(Math.abs(t.y - over) >= 22.5, `its handle, ${up} px up`)
    else knob++
    if (t.a > 0.5) assert.ok(Math.abs(t.y - 25 - over) >= 20, `its words, ${up} px up`)
    else words++
  }
  assert.ok(knob > 3 && words > 3, `${knob} ${words}`)
  chart.up(hand(x, y - 64, { kind: 'touch' }))
  rest()
  assert.ok(!of('target').bare && of('target').a > 0.99)
})

test('before the first candles there is no dot, and then it is at its price at once', () => {
  const { chart, paint, set } = working({ candles: null })
  assert.equal(chart.dot().a, 0)
  assert.equal(chart.hit(800, 300, 'touch'), null)
  set({ candles: CS })
  paint()
  assert.equal(chart.dot().a, 1)
  near(chart.dot().y, chart.y(LAST), 1e-6)
  assert.deepEqual(chart.hit(chart.dot().x, chart.dot().y, 'touch'), { on: 'dot' })
})

test('while it dips by itself the dot can be taken where it is and where it was, and comes to your hand', () => {
  const { chart, paint, hand, said, rest } = working()
  rest()
  const at = chart.dot()
  chart.nudge()
  paint(33)
  const low = chart.dot()
  assert.ok(low.y > at.y + 36, 'it dips')
  const h = chart.handles()[0]
  assert.equal(h.key, 'dot')
  for (const y of [at.y, low.y]) {
    assert.ok(Math.abs(h.y - y) < 24, 'both places are under its handle')
    assert.deepEqual(chart.hit(at.x, y, 'touch'), { on: 'dot' })
  }
  // A mouse comes onto it: it goes back to its price, and doesn't dip again by itself.
  chart.move(hand(low.x, low.y, { on: 'dot' }))
  paint(2)
  assert.ok(chart.dot().y < low.y && chart.dot().y > at.y, 'on its way, without a jump')
  rest()
  near(chart.dot().y, at.y, 0.2)
  assert.deepEqual(said.filter(e => e.what === 'pull'), [])
})

test('told to stop, it leaves off in the middle of a dip', () => {
  const { chart, paint, rest } = working()
  rest()
  const at = chart.dot().y
  chart.nudge(3)
  paint(33)
  const low = chart.dot().y
  assert.ok(low > at + 36)
  chart.nudge(0)
  paint(2)
  assert.ok(chart.dot().y < low && chart.dot().y > at, 'on its way, without a jump')
  assert.equal(rest(), false)
  near(chart.dot().y, at, 0.2)
})

test('pulled up it is short; back at the price it is nothing; Escape takes it back', () => {
  const { chart, paint, hand, said, rest } = working()
  rest()
  const at = chart.dot()
  chart.down(hand(at.x, at.y))
  chart.move(hand(at.x, at.y - 70))
  assert.equal((said.at(-1) as { side: string }).side, 'short')
  chart.move(hand(at.x, at.y - 2))
  assert.equal((said.at(-1) as { side: string | null }).side, null)
  chart.move(hand(at.x, at.y + 70))
  assert.equal(chart.key({ key: 'Escape', shiftKey: false }), true)
  assert.deepEqual(said.at(-1), { what: 'pull', phase: 'cancel', side: null, stop: null, target: null })
  assert.equal(chart.holding, false)
  assert.equal(rest(), false)
  assert.equal(chart.handles().length, 1)
  void paint
})

test('further than a stop can go, the dot gives way and the stop stays at its limit', () => {
  const { chart, paint, hand, said, rest } = working({ aim: (_, stop, p) => ({ stop: Math.max(stop, p * 0.98), target: p * 1.05 }) })
  rest()
  const at = chart.dot()
  chart.down(hand(at.x, at.y))
  chart.move(hand(at.x, at.y + 140))
  paint()
  near((said.at(-1) as { stop: number }).stop, LAST * 0.98)
  const limit = chart.y(LAST * 0.98)
  assert.ok(chart.dot().y > limit && chart.dot().y < limit + 26)
  // What it would lose is said clear of the dot in your hand, not of the line it stopped at.
  near(chart.handles().find(h => h.key === 'stop')!.y, chart.dot().y)
})

test('what runs from your price has its room: as far as the page says, and on a phone for a second row of words', () => {
  const short: OnChart = { kind: 'draft', by: 'you', side: 'short', entry: LAST, stop: LAST * 1.01, target: null, moves: ['stop'] }
  const { chart, set, rest } = working({ trade: short, pull: false })
  rest()
  const { xe, y0, y1, times } = chart.ends()
  assert.ok(xe > 900 && xe < 1000 && y0 >= 100 && y1 <= 500 && times > y1, JSON.stringify(chart.ends()))
  const low = chart.price(y1) * 0.97
  set({ reach: low })
  rest()
  assert.ok(chart.y(low) < y1 - 12 && chart.y(short.stop!) > y0, `${chart.y(low)} of ${y1}`)
  // Without a trade there's nothing on its way there.
  set({ trade: null })
  rest()
  assert.ok(chart.y(low) > y1)

  const phone = (rows: boolean) => {
    const w = working({ pull: false, rows })
    w.chart.place({ x: 0, y: 176, w: 370, h: 300 }, { room: 130, dot: 8, step: 5, instant: true })
    w.rest()
    const stop = w.chart.price(w.chart.ends().y1) * 0.98
    w.set({ trade: { ...short, side: 'long', stop } })
    w.rest()
    return w.chart.ends().y1 - w.chart.y(stop)
  }
  near(phone(false), 42, 1.5)
  near(phone(true), 56, 1.5)
})

test('where leverage closes you out is said in words only clear of what your stop would lose; its price is there all the same', () => {
  const at = (stop: number, side: 'long' | 'short', phone: boolean, h: number) => {
    const k = side === 'long' ? 1 : -1
    const trade: OnChart = { kind: 'draft', by: 'you', side, entry: LAST, stop: LAST * (1 - k * stop), target: null, liq: LAST * (1 - k * 0.07), moves: ['stop'] }
    const w = working({ pull: false, rows: true, trade })
    if (phone) w.chart.place({ x: 0, y: 176, w: 370, h }, { room: 130, dot: 8, step: 5, instant: true })
    else w.chart.place({ ...BOX, h }, { room: 200, dot: 10, step: 8, instant: true })
    w.rest()
    w.calls.length = 0
    w.paint()
    const q = w.chart.handles().find(h => h.key === 'stop')!
    const said = w.calls.filter(c => /^fillText (Liquidation|[\d.]+% away)/.test(c)).map(c => Number(c.split(' ').at(-1)))
    const [one, two] = [q.y + (q.below ? 25 : -25), q.y + (q.below ? 44 : -44)]
    for (const y of said) assert.ok(Math.min(Math.abs(y - one), Math.abs(y - two)) > 15, `${side} ${stop} ${phone ? 'phone' : 'laptop'} ${h}: ${y} beside ${one} and ${two}`)
    return said.length > 0
  }
  const seen = new Set<boolean>()
  for (const side of ['long', 'short'] as const) for (const [phone, h] of [[true, 90], [true, 300], [false, 160], [false, 400]] as const) for (const stop of [0.004, 0.01, 0.02, 0.04, 0.055, 0.065]) seen.add(at(stop, side, phone, h))
  assert.deepEqual([...seen].sort(), [false, true], 'there when there is room, and only then')
})

test('a line that waits at an edge has its words inside, where the candles leave them room', () => {
  const open = (side: 'long' | 'short', stop: number, target: number): OnChart => ({ kind: 'open', by: 'you', side, entry: LAST, stop: LAST * stop, target: LAST * target, openedAt: CS[380].ts, moves: ['stop', 'target'] })
  const at = (w: ReturnType<typeof working>, key: string) => w.chart.handles().find(h => h.key === key)!
  for (const phone of [false, true]) {
    const box = phone ? { x: 0, y: 176, w: 370, h: 300 } : BOX
    const [top, bottom] = [box.y, box.y + box.h]
    for (const [side, stop, target, far] of [['long', 0.97, 3, 'target'], ['short', 1.03, 0.3, 'target'], ['long', 0.4, 1.03, 'stop'], ['short', 2.4, 0.97, 'stop']] as const) {
      const w = working({ pull: false, rows: true, trade: open(side, stop, target) })
      w.chart.place(box, phone ? { room: 130, dot: 8, step: 5, instant: true } : { room: 200, dot: 10, step: 8, instant: true })
      w.rest()
      for (const key of ['stop', 'target']) {
        const q = at(w, key)
        const under = (key === 'stop') === (side === 'long')
        const what = `${side} ${key} ${phone ? 'phone' : 'laptop'}`
        assert.equal(q.turning, undefined, what)
        if (key === far) {
          near(q.y, under ? bottom + 6 : top - 6, 0.01, what)
          assert.equal(q.below, !under, `${what} waits at the edge`)
          // Both its rows are inside, and no candle in view comes that far.
          const row = q.y + (q.below ? 44 : -44)
          assert.ok(row > top + 8 && row < bottom - 8, what)
          const seen = CS.filter(c => w.chart.x(c.ts) > box.x + 80)
          const candle = w.chart.y(under ? Math.min(...seen.map(c => c.l)) : Math.max(...seen.map(c => c.h)))
          assert.ok(under ? candle < row - 5 : candle > row + 5, `${what}: ${candle} beside ${row}`)
        } else {
          near(q.y, w.chart.y(LAST * (key === 'stop' ? stop : target)), 0.01, what)
          assert.equal(q.below, under, `${what} is in its place`)
        }
      }
    }
  }
  // Drawn in, its words are where they belong from the first picture on. Moved to where it's seen, they change sides out of sight.
  const w = working({ pull: false })
  w.rest()
  w.set({ trade: open('long', 0.97, 3) })
  for (let i = 0; i < 90; i++) {
    w.paint()
    const q = at(w, 'target')
    if (q?.a > 0.05) assert.deepEqual([q.below, q.turning], [true, undefined], `picture ${i}`)
  }
  w.set({ trade: open('long', 0.97, 1.02) })
  let was = at(w, 'target')
  let hid = 0
  for (let i = 0; i < 200; i++) {
    w.paint()
    const q = at(w, 'target')
    if (q.turning) hid++
    if (q.below !== was.below) assert.ok(q.turning && hid > 5, 'it turns out of sight')
    was = q
  }
  assert.deepEqual([was.below, was.turning], [false, undefined])
  assert.ok(hid > 5 && hid < 40, `${hid} pictures`)
  // In a hand its words stay on their side, however near the edge it takes the line, and over a finger they're over the finger.
  w.rest()
  const from = at(w, 'target')
  w.chart.down(w.hand(from.x, from.y, { on: 'target' }))
  for (let i = 1; i <= 80; i++) {
    w.chart.move(w.hand(from.x, from.y + (BOX.y + 4 - from.y) * Math.min(1, i / 30)))
    w.paint()
    assert.deepEqual([at(w, 'target').below, at(w, 'target').turning], [false, undefined], `moved ${i}`)
  }
  assert.ok(at(w, 'target').y < BOX.y + 20)
  w.chart.up(w.hand(from.x, BOX.y + 4))
  w.rest()
  w.set({ trade: open('long', 0.97, 3) })
  w.rest()
  const q = at(w, 'target')
  assert.equal(q.below, true)
  w.chart.down(w.hand(q.x, q.y, { on: 'target', kind: 'touch' }))
  w.chart.move(w.hand(q.x, q.y + 30, { kind: 'touch' }))
  w.paint(3)
  assert.deepEqual([at(w, 'target').covered, at(w, 'target').below], [true, false])
  w.chart.up(w.hand(q.x, q.y + 30, { kind: 'touch' }))
})

test('an order whose target waits at the edge: its own words stay clear of those', () => {
  const order = (entry: number): OnChart => ({ kind: 'order', by: 'you', side: 'short', entry: LAST * entry, stop: LAST * entry * 1.01, target: LAST * 0.2, moves: ['stop', 'target', 'entry'] })
  const w = working({ pull: true, rows: true, trade: order(1.01) })
  w.rest()
  const [entry, target] = ['entry', 'target'].map(k => w.chart.handles().find(h => h.key === k)!)
  assert.equal(target.below, false, 'inside, at the lower edge')
  near(entry.gap!, Math.abs(entry.y - target.y) - 44, 0.01)
})

test('a trade that is open has its lines, and only the ones named can be moved', () => {
  const trade: OnChart = { kind: 'open', by: 'you', side: 'long', entry: LAST * 0.99, stop: LAST * 0.97, target: LAST * 1.04, liq: LAST * 0.7, openedAt: CS[380].ts, moves: ['stop'] }
  const { chart, paint, hand, set, said, rest } = working({ trade })
  rest()
  assert.deepEqual(chart.handles().map(h => h.key), ['stop'])
  const h = chart.handles()[0]
  near(h.y, chart.y(LAST * 0.97), 0.01)
  assert.notEqual(chart.hit(chart.dot().x, chart.dot().y)?.on, 'dot', 'no dot to pull while a trade runs')
  chart.down(hand(h.x + 3, h.y + 5, { on: 'stop' }))
  chart.move(hand(h.x + 3, h.y - 15))
  paint()
  near(chart.handles()[0].y, h.y - 20, 0.01)
  // The page still says the old price: the hand knows better.
  set({ price: LAST * 1.0001 })
  paint()
  near(chart.handles()[0].y, h.y - 20, 0.6)
  chart.up(hand(h.x + 3, h.y - 15))
  const end = said.at(-1) as { phase: string; price: number }
  assert.equal(end.phase, 'end')
  near(end.price, chart.price(h.y - 20), 1e-3)
  // The exchange said no: the page gives the old price again, and the line goes back.
  rest()
  near(chart.handles()[0].price, LAST * 0.97, 1e-3)
  // It never crosses the price, however far you go.
  chart.down(hand(h.x, chart.handles()[0].y, { on: 'stop' }))
  chart.move(hand(h.x, 100))
  assert.ok((said.at(-1) as { price: number }).price < LAST * 1.0001)
})

test('a line in your hand sticks to what the page says is near', () => {
  const trade: OnChart = { kind: 'draft', by: 'you', side: 'long', entry: LAST, stop: LAST * 0.97, target: LAST * 1.04, moves: ['stop', 'target'] }
  const level = LAST * 0.96
  const { chart, hand, said, rest } = working({ trade, catch: (part, p) => (part === 'stop' && Math.abs(p / level - 1) < 0.003 ? level : p) })
  rest()
  const h = chart.handles().find(q => q.key === 'stop')!
  chart.down(hand(h.x, h.y, { on: 'stop' }))
  chart.move(hand(h.x, chart.y(LAST * 0.9615)))
  assert.equal((said.at(-1) as { price: number }).price, level)
  chart.move(hand(h.x, chart.y(LAST * 0.95)))
  near((said.at(-1) as { price: number }).price, LAST * 0.95, 1e-6)
})

test('a line that is tapped and not moved says so, by hand and by Enter; one held for a while says nothing', () => {
  const trade: OnChart = { kind: 'draft', by: 'you', side: 'long', entry: LAST, stop: LAST * 0.97, target: LAST * 1.04, moves: ['stop', 'target'] }
  const { chart, hand, said, rest } = working({ trade })
  rest()
  const h = chart.handles().find(q => q.key === 'target')!
  const press = hand(h.x, h.y, { on: 'target' })
  chart.down(press)
  chart.up({ ...press, t: press.t + 90 })
  assert.deepEqual(said.at(-1), { what: 'tap', part: 'target' })
  near(chart.handles().find(q => q.key === 'target')!.price, LAST * 1.04, 1e-6)
  const n = said.length
  chart.down({ ...press, t: press.t + 200 })
  chart.up({ ...press, t: press.t + 2200 })
  assert.equal(said.slice(n).some(e => e.what === 'tap' || e.what === 'line'), false)
  chart.push('stop', { tap: true })
  assert.deepEqual(said.at(-1), { what: 'tap', part: 'stop' })
})

/** What it says of an order's line, and where its three lines stand. */
type Moved = { what: 'line'; phase: string; part: string; price: number; stop?: number | null; target?: number | null }
const WAITS: OnChart = { kind: 'order', by: 'you', side: 'long', entry: LAST * 0.98, stop: LAST * 0.96, target: LAST * 1.02, moves: ['entry', 'stop', 'target'], bounds: { entry: [LAST * 0.5, LAST * 0.999] }, tick: 0.01 }

test('an order that waits is moved whole: its stop and its target go along, as far from its price as they were', () => {
  const { chart, paint, hand, set, said, rest } = working({ trade: WAITS })
  rest()
  const at = (k: string) => chart.handles().find(h => h.key === k)!
  assert.deepEqual(chart.handles().map(h => h.key).sort(), ['dot', 'entry', 'stop', 'target'], 'and the dot can still be pulled')
  near(at('entry').y, chart.y(WAITS.entry), 0.01)
  assert.ok(at('entry').x > chart.dot().x + 20, 'its handle stands beside the upright line')
  const { x, y } = at('entry')
  const down = chart.y(LAST * 0.965) - y
  chart.down(hand(x, y, { on: 'entry' }))
  for (const k of [0.3, 0.7, 1]) {
    chart.move(hand(x, y + down * k))
    paint()
    const e = said.at(-1) as Moved
    assert.deepEqual([e.what, e.part], ['line', 'entry'])
    near(e.stop! / e.price, 0.96 / 0.98, 2e-4)
    near(e.target! / e.price, 1.02 / 0.98, 2e-4)
    for (const p of [e.price, e.stop!, e.target!]) near(Math.round(p / 0.01) * 0.01, p, 1e-9, 'on one of the market’s own prices')
    // All three are where it says, in this very picture.
    near(at('entry').price, e.price, 1e-6)
    near(at('stop').price, e.stop!, 1e-6)
    near(at('target').price, e.target!, 1e-6)
  }
  // The page still says the old prices while your hand is on it: the hand knows better.
  set({ price: LAST * 1.0001 })
  paint()
  near(at('stop').price, (said.filter(e => e.what === 'line').at(-1) as Moved).stop!, 1e-6)
  chart.up(hand(x, y + down))
  const end = said.filter(e => e.what === 'line').at(-1) as Moved
  assert.equal(end.phase, 'end')
  near(end.price, LAST * 0.965, 0.02)
  // The page has it now: nothing jumps.
  const was = [at('entry').price, at('stop').price, at('target').price]
  set({ trade: { ...WAITS, entry: end.price, stop: end.stop!, target: end.target! } })
  paint()
  assert.deepEqual([at('entry').price, at('stop').price, at('target').price].map(p => p.toFixed(6)), was.map(p => p.toFixed(6)))
  rest()
  near(at('stop').price, end.stop!, 1e-6)
})

test('the words at its price know how far off its target is, and over a finger they need not', () => {
  const { chart, hand, set, rest } = working({ trade: WAITS })
  rest()
  const at = (k: string) => chart.handles().find(h => h.key === k)!
  near(at('entry').gap!, at('entry').y - at('target').y, 1e-9)
  assert.equal(at('stop').gap, undefined, 'the stop has its words on its other side')
  chart.down(hand(at('entry').x, at('entry').y, { on: 'entry', kind: 'touch' }))
  chart.move(hand(at('entry').x, at('entry').y + 20, { kind: 'touch' }))
  assert.equal(at('entry').covered, true)
  assert.equal(at('entry').gap, undefined)
  chart.up({ ...hand(at('entry').x, at('entry').y, { kind: 'touch' }), lost: true })
  set({ trade: { ...WAITS, target: null, moves: ['entry', 'stop'] } })
  rest()
  assert.equal(at('entry').gap, undefined, 'and without one there is nothing in their way')
})

test('moved back and forth it comes back to where it was, and Escape puts all three lines back', () => {
  const { chart, paint, hand, said, rest } = working({ trade: WAITS })
  rest()
  const at = (k: string) => chart.handles().find(h => h.key === k)!
  const { x, y } = at('entry')
  chart.down(hand(x, y, { on: 'entry' }))
  for (const dy of [12, 40, -5, 33, 0]) chart.move(hand(x, y + dy))
  const back = said.at(-1) as Moved
  near(back.price, WAITS.entry, 0.011)
  near(back.stop!, WAITS.stop!, 0.011)
  near(back.target!, WAITS.target!, 0.011)
  chart.move(hand(x, y + 40))
  paint()
  assert.equal(chart.key({ key: 'Escape', shiftKey: false }), true)
  const e = said.at(-1) as Moved
  assert.deepEqual([e.phase, e.price, e.stop, e.target], ['cancel', WAITS.entry, WAITS.stop, WAITS.target])
  rest()
  for (const k of ['entry', 'stop', 'target'] as const) near(at(k).price, WAITS[k]!, 1e-6)
})

test('it keeps to its own side of the price, and so close to it that it would open at once it can’t go', () => {
  const { chart, hand, said, rest } = working({ trade: WAITS })
  rest()
  const at = chart.handles().find(h => h.key === 'entry')!
  chart.down(hand(at.x, at.y, { on: 'entry' }))
  chart.move(hand(at.x, chart.y(LAST * 1.02)))
  const e = said.at(-1) as Moved
  assert.ok(e.price <= LAST * 0.999 && e.price > LAST * 0.998, `${e.price} of ${LAST}`)
  assert.ok(e.stop! < e.price)
})

test('by the keys it moves whole too, from where the first press found it', () => {
  const { chart, set, said, rest } = working({ trade: WAITS })
  rest()
  for (let i = 0; i < 12; i++) chart.push('entry', { up: i % 2 ? 1 : -1 })
  const same = said.at(-1) as Moved
  near(same.price, WAITS.entry, 0.03)
  near(same.stop!, (WAITS.stop! * same.price) / WAITS.entry, 0.011, 'one press after another adds up to nothing')
  chart.push('entry', { up: -1, far: true })
  const far = said.at(-1) as Moved
  near(far.price, same.price - LAST * 0.01, 0.02)
  near(far.stop! / far.price, 0.96 / 0.98, 2e-4)
  chart.push('entry', { end: true })
  const end = said.at(-1) as Moved
  assert.deepEqual([end.phase, end.price, end.stop, end.target], ['end', far.price, far.stop, far.target])
  set({ trade: { ...WAITS, entry: end.price, stop: end.stop!, target: end.target! } })
  rest()
  near(chart.handles().find(h => h.key === 'target')!.price, far.target!, 1e-6)
  // A stop is moved alone, as ever, and says nothing of the others.
  chart.push('stop', { up: 1 })
  assert.equal((said.at(-1) as Moved).target, undefined)
})

test('moved down to the edge, the chart opens so that its stop stays in the picture', () => {
  const { chart, paint, hand, rest } = working({ trade: WAITS })
  rest()
  const at = (k: string) => chart.handles().find(h => h.key === k)!
  const { x, y } = at('entry')
  const { y1 } = chart.ends()
  assert.ok(at('stop').y < y1)
  chart.down(hand(x, y, { on: 'entry' }))
  // The finger stays well inside, and its stop would be under the edge.
  const to = y1 - 40
  chart.move(hand(x, to))
  paint()
  const before = at('stop').y
  paint(90)
  assert.ok(at('stop').y < before - 4 || before < y1 - 30, `${before} and then ${at('stop').y} of ${y1}`)
  assert.ok(at('stop').y <= y1 + 1, `its stop is at ${at('stop').y}, and the prices end at ${y1}`)
  near(at('entry').y, to, 1, 'and the line stays under the finger')
  chart.up(hand(x, to))
})

test('where leverage closes it out goes along with the price it waits for', () => {
  const liq = LAST * 0.94
  const { chart, calls, paint, hand, rest } = working({ trade: { ...WAITS, liq } })
  rest()
  /** The prices beside it, which are painted figure by figure. */
  const beside = () => {
    calls.length = 0
    paint()
    const rows = new Map<string, [number, string][]>()
    for (const [, s, px, py] of calls.filter(c => /^fillText [\d.,] /.test(c)).map(c => c.split(' '))) rows.set(py, [...(rows.get(py) ?? []), [Number(px), s]])
    return [...rows.values()].map(r => r.sort((a, b) => a[0] - b[0]).map(q => q[1]).join(''))
  }
  const says = (p: number) => beside().includes(priceWords(p))
  assert.ok(says(liq), beside().join(' '))
  const { x, y } = chart.handles().find(h => h.key === 'entry')!
  chart.down(hand(x, y, { on: 'entry' }))
  chart.move(hand(x, y + 12))
  paint()
  const { price } = chart.handles().find(h => h.key === 'entry')!
  assert.notEqual(priceWords((liq * price) / WAITS.entry), priceWords(liq))
  assert.ok(says((liq * price) / WAITS.entry), 'while a hand is on it')
  assert.ok(!says(liq))
  chart.up(hand(x, y + 12))
})

test('on a very low chart the price under a hand that keeps still stays what it is', () => {
  const { chart, paint, hand, rest } = working({ trade: WAITS })
  chart.place({ ...BOX, h: 90 }, { room: 200, dot: 10, step: 8, instant: true })
  rest()
  const at = (k: string) => chart.handles().find(h => h.key === k)!
  const { x, y } = at('entry')
  const { y1 } = chart.ends()
  assert.ok(y1 - at('stop').y < 46, 'its stop is at the edge from the start')
  chart.down(hand(x, y, { on: 'entry' }))
  chart.move(hand(x, y + 5))
  paint()
  const price = at('entry').price
  assert.ok(price < WAITS.entry)
  paint(180)
  near(at('entry').price, price, 1e-6)
  // Held at the edge itself it goes on, like every line.
  chart.move(hand(x, y1 + 4))
  paint()
  const there = at('entry').price
  paint(60)
  assert.ok(at('entry').price < there - 0.05, `${there} and then ${at('entry').price}`)
  chart.up(hand(x, y1 + 4))
})

test('one that waits already has its lines and nothing to take hold of, and keeps them where they are when it opens', () => {
  const { chart, paint, set, calls, rest } = working({ trade: WAITS })
  rest()
  const lines = () => (calls.length = 0, paint(), chart.y(WAITS.stop!))
  const y = lines()
  // Placed: another order for the page, the same one on the chart.
  set({ trade: { ...WAITS, id: 'at7', moves: [] }, pull: false })
  paint()
  assert.deepEqual(chart.handles().filter(h => h.a > 0.98).map(h => h.key), [], 'no handle is all there any more')
  near(chart.y(WAITS.stop!), y, 2)
  rest()
  assert.equal(chart.handles().length, 0)
  // It filled.
  set({ trade: { ...WAITS, kind: 'open', id: 'SOL:long', openedAt: CS[399].ts, moves: ['stop', 'target'] }, price: WAITS.entry })
  rest()
  assert.deepEqual(chart.handles().map(h => h.key).sort(), ['stop', 'target'])
  near(chart.handles().find(h => h.key === 'stop')!.price, WAITS.stop!, 1e-6)
})

test('what if: the grey way has an entry of its own, with a handle, and the real way stays', () => {
  const [a, b] = [CS[330], CS[360]]
  const was: OnChart = { kind: 'past', by: 'you', side: 'long', entry: a.c, exit: b.c, stop: a.c * 0.97, target: a.c * 1.05, openedAt: a.ts + HOUR, closedAt: b.ts + HOUR, moves: ['stop', 'target', 'entry'] }
  const { chart, paint, hand, set, said, rest } = working({ trade: was, pull: false, price: null, window: [a.ts, b.ts + HOUR] }, { dot: 0 })
  rest()
  const at = (k: string) => chart.handles().find(h => h.key === k)!
  assert.deepEqual(chart.handles().map(h => h.key), ['target', 'stop', 'entry'])
  near(at('entry').price, a.c, 1e-3)
  assert.equal(at('stop').trade!.entry, a.c)
  // Its handles stand at the end of its lines, not at now.
  assert.ok(at('entry').x < chart.x(b.ts + HOUR) + 60)
  chart.down(hand(at('entry').x, at('entry').y, { on: 'entry' }))
  chart.move(hand(at('entry').x, at('entry').y + 24))
  const moved = said.at(-1) as { part: string; price: number }
  assert.equal(moved.part, 'entry')
  set({ trade: { ...was, alt: { entry: moved.price, openedAt: CS[336].ts, exit: CS[350].c, closedAt: CS[350].ts } } })
  chart.up(hand(at('entry').x, at('entry').y))
  rest()
  near(at('entry').price, moved.price, 1e-3)
  // Without a live price a key still moves it: by a share of where it went in.
  chart.push('entry', { up: -1, far: true })
  near((said.at(-1) as { price: number }).price, moved.price - a.c * 0.01, 1e-3)
  paint()
  // Going back to what it did.
  set({ trade: was })
  rest()
  near(at('entry').price, a.c, 1e-3)
})

test('the first part of a way ends where that much of it has been gone', () => {
  const way: [number, number][] = [[0, 0], [30, 0], [30, 40], [130, 40]]
  assert.deepEqual(upTo(way, 0), [[0, 0], [0, 0]])
  assert.deepEqual(upTo(way, 0.5), [[0, 0], [30, 0], [30, 40], [45, 40]])
  const corner = upTo(way, 30 / 170).at(-1)!
  near(corner[0], 30)
  near(corner[1], 0)
  assert.equal(upTo(way, 1), way)
  assert.deepEqual(upTo([[5, 5]], 0.3), [[5, 5]])
})

/** One of many over past prices: in at the close of candle `i`, out four candles later. */
const many = (i: number, made: number, side: 'long' | 'short' = 'long'): OnChart => ({ kind: 'past', by: 'agent', id: `t${i}`, side, entry: CS[i].c, exit: CS[i + 4].c, stop: null, target: null, openedAt: CS[i].ts + HOUR, closedAt: CS[i + 4].ts + HOUR, made })

test('trades over past prices come one after another, and the page hears how many are there', () => {
  const { chart, paint, set, said, rest } = working({}, { quiet: 1 })
  rest()
  const row = [many(310, 2), many(330, -1), many(350, -1), many(370, 2)]
  const drawn = () => said.flatMap(e => (e.what === 'drawn' ? [e.n] : []))
  set({ others: row })
  // First the chart opens out to them.
  paint(40)
  assert.deepEqual(drawn(), [])
  assert.equal(rest(), false, 'and it rests once they are all there')
  assert.deepEqual(drawn(), [1, 2, 3, 4])
  // The same ones again are nothing new, and one that isn't in a row is just there.
  set({ others: [...row] })
  rest()
  assert.equal(drawn().length, 4)
  set({ others: [{ ...many(300, 0), made: undefined }] })
  assert.equal(rest(), false)
  assert.equal(drawn().length, 4)
  assert.equal(chart.handles().length, 0)
})

test('the best and the worst of them say what they made, where there is room, clear of the candles', () => {
  const v = new View(BOX, 800, 400, 8, 90, 110, CS, HOUR)
  const all = (xs: { t: OnChart }[]) => xs.map(q => q.t.made)
  const row = [many(312, 2), many(330, -1), many(345, -3), many(360, 5), many(380, 1, 'short')]
  assert.deepEqual(all(sums(v, row, false)).sort(), [-1, -3, 1, 2, 5].sort())
  assert.deepEqual(all(sums(v, row, true)), [5, -3], 'on a phone one of each')
  for (const { t, x, y } of sums(v, row, false)) {
    const near = CS.filter(c => Math.abs(v.middle(c.ts) - x) < 27)
    const over = (t.side === 'long') === t.made! > 0
    assert.ok(near.length > 3 && near.every(c => (over ? y < v.y(c.h) - 8 : y > v.y(c.l) + 8)), `${t.made} at ${y}`)
  }
  // A crowd in one place: only what fits is said.
  const crowd = sums(v, [many(350, 2), many(350, 2), many(351, 2), many(351, 2), many(352, 2)].map((t, i) => ({ ...t, id: `c${i}` })), false)
  assert.ok(crowd.length < 5)
  for (const a of crowd) for (const b of crowd) assert.ok(a === b || Math.abs(a.x - b.x) >= 60 || Math.abs(a.y - b.y) >= 34)
  assert.deepEqual(sums(v, [many(350, 0)], false), [], 'one that made nothing has nothing to say')
  // One that ends at the newest candle keeps clear of the dot beside it, which is as wide as it's drawn.
  const last = [many(395, 2)]
  const dot = { x: v.x(400) + 14, r: 11 }
  assert.ok(sums(v, last, false)[0].x + 27 > dot.x - dot.r)
  assert.ok(sums(v, last, false, dot)[0].x + 27 <= dot.x - dot.r - 7)
})

test('one-minute candles: a short trade has a chart too', () => {
  const end = Math.floor(Date.now() / 60_000) * 60_000
  const cs = hours(120, 120 * HOUR).map((c, i) => ({ ...c, ts: end - (119 - i) * 60_000 }))
  const { chart, rest } = working({ tf: '1m', candles: cs, price: cs[119].c })
  assert.equal(rest(), false)
  near(chart.x(cs[100].ts) - chart.x(cs[99].ts), 8, 1e-6)
})

test('keys move a line by a tenth of a percent, and ten times that', () => {
  const trade: OnChart = { kind: 'draft', by: 'you', side: 'long', entry: LAST, stop: LAST * 0.97, target: LAST * 1.04, moves: ['stop', 'target'] }
  const { chart, said, rest } = working({ trade })
  rest()
  chart.push('stop', { up: 1 })
  near((said.at(-1) as { price: number }).price, LAST * 0.971, 1e-6)
  // It glides there, and a screen reader hears where it stands then.
  const stop = chart.handles().find(h => h.key === 'stop')!
  near(stop.aim, LAST * 0.971, 1e-6)
  assert.ok(stop.price < stop.aim)
  chart.push('stop', { up: -1, far: true })
  near((said.at(-1) as { price: number }).price, LAST * 0.961, 1e-6)
  chart.push('stop', { end: true })
  assert.equal((said.at(-1) as { phase: string }).phase, 'end')
  chart.push('dot', { up: -1 })
  assert.deepEqual(said.at(-1), { what: 'pull', phase: 'end', side: 'long', stop: null, target: null })
})

test('a line in the hand is always on one of the market’s own prices, and a key moves it by at least one', () => {
  assert.equal(onStep(58.7784, [50, 60], 0.01), 58.78)
  assert.equal(onStep(58.7784, [50, 60]), 58.7784, 'a page that doesn’t say has none')
  assert.equal(onStep(49, [50.004, 60], 0.01), 50.01, 'the one at the end is inside too')
  assert.equal(onStep(70, [50, 60.006], 0.01), 60)
  assert.equal(onStep(0.00273149, [0.002, 0.003], 0.000001), 0.002731)
  assert.equal(onStep(86_412.4, [80_000, 90_000], 1), 86_412)

  // A market with coarse prices: each is a third of a percent, and a key's step is a tenth.
  const tick = 0.3
  const on = (p: number) => near(Math.round(p / tick) * tick, p, 1e-9, 'on a step')
  const trade: OnChart = { kind: 'draft', by: 'you', side: 'long', entry: LAST, stop: 93, target: 111, moves: ['stop', 'target'], tick }
  const { chart, paint, hand, said, rest } = working({ trade })
  rest()
  const stop = () => chart.handles().find(h => h.key === 'stop')!
  const { x, y } = stop()
  chart.down(hand(x, y))
  for (const dy of [3, 7, 12, 20]) {
    chart.move(hand(x, y + dy))
    paint()
    on((said.at(-1) as { price: number }).price)
    on(stop().price)
  }
  chart.up(hand(x, y + 20))
  const at = (said.at(-1) as { price: number }).price
  on(at)
  assert.ok(at < 93)
  chart.push('stop', { up: 1 })
  near((said.at(-1) as { price: number }).price, at + tick, 1e-9)
  chart.push('stop', { up: -1 })
  near((said.at(-1) as { price: number }).price, at, 1e-9)
})

test('a mark the page drew to point something out has nothing to take hold of', () => {
  const at = (fixed: boolean) => {
    const { chart, hand, said, rest, paint } = working({ marks: [{ id: 'turned', kind: 'level', price: 98, fixed }] })
    rest()
    const y = chart.y(98)
    const x = chart.x(CS[370].ts) + 4
    const under = chart.hit(x, y)?.on
    const handles = chart.handles().filter(h => h.mark).length
    // A drag from there moves the chart, like anywhere else.
    const was = chart.x(CS[350].ts)
    chart.down(hand(x, y))
    chart.move(hand(x + 40, y))
    paint()
    const moved = chart.x(CS[350].ts) - was
    chart.up(hand(x + 40, y))
    chart.down(hand(x, y))
    chart.up(hand(x, y))
    return { under, handles, moved: Math.round(moved), chose: said.some(e => e.what === 'choose') }
  }
  assert.deepEqual(at(true), { under: 'candle', handles: 0, moved: 40, chose: false })
  const own = at(false)
  assert.equal(own.under, 'mark')
  assert.equal(own.handles, 1)
})

test('a finger sideways moves the chart; up and down is left to the page', () => {
  const { chart, paint, hand, rest } = working()
  rest()
  const touch = { kind: 'touch' as const }
  const x = chart.x(CS[350].ts)
  chart.down(hand(300, 300, touch))
  assert.equal(chart.holding, false)
  chart.move(hand(302, 330, touch))
  assert.equal(chart.holding, false)
  chart.up(hand(302, 330, { ...touch, lost: true }))
  chart.down(hand(300, 300, touch))
  chart.move(hand(310, 301, touch))
  assert.equal(chart.holding, true)
  chart.move(hand(360, 303, touch))
  paint()
  near(chart.x(CS[350].ts), x + 50, 1e-6)
  assert.equal(chart.hit(chart.dot().x, chart.dot().y)?.on, 'dot', 'the dot goes with its candles')
})

test('two fingers on the chart, then one: no jump in between', () => {
  const { chart, paint, hand, rest } = working()
  rest()
  const a = { kind: 'touch' as const, id: 1 }
  const b = { kind: 'touch' as const, id: 2 }
  chart.down(hand(300, 300, a))
  chart.down(hand(420, 300, b))
  const under = chart.time(360)
  chart.move(hand(260, 300, a))
  chart.move(hand(460, 300, b))
  paint()
  near(chart.time(360), under, 1e3)
  chart.up(hand(260, 300, a))
  paint()
  near(chart.time(360), under, 1e3)
  chart.move(hand(480, 300, b))
  paint()
  near(chart.time(380), under, 1e3)
})

test('a mouse reads a candle out, and says so when it leaves', () => {
  const { chart, paint, hand, said, rest } = working()
  rest()
  const x = chart.x(CS[360].ts) + 4
  chart.move(hand(x, 300))
  paint()
  const read = said.at(-1) as { candle: Candle | null }
  assert.equal(read.candle?.ts, CS[360].ts)
  chart.leave()
  paint()
  assert.equal((said.at(-1) as { candle: Candle | null }).candle, null)
})

test('marking: a level, a line of two taps, and what is saved takes its place', () => {
  const { chart, paint, hand, set, said, rest } = working({ tool: 'level' })
  rest()
  assert.equal(chart.touch, 'none')
  chart.down(hand(300, 260))
  chart.move(hand(300, 280))
  chart.up(hand(300, 280))
  const level = said.at(-1) as { phase: string; mark: { kind: string; price: number } }
  assert.equal(level.phase, 'end')
  near(level.mark.price, chart.price(280), 1e-9)
  set({ tool: 'trend' })
  const [x1, x2] = [chart.x(CS[340].ts) + 4, chart.x(CS[370].ts) + 4]
  chart.down(hand(x1, 180))
  chart.up(hand(x1, 180))
  chart.move(hand(x2, 200))
  chart.down(hand(x2, 200))
  chart.up(hand(x2, 200))
  const line = said.at(-1) as { phase: string; mark: { t1: number; t2: number } }
  assert.equal(line.phase, 'end')
  assert.deepEqual([line.mark.t1, line.mark.t2], [CS[340].ts / 1000, CS[370].ts / 1000])
  set({ tool: null, marks: [{ id: 9, kind: 'trend', price: 101, price2: 102, t1: line.mark.t1, t2: line.mark.t2 }], chosen: 9 })
  paint(20)
  assert.deepEqual(chart.handles().filter(h => h.mark).map(h => h.key), ['mark:9:a', 'mark:9:b'])
  const b = chart.handles().find(h => h.key === 'mark:9:b')!
  chart.down(hand(b.x, b.y, { on: b.key }))
  chart.move(hand(b.x + 16, b.y + 40))
  chart.up(hand(b.x + 16, b.y + 40))
  const moved = said.at(-1) as { phase: string; to: { t2: number; price2: number } }
  assert.equal(moved.phase, 'end')
  assert.equal(moved.to.t2, CS[372].ts / 1000)
  // A tap chooses, and a tap beside it lets go.
  chart.down(hand(b.x, 480))
  chart.up(hand(b.x, 480))
  assert.deepEqual(said.at(-1), { what: 'choose', id: null })
})

test('while you draw, a press right on the handle of a mark moves it, and anywhere else it draws', () => {
  const { chart, hand, said, rest } = working({ tool: 'level', marks: [{ id: 4, kind: 'level', price: LAST * 0.98 }], chosen: 4 })
  rest()
  const h = chart.handles().find(q => q.mark)!
  chart.down(hand(h.x, h.y, { on: h.key }))
  chart.move(hand(h.x, h.y - 30))
  chart.up(hand(h.x, h.y - 30))
  const moved = said.at(-1) as { what: string; phase: string; id: number; to: { price: number } }
  assert.deepEqual([moved.what, moved.phase, moved.id], ['mark', 'end', 4])
  near(moved.to.price, chart.price(h.y - 30), 1e-9)
  assert.ok(!said.some(e => e.what === 'draw'), 'and nothing new was drawn')
  // On its line, but not on its handle.
  chart.down(hand(300, h.y - 30))
  chart.up(hand(300, h.y - 30))
  assert.equal((said.at(-1) as { what: string }).what, 'draw')
})

test('of two handles over each other the nearest one has it, whichever the browser says it is', () => {
  const trade: OnChart = { kind: 'open', by: 'you', side: 'long', entry: LAST, stop: LAST * 0.985, target: LAST * 0.995, openedAt: CS[396].ts, moves: ['stop', 'target'] }
  const { chart, hand, said, rest } = working({ trade })
  rest()
  const stop = chart.handles().find(q => q.key === 'stop')!
  chart.down(hand(stop.x, stop.y, { on: 'target' }))
  chart.move(hand(stop.x, stop.y + 12))
  chart.up(hand(stop.x, stop.y + 12))
  assert.equal((said.at(-1) as { part: string }).part, 'stop')
})

test('a round price that a wire runs through steps aside, and comes back when it has gone', () => {
  // A line up to the right, from the dot to a ring: through the box, or past one of its corners.
  const wire = [0, 300, 0, 0, 100, 200, 0, 0, 200, 100, 0, 0]
  assert.equal(through(wire, 140, 140, 180, 160), true)
  assert.equal(through(wire, 100, 100, 140, 120), false)
  assert.equal(through(wire, 210, 60, 250, 80), false)
  const { chart, calls, paint, rest } = working()
  const told = () => {
    rest()
    calls.length = 0
    paint()
    return calls.filter(c => c.startsWith('fillText')).map(c => c.split(' ').slice(1, 4))
  }
  const [s, x, y] = told().find(([s, , y]) => /^\d+\.\d\d$/.test(s) && Math.abs(Number(y) - chart.y(LAST)) > 60)!
  chart.over([[Number(x) - 60, Number(y) + 60, 0, 0, Number(x) + 40, Number(y) - 60, 0, 0]])
  assert.ok(!told().some(q => q[0] === s), s)
  chart.over([])
  assert.ok(told().some(q => q[0] === s), s)
})

test('the number of a stop or a target goes aside along its own line, as far as the wire needs and no further', () => {
  // Down to the left, from a ring to the dot. In a band 20 high, 40 of it to the left is where it leaves the box alone.
  const wire = [300, 0, 0, 0, 200, 100, 0, 0, 0, 300, 0, 0]
  assert.equal(clearOf(wire, 200, 40, 270, 60), 30)
  assert.equal(clearOf(wire, 100, 40, 200, 60), 0)
  assert.equal(clearOf(wire, 260, 90, 300, 140), 0)
  // A level one leaves it alone where it begins.
  assert.equal(clearOf([120, 50, 0, 0, 260, 50, 0, 0], 200, 40, 270, 60), 150)
  const trade: OnChart = { kind: 'open', by: 'agent', side: 'long', entry: LAST * 0.995, stop: LAST * 0.97, target: LAST * 1.02, openedAt: CS[396].ts, moves: [] }
  const { chart, calls, paint, rest } = working({ trade })
  const target = () => {
    rest()
    calls.length = 0
    paint()
    // Its figures are painted one by one: the last of them stands furthest right. Its line is as high as they are.
    const y = chart.y(trade.target!)
    const at = calls.filter(c => c.startsWith('fillText')).map(c => c.split(' ')).filter(c => Math.abs(Number(c[3]) - y) < 2 && /^[\d.,]+$/.test(c[1])).map(c => Number(c[2]))
    const lines = calls.filter(c => c.startsWith('lineTo') || c.startsWith('fillRect')).map(c => c.split(' ').slice(1).map(Number)).filter(c => Math.abs(c[1] - y) < 3)
    return { number: Math.max(...at), n: at.length, line: Math.max(...lines.map(c => (c.length > 2 ? c[0] + c[2] : c[0]))) }
  }
  const was = target()
  assert.ok(was.n > 0 && Number.isFinite(was.line), JSON.stringify(was))
  const y = chart.y(trade.target!)
  // Steep, and through the middle of the number.
  const tie = [was.number + 40, y - 60, 0, 0, was.number - 80, y + 60, 0, 0]
  chart.over([tie])
  const now = target()
  assert.ok(now.number < was.number - 15 && now.number > was.number - 60, `${was.number} > ${now.number}`)
  assert.ok(Math.abs(was.number - now.number - (was.line - now.line)) < 1.01, `${JSON.stringify(was)} ${JSON.stringify(now)}`)
  chart.over([])
  assert.deepEqual(target(), was)
})

test('a line of yours says where it is right now, once you chose it', () => {
  const at = CS[399].ts + 20.5 * 60_000
  const [t1, t2] = [CS[340].ts / 1000, CS[370].ts / 1000]
  const { calls, paint, set, rest } = working({ at, marks: [{ id: 9, kind: 'trend', price: 98, price2: 99, t1, t2 }] })
  const told = () => {
    rest()
    calls.length = 0
    paint()
    return calls.filter(c => c.startsWith('fillText')).map(c => c.split(' ')[1])
  }
  // By the minute, not where it will be when the candle ends.
  const now = priceWords(98 + (CS[399].ts / 1000 + 20 * 60 - t1) / (t2 - t1))
  assert.ok(!told().includes(now), 'nobody asked')
  set({ chosen: 9 })
  assert.ok(told().includes(now), now)
  set({ chosen: null })
  assert.ok(!told().includes(now), 'it goes again')
})

test('the number beside the dot is the one on the page, also while the line glides to a newer price', () => {
  const { chart, calls, paint, set, rest } = working()
  rest()
  /** What stands at the height of the dot, figure by figure. */
  const beside = () => {
    calls.length = 0
    paint()
    const { y } = chart.dot()
    const at = calls.filter(c => c.startsWith('fillText')).map(c => c.split(' ')).filter(c => Math.abs(Number(c[3]) - y) < 1.5 && /^[\d.,]$/.test(c[1]))
    return at.sort((a, b) => Number(a[2]) - Number(b[2])).map(c => c[1]).join('')
  }
  assert.equal(beside(), priceWords(LAST))
  // A practice day that runs tells the chart its price every frame, and the page ten times a second.
  for (let i = 1; i < 60; i++) {
    const told = LAST * (1 + Math.floor(i / 6) * 0.0006)
    set({ price: LAST * (1 + i * 0.0001), said: told })
    assert.equal(beside(), priceWords(told), `${i}`)
  }
  // On live prices both are told at once, and the number is there before the line is.
  set({ price: LAST * 1.012, said: null })
  assert.equal(beside(), priceWords(LAST * 1.012))
  assert.ok(Math.abs(chart.dot().y - chart.y(LAST * 1.012)) > 1)
})

test('on a trade you can change every level says what it is, out of the way of the trade’s own lines and words', () => {
  const [a, b] = [CS[330], CS[360]]
  const was: OnChart = { kind: 'past', by: 'you', side: 'long', entry: a.c, exit: b.c, stop: a.c * 0.94, target: a.c * 1.06, openedAt: a.ts + HOUR, closedAt: b.ts + HOUR, moves: ['stop', 'target', 'entry'] }
  const { chart, calls, paint, set, rest } = working({ trade: was, pull: false, price: null, window: [a.ts, b.ts + HOUR] })
  // As wide as on a phone, where a trade ends so close to the prices that its words reach the levels’.
  chart.place({ ...BOX, w: 420 }, { room: 60, dot: 0, instant: true })
  rest()
  const px = (chart.y(a.c * 0.94) - chart.y(a.c)) / (a.c * 0.06)
  /** The price so many pixels under another one. */
  const under = (p: number, by: number) => p - by / px
  const level = (role: Level['role'], price: number): Level => ({ price, role, at: [CS[320].ts, CS[340].ts] })
  const said = (levels: Level[]) => {
    set({ levels })
    rest()
    calls.length = 0
    paint()
    return calls.filter(c => /^fillText (Support|Resistance)/.test(c)).map(c => c.split(' ')).map(c => [c[1], Math.round(Number(c[3]) - chart.y(levels.find(l => l.role === c[1].toLowerCase())!.price))])
  }
  const half = under(a.c, (chart.y(was.stop!) - chart.y(a.c)) / 2)
  assert.deepEqual(said([level('support', half)]), [['Support', 16]], 'under its line')
  assert.deepEqual(said([level('resistance', half)]), [['Resistance', -13]], 'over it')
  // Where the words of its target would lie over it, it stands on the other side of its line.
  assert.deepEqual(said([level('support', under(was.target!, -40))]), [['Support', -13]])
  // And right behind its stop there's no room on either side.
  assert.deepEqual(said([level('support', under(was.stop!, 12))]), [])
  // One that's only looked at has none of its own words, and neither have its levels.
  set({ trade: { ...was, moves: [] } })
  assert.deepEqual(said([level('support', half)]), [])
})

test('a level says how often price turned there, and one that’s something else says what it is', () => {
  const at = [CS[340].ts, CS[350].ts]
  const { chart, calls, paint, hand, rest } = working({ levels: [{ price: LAST * 1.01, at, role: 'resistance' }, { price: LAST * 0.99, at: [at[1]], role: 'support', name: 'Its 24-hour low' }] })
  rest()
  const said = (price: number) => {
    chart.move(hand(500, chart.y(price)))
    paint(40)
    calls.length = 0
    paint()
    return wordsIn(calls).filter(w => /touch|24-hour|Support|Resistance/.test(w))
  }
  assert.deepEqual(said(LAST * 1.01), ['Resistance, 2 touches'])
  assert.deepEqual(said(LAST * 0.99), ['Its 24-hour low'])
})

test('older candles are asked for once, and never on a clock of its own', () => {
  const { chart, paint, hand, said, rest } = working()
  rest()
  for (let k = 0; k < 4; k++) {
    chart.down(hand(100, 300))
    chart.move(hand(900, 300))
    chart.up(hand(900, 300))
    paint(60)
  }
  assert.equal(said.filter(e => e.what === 'older').length, 1)
  assert.equal(said.some(e => e.what === 'now' && !e.here), true)
  chart.fit()
  rest()
  assert.deepEqual(said.filter(e => e.what === 'now').at(-1), { what: 'now', here: true })
})

test('another market: nothing of the last one stays, and no price stands under the wrong candles', () => {
  const trade: OnChart = { kind: 'draft', by: 'you', side: 'long', entry: LAST, stop: LAST * 0.97, target: LAST * 1.04, moves: ['stop'] }
  const { chart, paint, set, rest } = working({ trade, levels: [{ price: 101, at: [CS[350].ts] }] })
  rest()
  set({ market: 'pac-BTC', candles: null, price: 64_000, trade: null, levels: [] })
  paint()
  assert.deepEqual(chart.handles(), [])
  assert.equal(chart.hit(300, 300), null)
  const btc = CS.map(c => ({ ...c, o: c.o * 640, h: c.h * 640, l: c.l * 640, c: c.c * 640 }))
  set({ candles: btc, price: btc[399].c })
  paint()
  near(chart.dot().x, 800)
  rest()
  near(chart.dot().y, chart.y(btc[399].c), 0.1)
  assert.ok(chart.price(300) > 50_000)
})

test('a market whose candles do not come: the dot waits a moment and goes, and then it is at its price', () => {
  const { chart, paint, set, rest } = working()
  rest()
  const { y } = chart.dot()
  const btc = CS.map(c => ({ ...c, o: c.o * 640, h: c.h * 640, l: c.l * 640, c: c.c * 640 }))
  set({ market: 'pac-BTC', candles: null, price: btc[399].c })
  paint(50)
  assert.equal(chart.dot().a, 1)
  near(chart.dot().y, y)
  paint(120)
  assert.equal(chart.dot().a, 0)
  set({ candles: btc })
  paint()
  // It didn't come from anywhere: it's there, and only its colour comes.
  near(chart.dot().y, chart.y(btc[399].c), 0.1)
  rest()
  assert.equal(chart.dot().a, 1)
})

test('the page moves it: chart and dot are where they were put, in the same frame', () => {
  const { chart, paint, rest } = working()
  rest()
  for (let i = 1; i <= 30; i++) {
    const box = { x: 0, y: 100 + i, w: 1000 - i * 8, h: 400 - i * 4 }
    chart.place(box, { room: 200 - i * 6, step: 8 - i * 0.05, quiet: i / 30, instant: true })
    paint()
    near(chart.dot().x, box.w - (200 - i * 6), 1e-9)
    near(chart.dot().y, chart.y(LAST), 1e-9)
  }
  assert.equal(chart.dot().a, 1)
  assert.equal(chart.hit(300, 300), null, 'behind the home it takes no hands')
})

// ================================================================ your indicators

const STUDIED: Study[] = [{ id: 'fast', kind: 'ema', n: 9 }, { id: 'slow', kind: 'ema', n: 50 }, { id: 'strong', kind: 'rsi' }]
const partsOfIt = (c: unknown) => c as { studies: Studies; floor: number; beneath: (y: number) => boolean }

test('a strip takes its room from the candles, and gives it back', () => {
  const { chart, set, rest } = working()
  rest()
  const low = Math.min(...CS.slice(300).map(c => c.l))
  const was = chart.y(low)
  set({ studies: STUDIED })
  assert.equal(rest(), false, 'it comes to rest with them on')
  const [strip] = partsOfIt(chart).studies.lie(partsOfIt(chart).floor)
  assert.equal(strip.strip.kind, 'rsi')
  assert.ok(chart.y(low) < strip.top && chart.y(low) < was - 40, `${chart.y(low)} ${strip.top} ${was}`)
  near(strip.top + strip.h, partsOfIt(chart).floor, 1e-6)
  set({ studies: [] })
  rest()
  near(chart.y(low), was, 0.5)
})

test('a tap on a name says which one it is, and a strip has no price in it', () => {
  const { chart, hand, said, rest, paint } = working({ studies: STUDIED })
  rest()
  const { studies, floor } = partsOfIt(chart)
  assert.deepEqual([...studies.names.keys()], ['fast', 'slow', 'strong'])
  for (const [id, b] of studies.names) {
    const [x, y] = [b.x + b.w / 2, b.y + b.h / 2]
    assert.deepEqual(chart.hit(x, y), { on: 'study', id })
    said.length = 0
    chart.down(hand(x, y))
    chart.up(hand(x, y))
    assert.deepEqual(said.filter(e => e.what !== 'read'), [{ what: 'study', id }])
  }
  // The crosshair goes on reading candles down there. What it stands on isn't a level of anything.
  const [strip] = studies.lie(floor)
  said.length = 0
  chart.move(hand(400, strip.top + strip.h / 2))
  paint(3)
  const read = said.filter(e => e.what === 'read').at(-1)
  assert.ok(read && read.what === 'read' && read.candle && read.level == null)
  assert.equal(chart.hit(400, strip.top + strip.h / 2)?.on, 'candle')
  assert.equal(partsOfIt(chart).beneath(strip.top + 4), true)
  assert.equal(partsOfIt(chart).beneath(chart.y(LAST)), false)
})

test('on a very low chart the names of your indicators step aside for a trade, and are back without it', () => {
  const trade: OnChart = { kind: 'draft', by: 'you', side: 'long', entry: LAST, stop: LAST * 0.98, target: null, moves: ['stop'] }
  const names = (h: number, given: Partial<ChartIn>) => {
    const w = working({ studies: STUDIED, ...given })
    w.chart.place({ x: 0, y: 176, w: 370, h }, { room: 130, dot: 8, step: 5, instant: true })
    w.rest()
    w.calls.length = 0
    w.paint()
    const said = [...partsOfIt(w.chart).studies.names.keys()]
    // What isn't there to be tapped isn't painted either.
    assert.deepEqual([wordsIn(w.calls).includes('EMA 9'), wordsIn(w.calls).includes('RSI 14')], [said.includes('fast'), said.includes('strong')])
    return said
  }
  for (const h of [90, 140, 320]) assert.deepEqual(names(h, {}), ['fast', 'slow', 'strong'], `${h}`)
  assert.deepEqual([90, 140, 320].map(h => names(h, { trade })), [[], ['fast', 'slow'], ['fast', 'slow', 'strong']])
})

test('the names begin under the words that stand over the chart, and step aside where the chart is too low for that', () => {
  const top = (h: number, below: number | null) => {
    const w = working({ studies: STUDIED })
    w.chart.place({ x: 0, y: 176, w: 370, h }, { room: 130, dot: 8, step: 5, below, instant: true })
    w.rest()
    w.paint()
    return partsOfIt(w.chart).studies.names.get('fast')?.y
  }
  const usual = top(320, null)!
  assert.equal(top(320, 150), usual, 'words above the chart')
  near(top(320, 210)!, usual + 210 + 11 - 176, 0.5)
  // On a low chart they go as far down as there's chart for them. Where that isn't enough they'd run under the words.
  near(top(140, 210)!, usual + 40, 0.5)
  assert.deepEqual([top(120, 210), top(90, 210)], [undefined, undefined])
  assert.equal(top(90, 150), usual, 'nothing stands over it')
  // What isn't said stays as it was.
  const w = working({ studies: STUDIED })
  w.chart.place({ x: 0, y: 176, w: 370, h: 320 }, { room: 130, dot: 8, step: 5, below: 210, instant: true })
  w.chart.place({ x: 0, y: 176, w: 370, h: 320 }, { instant: true })
  w.rest()
  w.paint()
  near(partsOfIt(w.chart).studies.names.get('fast')!.y, usual + 45, 0.5)
})

test('nothing is drawn in a strip, or with a tap on a name', () => {
  const { chart, hand, said, rest } = working({ studies: STUDIED, tool: 'level' })
  rest()
  const { studies, floor } = partsOfIt(chart)
  const [strip] = studies.lie(floor)
  const name = studies.names.get('fast')!
  for (const [x, y] of [[400, strip.top + 10], [name.x + 5, name.y + 5]]) {
    chart.down(hand(x, y))
    chart.up(hand(x, y))
  }
  assert.equal(said.filter(e => e.what === 'draw').length, 0)
  chart.down(hand(400, chart.y(LAST)))
  chart.up(hand(400, chart.y(LAST)))
  assert.equal(said.filter(e => e.what === 'draw').at(-1)?.what, 'draw')
})

test('with an average that looks far back, it asks for the candles before the first you see', () => {
  const some = (studies: Study[]) => {
    const { said, rest } = working({ candles: CS.slice(200), studies })
    rest()
    return said.filter(e => e.what === 'older').length
  }
  assert.equal(some([]), 0)
  assert.equal(some([{ id: 'a', kind: 'ema', n: 9 }]), 0)
  assert.equal(some([{ id: 'a', kind: 'sma', n: 200 }]), 1)
})

// ================================================================ a Fib, and measuring

/** The words painted: `fillText <the words> <x> <y>`. */
const wordsIn = (calls: string[]) => calls.filter(c => c.startsWith('fillText ')).map(c => c.split(' ').slice(1, -2).join(' '))

test('a Fib: a drag or two taps, from where a move began to where it ended, and it can be taken by any of its lines', () => {
  const { chart, hand, set, said, rest } = working({ tool: 'fib' })
  rest()
  const [x1, x2] = [chart.x(CS[340].ts) + 4, chart.x(CS[365].ts) + 4]
  const marks = () => said.filter(e => e.what === 'draw' && e.phase === 'end') as { mark: { kind: string; price: number; price2: number; t1: number; t2: number } }[]
  chart.down(hand(x1, 330))
  chart.move(hand(x2, 200))
  chart.up(hand(x2, 200))
  assert.equal(marks().length, 1)
  const { mark } = marks()[0]
  assert.deepEqual([mark.kind, mark.t1, mark.t2], ['fib', CS[340].ts / 1000, CS[365].ts / 1000])
  assert.ok(mark.price < mark.price2)
  // From right to left it's the other way round: where it ends is where you let go.
  chart.down(hand(x2, 200))
  chart.up(hand(x2, 200))
  assert.equal(marks().length, 1, 'one tap is its first point')
  chart.down(hand(x1, 330))
  chart.up(hand(x1, 330))
  assert.deepEqual([marks()[1].mark.t1, marks()[1].mark.t2], [CS[365].ts / 1000, CS[340].ts / 1000])
  // Across, without a way up or down, there is nothing to take back.
  chart.down(hand(x1, 260))
  chart.move(hand(x2, 260))
  chart.up(hand(x2, 260))
  assert.equal(marks().length, 2)

  set({ tool: null, marks: [{ id: 5, kind: 'fib', price: mark.price, price2: mark.price2, t1: mark.t1, t2: mark.t2 }] })
  rest()
  const y = chart.y(mark.price2 + (mark.price - mark.price2) * 0.618)
  const on = chart.hit(x2 + 60, y)
  assert.ok(on?.on === 'mark' && on.id === 5 && on.part === null)
  assert.notEqual(chart.hit(x1 - 60, y)?.on, 'mark', 'its lines begin where it does')
  set({ chosen: 5 })
  rest()
  assert.deepEqual(chart.handles().filter(h => h.mark).map(h => h.key), ['mark:5:a', 'mark:5:b'])
})

test('the lines of a Fib say how much is taken back, and at which price', () => {
  const { chart, set, calls, paint, rest } = working()
  rest()
  const [lo, hi] = [chart.price(330), chart.price(130)]
  set({ marks: [{ id: 5, kind: 'fib', price: lo, price2: hi, t1: CS[340].ts / 1000, t2: CS[365].ts / 1000 }] })
  rest()
  calls.length = 0
  paint()
  const said = wordsIn(calls)
  for (const k of ['0', '0.236', '0.382', '0.5', '0.618', '0.786', '1']) assert.ok(said.includes(k), k)
  for (const k of [0.5, 0.618]) assert.ok(said.includes(priceWords(hi + (lo - hi) * k)), `the price at ${k}`)
  // Squeezed, only the ones that matter most keep their names.
  set({ marks: [{ id: 5, kind: 'fib', price: chart.price(240), price2: chart.price(200), t1: CS[340].ts / 1000, t2: CS[365].ts / 1000 }] })
  rest()
  calls.length = 0
  paint()
  const few = wordsIn(calls)
  assert.ok(few.includes('0.618') && !few.includes('0.382') && !few.includes('0.5'))
})

test('the names of a Fib make room for the words of a trade, and the line of the price stops before them', () => {
  const { chart, set, calls, paint, rest } = working()
  rest()
  const [lo, hi] = [chart.price(330), chart.price(130)]
  const fib = { id: 5, kind: 'fib' as const, price: lo, price2: hi, t1: CS[340].ts / 1000, t2: CS[365].ts / 1000 }
  const at = (k: number) => hi + (lo - hi) * k
  const names = () => {
    calls.length = 0
    paint()
    return wordsIn(calls).filter(s => /^0\.\d+$/.test(s))
  }
  set({ marks: [fib] })
  rest()
  assert.deepEqual(names(), ['0.236', '0.382', '0.5', '0.618', '0.786'])
  // Its stop on the 0.618, its target on the 0.236, and it goes in between: those two lines speak for themselves.
  set({ price: at(0.45), trade: { kind: 'draft', by: 'you', side: 'long', entry: at(0.45), stop: at(0.618), target: at(0.236), moves: ['stop', 'target'] } })
  rest()
  const left = names()
  assert.ok(!left.includes('0.618') && !left.includes('0.236'), left.join())
  assert.ok(left.includes('0.382'), left.join())
  // Without a trade, right at the price: its thin line ends before the name.
  set({ trade: null, price: at(0.5) })
  rest()
  calls.length = 0
  paint()
  const Y = chart.y(at(0.5))
  const dot = calls.filter(c => c.startsWith('fillRect')).map(c => c.split(' ').slice(1).map(Number)).filter(([x, top, w, h]) => h <= 1.5 && Math.abs(top - Y) < 2 && x > chart.x(CS[CS.length - 1].ts) && w > 4)
  assert.equal(dot.length, 1)
  const name = calls.filter(c => c.startsWith('fillText 0.5 ')).map(c => Number(c.split(' ')[2]))[0]
  assert.ok(dot[0][0] + dot[0][2] < name - 7 * 3, `${dot[0]} ${name}`)
})

test('measuring: how far and how long, until you press again; nothing is kept of it', () => {
  const { chart, hand, said, calls, set, paint, rest } = working({ tool: 'measure' })
  rest()
  const texts = () => {
    calls.length = 0
    paint()
    return wordsIn(calls)
  }
  const [x1, x2] = [chart.x(CS[350].ts) + 4, chart.x(CS[368].ts) + 4]
  const wick = (y: number, i: number) => {
    const c = CS[i]
    return Math.min(Math.abs(chart.y(c.h) - y), Math.abs(chart.y(c.l) - y)) <= 10 ? (Math.abs(chart.y(c.h) - y) <= Math.abs(chart.y(c.l) - y) ? c.h : c.l) : chart.price(y)
  }
  chart.down(hand(x1, 330))
  assert.ok(!texts().some(s => s.endsWith('%') && /18 h/.test(s)))
  chart.move(hand(x2, 210))
  rest()
  const by = wick(210, 368) / wick(330, 350) - 1
  const words = `+${(by * 100).toFixed(2)}%`
  assert.ok(texts().includes(words), words)
  assert.ok(texts().some(s => s.endsWith(' in 18 h')))
  chart.up(hand(x2, 210))
  rest()
  assert.ok(texts().includes(words), 'it stays when you let go')
  assert.ok(!said.some(e => e.what === 'draw'), 'and it is no mark')
  chart.down(hand(200, 300))
  chart.up(hand(200, 300))
  rest()
  assert.ok(!texts().includes(words), 'the next press puts it away')
  // Without the tool, a mouse with Shift down measures. Without Shift it moves the chart.
  set({ tool: null })
  rest()
  chart.down(hand(x1, 210, { kind: 'mouse', shift: true }))
  chart.move(hand(x2, 330, { kind: 'mouse', shift: true }))
  chart.up(hand(x2, 330, { kind: 'mouse', shift: true }))
  rest()
  assert.ok(texts().some(s => s.startsWith('−') && s.endsWith('%')))
  assert.equal(chart.key({ key: 'Escape', shiftKey: false }), true)
  rest()
  assert.ok(!texts().some(s => s.endsWith(' in 18 h')))
  // A finger with Shift is only a finger.
  chart.down(hand(x1, 210, { kind: 'touch', shift: true }))
  chart.move(hand(x1 + 60, 212, { kind: 'touch', shift: true }))
  chart.up(hand(x1 + 60, 212, { kind: 'touch', shift: true }))
  rest()
  assert.ok(!texts().some(s => / in \d+ (h|min|days)$/.test(s)))
})

test('how long it took, in words', () => {
  const H = 3_600_000
  assert.deepEqual([H / 4, 1.5 * H, 2 * H, 5.25 * H, 18 * H, 47 * H, 48 * H, 100 * H, 260 * H].map(spanWords), ['15 min', '90 min', '2 h', '5.3 h', '18 h', '47 h', '2 days', '4.2 days', '11 days'])
})

test('while you draw, a mouse says which price it is at', () => {
  const { chart, hand, said, rest } = working({ tool: 'level' })
  rest()
  chart.move(hand(300, 200, { kind: 'mouse' }))
  rest()
  assert.equal(said.filter(e => e.what === 'read' && e.candle).length, 1)
})

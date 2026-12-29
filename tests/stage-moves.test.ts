import assert from 'node:assert/strict'
import { test } from 'node:test'
import { standing } from '../components/stage/places'
import type { LoopIn } from '../components/stage/ring/ring'
import { sizeHere } from '../components/stage/sizes'
import type { Scene } from '../components/stage/types'
import type { Candle } from '../lib/markets/types'

/** The whole stage from page to page, frame by frame. No browser: a window that has just what it asks for, and a clock of its own. */

const HOUR = 3_600_000
const NOW = Date.UTC(2026, 11, 1, 5, 20)
let clock = 1000
let frames: ((t: number) => void)[] = []
const later: { at: number; run: () => void }[] = []
const size = { W: 1440, H: 900 }

const pen = () =>
  new Proxy({} as Record<string | symbol, unknown>, {
    get: (o, k) => {
      if (k in o) return o[k]
      if (k === 'getTransform') return () => ({ a: 2 })
      if (k === 'measureText') return (s: string) => ({ width: s.length * 7.4 })
      if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop() {} })
      return () => {}
    },
    set: (o, k, v) => ((o[k] = v), true),
  })
const element = () => ({
  clientWidth: size.W, clientHeight: size.H, width: 0, height: 0, style: { setProperty() {} }, dataset: {},
  addEventListener() {}, removeEventListener() {}, setAttribute() {}, hasAttribute: () => false,
  getContext: (k: string) => (k === '2d' ? pen() : null),
  getBoundingClientRect: () => ({ x: 0, y: 0, width: size.W, height: size.H }),
})
class Nobody { observe() {} disconnect() {} }
Object.assign(globalThis, {
  window: globalThis, devicePixelRatio: 2, addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }),
  MutationObserver: Nobody, ResizeObserver: Nobody, cancelAnimationFrame() {},
  requestAnimationFrame: (f: (t: number) => void) => frames.push(f),
  setTimeout: (run: () => void, ms = 0) => later.push({ at: clock + ms, run }),
  document: { documentElement: element(), body: element(), createElement: element, addEventListener() {}, hidden: false, fonts: { ready: Promise.resolve() } },
  getComputedStyle: () => ({ getPropertyValue: (k: string) => (k === '--paper' ? '#FFFFFF' : k === '--agent' ? '#D21DBE' : '#0B0B0C'), fontFamily: 'sans-serif' }),
})
performance.now = () => clock
Date.now = () => NOW + clock

/** So many milliseconds go by, in so many pictures a second. */
const run = (ms: number, each?: () => void, hz = 60) => {
  for (const end = clock + ms; clock < end - 0.01; ) {
    clock += 1000 / hz
    for (const q of later.splice(0)) q.at <= clock ? q.run() : later.push(q)
    const now = frames
    frames = []
    for (const f of now) f(clock)
    each?.()
  }
}

/** Two months of prices: far higher at first, little waves now. */
const candles = (hours: number): Candle[] =>
  Array.from({ length: 1440 / hours }, (_, i) => {
    const p = (k: number) => 60 + 40 * Math.max(0, 1 - k / 1200) + 2.4 * Math.sin(k / 20)
    const [o, c] = [p(i * hours), p((i + 1) * hours)]
    return { ts: Math.floor(NOW / (8 * HOUR)) * 8 * HOUR - (1440 - i * hours) * HOUR, o, c, h: Math.max(o, c) + 0.4, l: Math.min(o, c) - 0.4, v: 1 }
  })
const tf = { '1h': candles(1), '4h': candles(4) }
const price = tf['1h'][1439].c
const market = { id: 'pac-SOL', symbol: 'SOL' }
const strand = (id: string, by: 'you' | 'agent', k: number): LoopIn =>
  ({ id, by, path: Array.from({ length: 12 }, (_, i) => Math.sin(k + i * 0.7)), opened: NOW - (70 - k) * 20 * HOUR, closed: NOW - (70 - k) * 20 * HOUR + 5 * HOUR }) as LoopIn
/** 14 of yours and 51 of its own: more than any ring here has room for. */
const loops = Array.from({ length: 65 }, (_, k) => strand(`${k < 14 ? 'y' : 'p'}${k}`, k < 14 ? 'you' : 'agent', k))
const ring = { key: 'example', loops, pot: 20 }
const climb = { yours: loops.slice(0, 14).map(l => l.id), steps: loops.slice(14).map((l, i) => ({ id: l.id, pot: 1 + (i / 50) * 20 })) }
const home = { place: 'first', market, tf: '4h', candles: tf['4h'], price, ring, since: NOW - 40 * 24 * HOUR } as unknown as Scene
const trade = { place: 'trade', market, tf: '1h', candles: tf['1h'], price, ring, pull: true } as unknown as Scene
const agent = { place: 'agent', ring, climb } as unknown as Scene

/** A stage of this size, and where its dot and its ring stand. */
async function stage(W: number, H: number) {
  Object.assign(size, { W, H })
  const { Engine } = await import('../components/stage/stage')
  const s = new Engine()
  s.mount(element() as never, element() as never, element() as never)
  return s
}

for (const [W, H] of [[1440, 900], [1366, 650], [390, 844]]) {
  test(`${W} wide: the dot goes on from where it stood, whatever chart comes next`, async () => {
    const s = await stage(W, H)
    s.show(home)
    run(3000, undefined, 20)
    for (const next of [agent, trade, agent, home]) {
      let { x, y } = s.at.dot
      const steps: number[] = []
      s.show(next)
      run(600, () => {
        steps.push(Math.hypot(s.at.dot.x - x, s.at.dot.y - y))
        ;({ x, y } = s.at.dot)
      })
      run(1500, undefined, 20)
      assert.ok(steps[0] < 12, `${next.place}: ${steps[0].toFixed(0)} px in its first frame`)
      assert.ok(Math.max(...steps) < W * 0.05, `${next.place}: ${Math.max(...steps).toFixed(0)} px in one frame`)
      if (next !== agent) assert.ok(Math.abs(s.at.dot.y - s.at.dot.price) < 1, `${next.place}: it stands ${(s.at.dot.y - s.at.dot.price).toFixed(0)} px from the price`)
    }
  })

  test(`${W} wide: on a page without a ring it fades where it stands, and it comes back where it belongs`, async () => {
    const s = await stage(W, H)
    s.show(home)
    run(3000, undefined, 20)
    const off = (q: typeof s.at.ring) => Math.max(Math.abs(s.at.ring.x - q.x), Math.abs(s.at.ring.y - q.y), Math.abs(s.at.ring.R - q.R))
    const was = { ...s.at.ring }
    s.show({ place: 'corner', ring: null })
    run(600, () => assert.ok(s.at.ring.a < 0.01 || off(was) < 0.5, `it went ${off(was).toFixed(0)} px`))
    assert.ok(s.at.ring.a < 0.01, 'and then it is gone')
    s.show(trade)
    run(50)
    const back = { ...s.at.ring }
    run(1500, undefined, 20)
    assert.ok(off(back) < 0.5, `it came ${off(back).toFixed(0)} px from its place`)
  })

  test(`${W} wide: while the home tells its story, the ring waits where you'll stand`, async () => {
    const s = await stage(W, H)
    s.show({ ...home, story: true })
    run(100)
    const high: number[] = []
    run(9000, () => void high.push(s.at.ring.y), 20)
    const [least, most] = [Math.min(...high), Math.max(...high)]
    assert.ok(most - least < 1.5, `it went from ${least.toFixed(0)} to ${most.toFixed(0)}`)
  })

  test(`${W} wide: a trade that ends goes into the ring and stays, and the ring goes straight to its place`, async () => {
    const s = await stage(W, H)
    const [from, till] = [NOW - 6 * HOUR, NOW]
    const open = { id: 'T', kind: 'open', by: 'you', side: 'long', symbol: 'SOL', entry: price * 0.99, stop: price * 0.97, target: price * 1.03, openedAt: from }
    const over = { ...open, kind: 'past', exit: price, closedAt: till }
    const last = { ...strand('new', 'you', 3), opened: from, closed: till }
    s.show({ ...trade, trade: open } as unknown as Scene)
    run(3000, undefined, 20)
    const high = [s.at.ring.y]
    s.show({ place: 'after', market, tf: '1h', candles: tf['1h'], price, others: [over], ring: { ...ring, loops: [...loops, last] } } as unknown as Scene)
    s.fly(last, { trade: over, ms: 1700, wait: 900 } as never)
    run(4500, () => void high.push(s.at.ring.y), 30)
    const way = high[high.length - 1] - high[0]
    for (let i = 1; i < high.length; i++) assert.ok((high[i] - high[i - 1]) * Math.sign(way) > -0.1, `it turned round at ${high[i].toFixed(0)}, frame ${i}`)
    const { loops: all } = (s as unknown as { ring: { loops: { id: string; a: number; flight: unknown }[] } }).ring
    const mine = all.find(l => l.id === 'new')
    assert.ok(mine && !mine.flight && mine.a > 0, 'the one that landed can be seen')
  })
}

test('a low phone whose words need all of it: the page goes without its chart, and no dot lies on them', async () => {
  const s = await stage(375, 553)
  const far = () => (s as unknown as { far: unknown[] }).far.length
  s.leave({ top: 400, over: 150, under: null, beside: null })
  s.show(trade)
  run(3000, undefined, 20)
  assert.ok(s.at.dot.a > 0.99, 'with room there it is')
  s.leave({ top: 273, over: 215, under: null, beside: null })
  run(1500, undefined, 20)
  assert.ok(s.at.dot.a < 0.01, `without, it still stands at ${s.at.dot.y.toFixed(0)}`)
  s.reach(0.6)
  run(500, undefined, 20)
  assert.equal(far(), 0, 'a yes that is held has no wire here')
  s.reach(0)
  s.leave({ top: 400, over: 150, under: null, beside: null })
  run(2000, undefined, 20)
  assert.ok(s.at.dot.a > 0.99 && Math.abs(s.at.dot.y - s.at.dot.price) < 1, 'and it comes back to the price')
})

test('on a phone the names of your indicators begin under the words beside the ring, and go back up when those are gone', async () => {
  // What draws them comes in a file of its own, once somebody has one.
  await import('../components/stage/chart/indicators')
  const s = await stage(390, 844)
  const chart = s.chart as unknown as { studies: { names: Map<string, { y: number }> } | null }
  const first = () => Math.min(...[...(chart.studies?.names.values() ?? [])].map(q => q.y))
  s.leave({ top: 600, over: null, under: null, beside: null })
  s.show({ ...trade, studies: [{ id: 'fast', kind: 'ema', n: 9 }] } as unknown as Scene)
  run(500, undefined, 20)
  for (let i = 0; i < 20 && !chart.studies; i++) await new Promise(r => setImmediate(r))
  run(2500, undefined, 20)
  const was = first()
  assert.ok(Number.isFinite(was))
  s.leave({ top: 600, over: null, under: null, beside: 150 })
  run(1500, undefined, 20)
  assert.ok(Math.abs(first() - was) < 0.5, 'words that end above the chart move nothing')
  s.leave({ top: 600, over: null, under: null, beside: 214 })
  run(1500, undefined, 20)
  assert.ok(first() >= 214 && first() - was < 60, `under the words, and no further: ${first()}, ${was} before`)
  s.leave({ top: 600, over: null, under: null, beside: null })
  run(1500, undefined, 20)
  assert.ok(Math.abs(first() - was) < 0.5, 'and back')
})

test('a climb too low to say anything is left out, and it can be lower once you are in the ring', () => {
  const at = (top: number, inside: boolean) => standing('agent', { W: 375, H: 553, phone: true, slack: 0, free: { top, over: null, under: null, beside: null }, inside })
  const high = (l: ReturnType<typeof standing>) => l.room.y1 - l.room.y0
  assert.equal(high(at(265, true)), 37)
  assert.ok(!at(265, true).flat && at(265, false).flat, 'at 37 px it only stands once you are in')
  assert.ok(!at(276, false).flat, 'at 48 px it always does')
  assert.ok(at(220, true).flat, 'and with no room it never does')
  assert.ok(at(220, true).ring.R < at(265, true).ring.R, 'the ring is the small one then')
})

test('words that stand at a place for a moment take only their own size along when they go', () => {
  const page = {}
  const step = {}
  const at = sizeHere()
  assert.deepEqual(at.now, { w: 0, h: 0 })
  at.is(page, { w: 121, h: 44 })
  at.is(step, null) // it came and went before anything measured it
  assert.equal(at.now.w, 121, 'the page’s own are still there')
  at.is(step, { w: 191, h: 22 })
  assert.equal(at.now.w, 191, 'the newest there count')
  at.is(page, { w: 130, h: 44 })
  assert.equal(at.now.w, 191, 'also when the ones under them grow')
  at.is(step, null)
  assert.deepEqual(at.now, { w: 130, h: 44 })
  at.is(page, null)
  assert.equal(at.now.w, 0)
})

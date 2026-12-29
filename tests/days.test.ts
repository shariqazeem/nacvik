import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import type { Candle } from '../lib/markets/types'
import type { Day, Plan } from '../lib/markets/days'

/**
 * The last thirty days in the box of a trade: what a day is, where a trade would have ended on it (lib/markets/days.ts), the
 * server's answer, which costs nothing once somebody has asked (app/api/days), and the drawing (components/screens/trade/fan.ts).
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-days-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const HOUR = 3_600_000
const DAY = 24 * HOUR
const M15 = 900_000
const NOW = Date.UTC(2026, 11, 24, 2, 31)
const TODAY = Date.UTC(2026, 11, 24)

// The exchange, for these tests: its list has SOL, HYPE, NEW and OLD, and every read of candles is counted.
const symbols = ['SOL', 'HYPE', 'NEW', 'OLD']
globalThis.fetch = (async (url: string | URL | Request) => {
  const u = String(url)
  const data = u.includes('/info') && !u.includes('prices') ? symbols.map(symbol => ({ symbol, tick_size: '0.01', lot_size: '0.01', max_leverage: 20, min_order_size: '10', instrument_type: 'perpetual' })) : []
  return new Response(JSON.stringify({ success: true, data }), { headers: { 'content-type': 'application/json' } })
}) as typeof fetch
const { daysOf, endOf, halfWay, stretch, worstOf } = await import('../lib/markets/days')
const { closedCandles, daysHere, forgetHistory, historyDeps, lastDays } = await import('../lib/markets/history')
const { GET } = await import('../app/api/days/route')
const { Fan } = await import('../components/screens/trade/fan')

let asked: string[] = []
/** The moment its first candle was, for a market that's new. */
let began = 0
const candle = (ts: number): Candle => ({ ts, o: 100, h: 102, l: 99, c: 101, v: 1 })
beforeEach(() => {
  asked = []
  began = 0
  forgetHistory()
  historyDeps.candles = async (symbol, start, end) => {
    asked.push(symbol)
    const out: Candle[] = []
    for (let ts = Math.ceil(Math.max(start, began) / M15) * M15; ts < end; ts += M15) out.push(candle(ts))
    return out
  }
})

/** A day that goes from 0 to `to` in a straight line, with one hour that reaches further. */
const day = (to: number, o: { at?: number; hi?: number; lo?: number } = {}): Day => {
  const c = Array.from({ length: 24 }, (_, i) => (to * (i + 1)) / 24)
  const hi = c.map((x, i) => Math.max(x, c[i - 1] ?? 0))
  const lo = c.map((x, i) => Math.min(x, c[i - 1] ?? 0))
  if (o.hi != null) hi[o.at ?? 0] = o.hi
  if (o.lo != null) lo[o.at ?? 0] = o.lo
  return { ts: 0, c, hi, lo }
}

test('its last thirty whole days: today isn’t one, and neither is a day with hours missing', () => {
  const [from, to] = stretch(NOW)
  assert.deepEqual([to, to - from], [TODAY, 30 * DAY])
  const hours = Array.from({ length: 31 * 24 + 2 }, (_, i) => candle(from - DAY + i * HOUR))
  const days = daysOf(hours, NOW)
  assert.equal(days.length, 30)
  assert.equal(days[0].ts, from)
  assert.deepEqual([days[0].hi[3], days[0].lo[3], days[0].c.length], [0.02, -0.01, 24])
  assert.equal(daysOf(hours.filter(c => c.ts < from + DAY + 5 * HOUR || c.ts >= from + 2 * DAY), NOW).length, 29)
  // An hour nobody traded in keeps the price before it, and the day stays whole.
  const quiet = daysOf(hours.filter(c => c.ts !== from + 7 * HOUR), NOW)
  assert.deepEqual([quiet.length, quiet[0].c[7], quiet[0].hi[7], quiet[0].lo[7]], [30, 0.01, 0.01, 0.01])
})

test('a day ends at the first of its lines, and an hour that reaches both at the worse one', () => {
  const long: Plan = { side: 'long', stop: 0.02, target: 0.04, out: null }
  assert.deepEqual(endOf(day(0.01), long), { from: 0, h: 24, at: 0.01, how: 'day' })
  assert.deepEqual(endOf(day(0.01, { at: 5, lo: -0.03 }), long), { from: 0, h: 5.5, at: -0.02, how: 'stop' })
  assert.deepEqual(endOf(day(0.01, { at: 5, hi: 0.05 }), long), { from: 0, h: 5.5, at: 0.04, how: 'target' })
  assert.equal(endOf(day(0.01, { at: 5, hi: 0.05, lo: -0.03 }), long).how, 'stop')
  assert.equal(endOf(day(0.01, { at: 5, hi: 0.05 }), { ...long, side: 'short' }).how, 'stop')
  // Without a stop its leverage ends it, and so it does before a stop that's further away than that.
  assert.deepEqual([worstOf({ stop: null, out: 0.3 }), worstOf({ stop: 0.05, out: 0.03 }), worstOf({ stop: 0.02, out: null }), worstOf({ stop: null, out: null })], [0.3, 0.03, 0.02, null])
  assert.deepEqual(endOf(day(0.01, { at: 5, lo: -0.06 }), { side: 'long', stop: 0.05, target: null, out: 0.03 }), { from: 0, h: 5.5, at: -0.03, how: 'stop' })
})

test('an order that waits goes in on the days that came to its price, and only what comes after that counts', () => {
  // A long that waits 2% under the price, with its stop 4% under it and its target 1% over it.
  const long: Plan = { side: 'long', entry: 0.02, stop: 0.04, target: 0.01, out: null }
  assert.deepEqual(endOf(day(0.01), long), { from: 24, h: 24, at: 0.01, how: 'never' })
  assert.deepEqual(endOf(day(0.03, { at: 5, lo: -0.025 }), long), { from: 5.4, h: 7.5, at: 0.01, how: 'target' })
  // Its target was reached before the price came down to it: it wasn't in yet.
  assert.deepEqual(endOf(day(0.03, { at: 20, lo: -0.025 }), { ...long, target: 0.029 }), { from: 20.4, h: 23.5, at: 0.029, how: 'target' })
  assert.deepEqual(endOf(day(0.001, { at: 5, lo: -0.025, hi: 0.02 }), long), { from: 5.4, h: 24, at: 0.001, how: 'day' }, 'nobody knows which came first in that hour, so its target doesn’t count')
  assert.deepEqual(endOf(day(0.01, { at: 5, lo: -0.05 }), long), { from: 5.4, h: 5.5, at: -0.04, how: 'stop' }, 'its stop does')
  assert.deepEqual(endOf(day(-0.03), long), { from: 15.4, h: 24, at: -0.03, how: 'day' })
  // Its target can be short of the price it waits under.
  assert.deepEqual(endOf(day(0.01, { at: 5, lo: -0.025 }), { ...long, target: -0.005 }), { from: 5.4, h: 6.5, at: -0.005, how: 'target' })
  // The same, the other way up.
  const short: Plan = { ...long, side: 'short' }
  assert.equal(endOf(day(-0.01), short).how, 'never')
  assert.deepEqual(endOf(day(-0.03, { at: 5, hi: 0.025 }), short), { from: 5.4, h: 7.5, at: -0.01, how: 'target' })
  assert.deepEqual(endOf(day(-0.01, { at: 5, hi: 0.05 }), short), { from: 5.4, h: 5.5, at: 0.04, how: 'stop' })
  // Its leverage ends it before a stop that's further away.
  assert.deepEqual(endOf(day(0.01, { at: 5, lo: -0.05 }), { ...long, out: 0.03 }), { from: 5.4, h: 5.5, at: -0.03, how: 'stop' })
})

test('half of the days went so far a trade’s way', () => {
  const days = [day(0.01), day(0.03), day(-0.02), day(0.02), day(-0.05)]
  assert.equal(halfWay(days, 'long'), 0.01)
  assert.equal(halfWay(days, 'short'), 0)
  assert.equal(halfWay([day(-0.02), day(-0.03), day(-0.01)], 'short'), 0.02)
  assert.equal(halfWay([], 'long'), 0)
})

test('what’s kept of a market already answers for nothing, and the first who asks costs one page', async () => {
  assert.equal(daysHere('SOL', NOW), null, 'nobody has it')
  assert.equal((await lastDays('SOL', { now: NOW, kind: 'view' })).length, 30)
  assert.deepEqual(asked, ['SOL'])
  await lastDays('SOL', { now: NOW + 5 * HOUR, kind: 'view' })
  assert.deepEqual(asked, ['SOL'], 'the same all day long')
  // Its practice has read another market: that's enough for this too, once a candle of today is in it.
  await closedCandles('HYPE', { now: NOW })
  asked = []
  assert.equal(daysHere('HYPE', NOW)?.length, 30)
  assert.deepEqual(asked, [])
  // Tomorrow today is one of them.
  assert.equal(daysHere('SOL', NOW + DAY), null)
  const then = await lastDays('SOL', { now: NOW + DAY, kind: 'view' })
  assert.deepEqual([then.length, then[29].ts, asked.length], [30, TODAY, 1])
})

const get = async (q: string, ip = '1.2.3.4') => {
  const r = await GET(new NextRequest(`http://localhost/api/days?${q}`, { headers: { 'x-forwarded-for': ip } }))
  return { status: r.status, cache: r.headers.get('cache-control') ?? '', body: (await r.json()) as { days?: Day[]; error?: string } }
}
test('the address that gives them: only markets the exchange has, kept by the browser, and a share for each address', async () => {
  const real = Date.now
  Date.now = () => NOW
  try {
    for (const q of ['', 'id=sol-abc', 'id=pac-NOPE', 'id=pac-SO%20L']) assert.deepEqual((await get(q)).body, { days: [] }, q)
    assert.deepEqual(asked, [])
    const a = await get('id=pac-SOL')
    assert.deepEqual([a.status, a.body.days!.length, a.cache], [200, 30, 'public, max-age=3600'])
    // Shortly before midnight a browser keeps them until then and no longer.
    Date.now = () => TODAY + DAY - 60_000
    assert.equal((await get('id=pac-SOL')).cache, 'public, max-age=60')
    Date.now = () => NOW
    // A market that's a few days old has as many as it has.
    began = TODAY - 4 * DAY
    assert.equal((await get('id=pac-NEW')).body.days!.length, 4)
    // The exchange doesn't answer: said, and nothing is kept.
    historyDeps.candles = async () => Promise.reject(new Error('down'))
    const down = await get('id=pac-OLD')
    assert.deepEqual([down.status, down.body.error], [503, 'No days right now. Try again in a moment.'])
  } finally {
    Date.now = real
  }
})

// ---- the drawing ------------------------------------------------------------------------------------------------

const PAGE = { dot: { x: 100, y: 300, r: 10, a: 1, price: 300 }, chart: { xe: 340, y0: 100, y1: 500, times: 526 } }
/** Two dollars are a hundred pixels: 100 stands at 300. */
const at = () => ({ ...PAGE, y: (price: number) => 300 - (price - 100) * 50 })
type Line = { pts: number[][]; color: unknown; a: number }
function paper() {
  const lines: Line[] = []
  const dots: { x: number; y: number; color: unknown; a: number }[] = []
  const words: string[] = []
  let pts: number[][] = []
  let arc: number[] | null = null
  const g = {
    globalAlpha: 1, strokeStyle: '' as unknown, fillStyle: '' as unknown, lineWidth: 1, font: '',
    beginPath: () => void ((pts = []), (arc = null)),
    moveTo: (x: number, y: number) => void pts.push([x, y]),
    lineTo: (x: number, y: number) => void pts.push([x, y]),
    arc: (x: number, y: number) => void (arc = [x, y]),
    stroke: () => void lines.push({ pts, color: g.strokeStyle, a: g.globalAlpha }),
    fill: () => void (arc && dots.push({ x: arc[0], y: arc[1], color: g.fillStyle, a: g.globalAlpha })),
    fillText: (s: string) => void words.push(s),
    measureText: (s: string) => ({ width: s.length * 7 }),
    createLinearGradient: () => {
      const stops: string[] = []
      return { stops, addColorStop: (_: number, c: string) => void stops.push(c) }
    },
  }
  const look = { up: '#00aa00', down: '#aa0000', ink: '#000000', faint: '#cccccc', grey: '#777777', paper: '#ffffff', font: 'x' }
  return { lines, dots, words, p: { g, dpr: 1, look, phone: false } as never }
}
const inkOf = (l: Line) => (l.color as { stops: string[] }).stops[1]
const settled = (fan: InstanceType<typeof Fan>) => {
  for (let i = 0; i < 200; i++) if (!fan.paint(paper().p, { a: 1, k: 1, dt: 1 / 60 })) break
  const s = paper()
  const busy = fan.paint(s.p, { a: 1, k: 1, dt: 1 / 60 })
  return { ...s, busy }
}
const DAYS = [day(0.01), day(0.01, { at: 5, lo: -0.03 }), day(0.03, { at: 9, hi: 0.05 }), day(-0.03)]

test('a thread for each day, from the price: it ends on your line, or runs to where your lines end', () => {
  const fan = new Fan('pac-SOL', DAYS, at)
  const t = { side: 'long' as const, price: 100, stop: 98, target: 104, liq: 70 }
  fan.asks = () => t
  assert.deepEqual(fan.counts, { n: 4, entry: 4, stop: 2, target: 1 })
  const { lines, dots, words, busy } = settled(fan)
  assert.equal(busy, false, 'and then it rests')
  assert.equal(lines.length, 4)
  assert.ok(lines.every(l => l.pts[0][0] === 100 && l.pts[0][1] === 300), 'all of them begin at the price')
  const ends = lines.map(l => ({ ink: inkOf(l), x: l.pts.at(-1)![0], y: Math.round(l.pts.at(-1)![1]) }))
  assert.deepEqual(ends.filter(e => e.ink === '#cccccc'), [{ ink: '#cccccc', x: 340, y: 250 }])
  assert.deepEqual(ends.filter(e => e.ink === '#aa0000').map(e => e.y), [400, 400], 'on the stop')
  assert.deepEqual(ends.filter(e => e.ink === '#00aa00').map(e => [e.x, e.y]), [[100 + 9.5 * 10, 100]], 'on the target, in the hour it got there')
  assert.deepEqual(dots.map(d => d.y).sort(), [100, 400, 400].filter(y => y > 100), 'a small dot where it met the line, as long as that’s on the chart')
  assert.deepEqual(words, ['24 h later'])
})

test('it follows the line in your hand, and a price that only breathes changes no number', () => {
  const fan = new Fan('pac-SOL', DAYS, at)
  let stop = 98
  let price = 100
  fan.asks = () => ({ side: 'long', price, stop, target: null, liq: null })
  assert.equal(fan.counts!.stop, 2)
  stop = 96.9
  assert.deepEqual(fan.counts, { n: 4, entry: 4, stop: 0, target: 0 }, 'further away than any of them went')
  stop = 98
  const { lines } = settled(fan)
  price = 100.02
  assert.equal(fan.counts!.stop, 2)
  // The drawing has its ends on the line itself, though the days were counted a breath ago.
  const after = settled(fan).lines.filter(l => inkOf(l) === '#aa0000')
  assert.ok(after.every(l => Math.abs(l.pts.at(-1)![1] - 400) < 0.01), String(after.map(l => l.pts.at(-1))))
  assert.equal(lines.length, 4)
  // Past its stop it's over: there's nothing to count, and nothing to draw.
  price = 97
  assert.equal(fan.counts, null)
  assert.equal(settled(fan).lines.length, 0)
})

test('an order that waits: a day has its colour from where it came to the price, and one that never did stays pale', () => {
  const fan = new Fan('pac-SOL', [day(0.01), day(0.01, { at: 5, lo: -0.03 }), day(0.02, { at: 3, lo: -0.015 }), day(-0.012)], at)
  let price = 100
  let entry: number | null = 99
  fan.asks = () => ({ side: 'long', price, entry, stop: 97.5, target: 101, liq: null })
  assert.deepEqual(fan.counts, { n: 4, entry: 3, stop: 1, target: 1 })
  const { lines, dots, busy } = settled(fan)
  assert.equal(busy, false)
  const ends = lines.map(l => ({ ink: inkOf(l), from: l.pts[0].map(Math.round), to: l.pts.at(-1)!.map(Math.round) }))
  const x = (h: number) => Math.round(100 + 10 * h)
  assert.deepEqual(ends.filter(e => e.ink === '#cccccc' && e.from[0] === 100).map(e => e.to), [[340, 250], [x(5.4), 350], [x(3.4), 350], [x(19.4), 350]], 'from the price to where it went in, or all the way')
  assert.deepEqual(ends.filter(e => e.from[0] !== 100), [
    { ink: '#cccccc', from: [x(19.4), 350], to: [340, 360] },
    { ink: '#aa0000', from: [x(5.4), 350], to: [x(5.5), 425] },
    { ink: '#00aa00', from: [x(3.4), 350], to: [x(11.5), 250] },
  ])
  assert.deepEqual(dots.filter(d => d.color === '#000000').map(d => [Math.round(d.x), Math.round(d.y)]), [[x(5.4), 350], [x(3.4), 350], [x(19.4), 350]], 'a dot in ink where it went in')
  assert.deepEqual(dots.filter(d => d.color !== '#000000').map(d => Math.round(d.y)), [425, 250])
  // The market has come to it: there's nothing to wait for, and nothing to count.
  price = 99
  assert.equal(fan.counts, null)
  // Now, instead of at a price: all of them are in from the start.
  price = 100
  entry = null
  assert.equal(fan.count(fan.asks()!)?.entry, 4)
  const now = settled(fan)
  assert.equal(now.lines.length, 4)
  assert.equal(now.dots.filter(d => d.color === '#000000').length, 0)
})

test('while you pull the dot they begin at the price; a tick later they’re still tied to it', () => {
  const fan = new Fan('pac-SOL', DAYS, () => ({ ...at(), dot: { ...PAGE.dot, y: 380 } }))
  fan.asks = () => ({ side: 'long', price: 100, stop: 98.4, target: null, liq: null })
  assert.ok(settled(fan).lines.every(l => l.pts[0][1] === 300))
  const near = new Fan('pac-SOL', DAYS, () => ({ ...at(), dot: { ...PAGE.dot, y: 304 } }))
  near.asks = fan.asks
  assert.ok(settled(near).lines.every(l => l.pts[0][1] === 304))
})

test('it goes when you’ve gone back in time or there’s no room, and leaves as it was', () => {
  let page = at()
  const fan = new Fan('pac-SOL', DAYS, () => page)
  fan.asks = () => ({ side: 'short', price: 100, stop: 102, target: 96, liq: 130 })
  assert.equal(settled(fan).lines.length, 4)
  page = { ...at(), dot: { ...PAGE.dot, a: 0 } }
  assert.equal(settled(fan).lines.length, 0)
  page = { ...at(), chart: { ...PAGE.chart, xe: 120 } }
  assert.equal(settled(fan).lines.length, 0)
  page = at()
  // The order is gone, and the stage still paints it out.
  fan.asks = () => null
  assert.equal(fan.counts, null)
  assert.equal(settled(fan).lines.length, 4)
})

test('without a target the chart makes room for as far as half of the days went, and holds it while the price only moves a little', () => {
  const fan = new Fan('pac-SOL', [day(-0.02), day(-0.03), day(-0.01)], at)
  assert.equal(fan.reach({ side: 'short', price: 100 }), 98)
  assert.equal(fan.reach({ side: 'short', price: 100.5 }), 98)
  assert.ok(Math.abs(fan.reach({ side: 'short', price: 102 }) - 99.96) < 1e-9)
  assert.equal(fan.reach({ side: 'long', price: 100 }), 100)
})

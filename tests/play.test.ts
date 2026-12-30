import { test } from 'node:test'
import assert from 'node:assert/strict'
import { bare, forHow, justPast, levelsThen, lineOf, lineWorth, priceOn, ranOf, wayOf, would, worthAt, worthThen, type Ran } from '../components/screens/past/play'
import { ruleOf } from '../components/screens/past/rule'
import { wire } from '../components/screens/past/Strand'
import { dayOf } from '../components/screens/past/words'
import { View } from '../components/stage/chart/camera'
import { candles, type Pen } from '../components/stage/chart/paint'
import type { Change } from '../lib/agent/adapt'
import { lineTo, PATH_N, pathBetween } from '../lib/agent/path'
import { example } from '../lib/example'
import { FRAME_MS, type Candle, type Frame } from '../lib/markets/types'
import { fillPrice, grossPnl, liquidationPrice, PERP_SLIPPAGE, TAKER_FEE } from '../lib/practice/math'
import type { PositionView } from '../lib/views'
import kept from './play-candles.json'

/**
 * One trade played back, and what one change would have made of it (components/screens/past/play.ts). First on the trades
 * of the example, on the real candles they came from; then on candles made up for one question each.
 */

const cents = (x: number) => Math.round(x * 100) / 100
const { me } = example('trading')
const all = [...me.you.closed.map(p => [`y${p.id}`, p] as const), ...me.agent.closed.map(p => [`p${p.id}`, p] as const), ...me.agent.real.closed!.map(p => [`r${p.id}`, p] as const)]
const real = Object.entries(kept as Record<string, { tf: string; from: number; c: number[][] }>).map(([id, k]) => {
  const tf = k.tf as Frame
  const cs: Candle[] = k.c.map(([o, h, l, c], i) => ({ ts: k.from + i * FRAME_MS[tf], o, h, l, c, v: 0 }))
  return { id, tf, cs, t: ranOf(all.find(([x]) => x === id)![1])! }
})
/** What the practice book itself keeps for a trade that comes out at a line: a little past it, and two fees. */
const booked = (t: Ran, line: number, entry = t.entry, lev = t.lev) => {
  const size = t.margin * lev
  const qty = size / entry
  const exit = fillPrice(line, t.side, PERP_SLIPPAGE, false)
  return cents(grossPnl(t.side, qty, entry, exit) - size * TAKER_FEE - qty * exit * TAKER_FEE)
}
const HOW = { stop: 'stop', target: 'target', liquidated: 'liquidated', manual: 'closed', rule: 'closed' } as const

test('a change that changes nothing gives every trade its own result, to the cent', () => {
  assert.equal(all.length, 73)
  for (const [id, p] of all) {
    const t = ranOf(p)!
    // Whether its candles are there or not: what happened, happened.
    const w = would(t, [], '15m', {})
    assert.deepEqual([id, w.pnl, w.how, w.price, w.at], [id, p.pnl, HOW[p.reason!], p.exit, p.closed_at! * 1000])
  }
  for (const { id, tf, cs, t } of real) {
    for (const same of [{}, { stop: t.stop! }, { target: t.target! }, { entry: t.entry }, { lev: t.lev }]) {
      const w = would(t, cs, tf, same)
      assert.deepEqual([id, w.pnl, w.how, w.at], [id, t.pnl, HOW[t.reason!], t.to], JSON.stringify(same))
    }
  }
})

test('a target the price reached ends it there', () => {
  let n = 0
  for (const { id, tf, cs, t } of real)
    for (const share of [0.25, 0.5, 0.75, 0.98]) {
      const best = t.side === 'long' ? t.hi : t.lo
      const target = t.entry + (best - t.entry) * share
      if (Math.abs(target / t.entry - 1) < 0.0005) continue
      const w = would(t, cs, tf, { target })
      assert.deepEqual([id, w.how, w.price, w.pnl], [id, 'target', target, booked(t, target)])
      assert.ok(w.at > t.from && w.at <= t.to, `${id} at ${share}`)
      n++
    }
  assert.ok(n >= 48, String(n))
})

test('a stop the price passed ends it there', () => {
  let n = 0
  for (const { id, tf, cs, t } of real)
    for (const share of [0.25, 0.5, 0.75, 0.98]) {
      const worst = t.side === 'long' ? t.lo : t.hi
      const stop = t.entry + (worst - t.entry) * share
      if (Math.abs(stop / t.entry - 1) < 0.0005) continue
      const w = would(t, cs, tf, { stop })
      assert.deepEqual([id, w.how, w.price, w.pnl], [id, 'stop', stop, booked(t, stop)])
      assert.ok(w.at > t.from && w.at <= t.to, `${id} at ${share}`)
      n++
    }
  assert.ok(n >= 48, String(n))
})

test('a stop further away lets it run on, until the next line it meets', () => {
  const met: Record<string, number> = {}
  for (const { id, tf, cs, t } of real) {
    if (t.reason !== 'stop') continue
    const d = t.side === 'long' ? 1 : -1
    for (const times of [1.1, 1.6, 2.5]) {
      const stop = t.entry + (t.stop! - t.entry) * times
      const w = would(t, cs, tf, { stop })
      // The plain way: whole candles after the real close, the stop first.
      const later = cs.filter(q => q.ts + FRAME_MS[tf] > t.to)
      const at = later.find(q => (d > 0 ? q.l <= stop || q.h >= t.target! : q.h >= stop || q.l <= t.target!))
      const how = !at ? 'open' : (d > 0 ? at.l <= stop : at.h >= stop) ? 'stop' : 'target'
      assert.equal(w.how, how, `${id} at ${times}`)
      assert.ok(w.at >= t.to, id)
      assert.equal(w.pnl, how === 'open' ? cents(worthAt(t, cs[cs.length - 1].c)) : booked(t, how === 'stop' ? stop : t.target!), id)
      met[how] = (met[how] ?? 0) + 1
    }
  }
  assert.ok(met.stop && met.target && met.open, JSON.stringify(met))
})

test('leverage is the same way with more or less of it, until it closes it out', () => {
  let out = 0
  for (const { id, tf, cs, t } of real) {
    const less = would(t, cs, tf, { lev: 1 })
    assert.equal(less.how, HOW[t.reason!], id)
    assert.ok(Math.abs(less.pnl - t.pnl / t.lev) < 0.0051, `${id} ${less.pnl}`)
    const most = would(t, cs, tf, { lev: t.most })
    const liq = liquidationPrice(t.entry, t.side, t.most, t.most)
    if ((t.side === 'long' ? liq > t.stop! : liq < t.stop!) && (t.side === 'long' ? t.lo <= liq : t.hi >= liq)) {
      assert.equal(most.how, 'liquidated', id)
      // Everything it put in, and the fee for going in.
      assert.equal(most.pnl, cents(-t.margin * (1 + t.most * TAKER_FEE)), id)
      out++
    } else assert.equal(most.how, HOW[t.reason!], id)
  }
  assert.ok(out > 0)
})

test('in at a better price it reached: the same end, from there', () => {
  for (const { id, tf, cs, t } of real) {
    const worst = t.side === 'long' ? t.lo : t.hi
    const entry = t.entry + (worst - t.entry) * 0.6
    const w = would(t, cs, tf, { entry })
    assert.deepEqual([id, w.how, w.at, w.entry], [id, HOW[t.reason!], t.to, entry])
    assert.ok(w.from > t.from && w.from < t.to, id)
    assert.ok(w.pnl > t.pnl, id)
    // Nobody saw a third off its price: no trade, and nothing made.
    const never = would(t, cs, tf, { entry: t.entry * (t.side === 'long' ? 0.67 : 1.33) })
    assert.deepEqual([never.how, never.pnl], ['never', 0], id)
  }
})

test('its way starts where it went in and ends where it came out, and the number that runs ends on its result', () => {
  for (const { id, tf, cs, t } of real) {
    const way = wayOf(t.from, t.entry, t.to, t.exit, cs, tf)
    assert.deepEqual(way[0], [t.from, t.entry], id)
    assert.deepEqual(way[way.length - 1], [t.to, t.exit], id)
    assert.ok(way.every(([at], i) => !i || at > way[i - 1][0]), id)
    assert.equal(priceOn(way, t.from - 1), t.entry)
    assert.equal(priceOn(way, t.to + 1), t.exit)
    // From the fee for going in to its result, without a step at the end.
    assert.ok(Math.abs(worthThen(t, way, t.from, t.pnl) + t.margin * t.lev * TAKER_FEE) < 0.001, id)
    assert.equal(worthThen(t, way, t.to, t.pnl), t.pnl)
    assert.ok(Math.abs(worthThen(t, way, t.to - 1, t.pnl) - t.pnl) < 0.006, id)
  }
})

test('without its candles a trade still has its own line: the way it went, to a hundredth of what it risked', () => {
  for (const { id, tf, cs, t } of real) {
    const line = lineOf(t, pathBetween({ ...t, openedAt: t.from, closedAt: t.to }, cs, FRAME_MS[tf]))
    const way = wayOf(t.from, t.entry, t.to, t.exit, cs, tf)
    assert.equal(line.length, PATH_N, id)
    assert.deepEqual([line[0], line[PATH_N - 1]], [[t.from, t.entry], [t.to, t.exit]], id)
    const risk = Math.abs(t.entry - t.stop!)
    for (const [at, price] of line) assert.ok(Math.abs(price - priceOn(way, at)) <= risk * 0.0051, `${id} at ${at}`)
  }
})

test('one whose way was never read is only its two ends, and what lies past ten times its risk is left out', () => {
  const { t } = real[0]
  assert.deepEqual(lineOf(t, lineTo(t)), [[t.from, t.entry], [t.to, t.exit]])
  const far = lineOf({ ...t, stop: null }, [0, 4, 9.99, 9.99, 9.99])
  assert.deepEqual([far.length, far[far.length - 1]], [3, [t.to, t.exit]])
})

test('that line stands on a chart that shows its days and its prices, and no candle', () => {
  for (const { id, tf, t } of real) {
    const prices = [t.entry, t.exit, t.stop!, ...(t.target ? [t.target] : [])]
    const on = bare(prices, t.from, t.to, tf)
    const ms = FRAME_MS[tf]
    assert.ok(on.prices[0] > 0 && prices.every(p => p > on.prices[0] && p < on.prices[1]), id)
    assert.ok(on.candles[0].ts < t.from && on.candles[on.candles.length - 1].ts > t.to && on.candles.every((q, i, l) => q.ts % ms === 0 && (!i || q.ts === l[i - 1].ts + ms)), id)
    let drawn = 0
    const g = new Proxy({}, { get: (_, k) => (k === 'fillRect' || k === 'strokeRect' ? () => drawn++ : undefined), set: () => true })
    const v = (cs: Candle[]) => new View({ x: 0, y: 164, w: 1000, h: 578 }, 900, cs.length, 8, ...on.prices, cs, ms)
    const all = (cs: Candle[]) => candles({ g, dpr: 1, look: {}, phone: false } as unknown as Pen, v(cs), cs, { from: 0, to: cs.length, a: 1, edge: () => 1 })
    all(on.candles)
    assert.equal(drawn, 0, id)
    // The same ones at a price of its own are drawn: the counting works.
    all(on.candles.map(q => ({ ...q, o: t.entry, h: t.entry, l: t.entry, c: t.entry })))
    assert.ok(drawn > 0, id)
  }
})

// ---- one question each, on candles made up for it ----------------------------------------------------

const H = 3_600_000
const T0 = Date.UTC(2026, 11, 1)
/** Hours as [high, low, close]. Each opens where the last one closed. */
const hours = (l: [number, number, number][]): Candle[] => l.map(([h, lo, c], i) => ({ ts: T0 + i * H, o: i ? l[i - 1][2] : c, h, l: lo, c, v: 0 }))
/** A long at 100, a stop at 98, a target at 104: $100 at 5×, in at the open of the third hour. */
const view = (o: Partial<PositionView> = {}): PositionView => {
  const p = { side: 'long' as const, leverage: 5, max_leverage: 20, margin: 100, entry: 100, stop: 98, target: 104, opened_at: (T0 + 2 * H) / 1000, closed_at: (T0 + 5 * H + H / 2) / 1000, exit: 97.98, reason: 'stop' as const, hi: 101, lo: 98.4, ...o }
  const size = p.margin * p.leverage
  const qty = size / p.entry
  const exit = p.exit ?? p.entry
  const made = { liq: liquidationPrice(p.entry, p.side, p.leverage, p.max_leverage), pnl: grossPnl(p.side, qty, p.entry, exit) - size * TAKER_FEE - qty * exit * TAKER_FEE }
  return { ...made, ...p } as PositionView
}
const DOWN = hours([[100.4, 99.6, 100], [100.4, 99.6, 100], [101, 99.5, 100.6], [100.8, 99, 99.2], [99.4, 98.4, 98.6], [98.8, 97, 97.4], [99, 97.2, 98.9], [102, 98.8, 101.8], [104.6, 101.5, 104.2]])

test('one that’s open has nothing to play back', () => {
  assert.equal(ranOf(view({ closed_at: null, exit: null })), null)
})

test('a line nobody moved wasn’t hit before it really closed, whatever a wick says', () => {
  // The third hour's low goes under the stop, and it didn't end there: the exchange's price and the candle's differ.
  const cs = DOWN.map((q, i) => (i === 3 ? { ...q, l: 97.9 } : q))
  const w = would(ranOf(view())!, cs, '1h', { target: 110 })
  assert.deepEqual([w.how, w.at], ['stop', T0 + 5 * H + H / 2])
})

test('the rest of its last candle came after it closed', () => {
  const t = ranOf(view())!
  // 97.5 lies under the real stop and inside that hour's low: price went there after.
  const w = would(t, DOWN, '1h', { stop: 97.5 })
  assert.deepEqual([w.how, w.price, w.at > t.to, w.at < T0 + 6 * H], ['stop', 97.5, true, true])
  // Under everything: it runs on, to its target.
  const on = would(t, DOWN, '1h', { stop: 96 })
  assert.deepEqual([on.how, on.price, on.pnl], ['target', 104, booked(t, 104)])
  assert.ok(on.at > T0 + 8 * H)
})

test('nothing hit yet: it’s still open, at the last price', () => {
  const t = ranOf(view())!
  const w = would(t, DOWN.slice(0, 8), '1h', { stop: 96 })
  assert.deepEqual([w.how, w.price, w.at, w.pnl], ['open', 101.8, T0 + 8 * H, cents(worthAt(t, 101.8))])
})

test('a candle that reaches both lines: the stop counts', () => {
  const cs = DOWN.map((q, i) => (i === 3 ? { ...q, h: 101, l: 99 } : q))
  const w = would(ranOf(view())!, cs, '1h', { stop: 99.2, target: 100.9 })
  // Its target came nearer too, and the hour before had reached that one alone.
  assert.equal(w.how, 'target')
  const both = would(ranOf(view())!, cs.map((q, i) => (i === 2 ? { ...q, h: 100.7, c: 100.6 } : q)), '1h', { stop: 99.2, target: 100.9 })
  assert.equal(both.how, 'stop')
})

test('what a candle did before it went in doesn’t count', () => {
  // In at half past two: that hour had fallen to 98.9 before. The trade itself never saw less than 99.6 until much later.
  const cs = DOWN.map((q, i) => (i === 2 ? { ...q, l: 98.9 } : i > 2 && i < 5 ? { ...q, l: 99.7, h: 100.6, c: 100 } : q))
  const t = ranOf(view({ opened_at: (T0 + 2.5 * H) / 1000, lo: 99.6 }))!
  const w = would(t, cs, '1h', { stop: 99 })
  // In the hour it really ended, on the way down.
  assert.deepEqual([w.how, w.at > T0 + 5 * H, w.at <= t.to], ['stop', true, true])
})

test('one you closed by hand still ends when you closed it, unless a line you moved came sooner', () => {
  const t = ranOf(view({ reason: 'manual', exit: 98.6, closed_at: (T0 + 5 * H) / 1000 }))!
  assert.deepEqual([would(t, DOWN, '1h', { stop: 97 }).how, would(t, DOWN, '1h', { stop: 97 }).pnl], ['closed', t.pnl])
  assert.equal(would(t, DOWN, '1h', { stop: 99 }).how, 'stop')
  assert.equal(would(t, DOWN, '1h', { target: 100.8 }).how, 'target')
})

test('more leverage closes it out before its stop', () => {
  const t = ranOf(view({ stop: 95, exit: 96.98, reason: 'manual', lo: 96.9, closed_at: (T0 + 6 * H) / 1000 }))!
  const w = would(t, DOWN, '1h', { lev: 20 })
  assert.equal(w.how, 'liquidated')
  assert.equal(w.pnl, cents(-100 * (1 + 20 * TAKER_FEE)))
  assert.ok(Math.abs(w.price - liquidationPrice(100, 'long', 20, 20)) < 1e-9)
})

test('one that was closed out keeps its own result, and less leverage lets it live', () => {
  const liq = liquidationPrice(100, 'long', 20, 20)
  const t = ranOf(view({ leverage: 20, stop: null, target: 104, exit: liq, lo: liq, reason: 'liquidated', pnl: -100.8, closed_at: (T0 + 5 * H + H / 2) / 1000 }))!
  assert.deepEqual([would(t, DOWN, '1h', {}).how, would(t, DOWN, '1h', {}).pnl], ['liquidated', -100.8])
  const w = would(t, DOWN, '1h', { lev: 5 })
  assert.deepEqual([w.how, w.price], ['target', 104])
  // A stop nearer than that would have saved most of it.
  assert.deepEqual([would(t, DOWN, '1h', { stop: 99 }).how, would(t, DOWN, '1h', { stop: 99 }).pnl], ['stop', booked(t, 99)])
})

test('funding counts, as it was', () => {
  const paid = view()
  const t = ranOf({ ...paid, pnl: paid.pnl! - 1.5 })!
  assert.ok(Math.abs(t.rest - 1.5) < 1e-9)
  assert.equal(would(t, DOWN, '1h', {}).pnl, cents(paid.pnl! - 1.5))
  assert.equal(would(t, DOWN, '1h', { stop: 96 }).pnl, cents(booked(t, 104) - 1.5))
  // A record kept to the cent isn't funding.
  assert.equal(ranOf({ ...paid, pnl: cents(paid.pnl!) })!.rest, 0)
})

test('no trade, no money', () => {
  assert.deepEqual([would(ranOf(view())!, DOWN, '1h', { skip: true }).how, would(ranOf(view())!, DOWN, '1h', { skip: true }).pnl], ['skip', 0])
})

test('the number at its own stop is the result it had', () => {
  const t = ranOf(view())!
  assert.equal(cents(lineWorth(t, 98)), t.pnl)
  assert.equal(cents(lineWorth(t, 104)), booked(t, 104))
  // Never more than everything it put in.
  assert.equal(cents(lineWorth(t, 50)), cents(-100 * (1 + 5 * TAKER_FEE)))
})

test('levels are the ones that stood when it went in', () => {
  const wave: [number, number, number][] = Array.from({ length: 40 }, (_, i) => {
    const c = 100 + 2 * Math.sin((i / 8) * 2 * Math.PI)
    return [c + 0.2, c - 0.2, c]
  })
  const cs = hours([...wave, ...Array.from({ length: 10 }, (): [number, number, number] => [90.2, 89.8, 90])])
  const t = ranOf(view({ opened_at: (T0 + 40 * H) / 1000, closed_at: (T0 + 45 * H) / 1000 }))!
  const l = levelsThen(t, cs, '1h')
  assert.deepEqual(l.map(x => x.role), ['support', 'resistance'])
  assert.ok(l[0].price < 100 && l[0].price > 97.5 && l[1].price > 100 && l[1].price < 102.5)
  assert.ok(l.every(x => x.at.every(at => at < t.from)))
  // What its record says it saw comes first.
  assert.equal(levelsThen(t, cs, '1h', { support: 97.9 })[0].price, 97.9)
  assert.ok(justPast('long', 98) < 98 && justPast('short', 98) > 98)
})

test('how long, in words', () => {
  assert.deepEqual([20_000, 40 * 60_000, 247 * 60_000, 30 * H, 26 * H - 1, 80 * H, 120 * H].map(forHow), ['a minute', '40 min', '4 h 7 min', '1 day 6 h', '1 day 2 h', '3 days 8 h', '5 days'])
})

// ---- what a change becomes ---------------------------------------------------------------------------

const RULES: Change = { sides: ['long', 'short'], entry: 'level', withTrendOnly: false, stopPct: 0.015, targetPct: 0.03 }
const rule = (c: Parameters<typeof ruleOf>[1], o: Partial<Parameters<typeof ruleOf>[2]> = {}) => ruleOf(ranOf(view())!, c, { yours: false, now: RULES, levels: [], ...o })

test('a stop or a target becomes its own rule, measured from where it went in', () => {
  const r = rule({ stop: 97.5 })
  assert.ok(typeof r === 'object')
  assert.deepEqual([r.edit?.stopPct, r.edit?.targetPct, r.words, r.safer, r.list], [0.025, 0.03, 'Stop 2.5% away', false, []])
  const near = rule({ stop: 99 })
  assert.ok(typeof near === 'object' && near.safer)
  const both = rule({ stop: 99, target: 105 })
  assert.ok(typeof both === 'object')
  assert.deepEqual([both.words, both.safer], ['Stop 1%, target 5% away', false])
})

test('over a stop by the chart, a stop you pulled is a percent of its own, and its take profit goes with it', () => {
  const now: Change = { ...RULES, stopPct: 0.08, targetPct: 0.16, atChart: true, times: 2 }
  const r = rule({ stop: 99 }, { now })
  assert.ok(typeof r === 'object')
  assert.deepEqual([r.edit, r.safer], [{ ...RULES, stopPct: 0.01, targetPct: 0.02 }, false], 'another stop, not the same one nearer')
  const far = rule({ target: 105 }, { now })
  assert.ok(typeof far === 'object')
  assert.deepEqual([far.edit, far.safer], [{ ...RULES, stopPct: 0.08, targetPct: 0.05, atChart: true }, false])
  const own = rule({ stop: 99 }, { now: { ...RULES, stopPct: 0.08, atChart: true } })
  assert.ok(typeof own === 'object' && !own.safer && own.edit?.targetPct === 0.03)
})

test('some changes are never a rule, and each says why', () => {
  assert.equal(rule({ lev: 8 }), 'more')
  assert.equal(rule({ lev: 2 }), 'limit')
  assert.equal(rule({ entry: 99.1 }), 'off')
  assert.equal(rule({ stop: 98.5 }), 'same')
  assert.equal(rule({ stop: 97 }, { now: null }), 'none')
})

test('what it can’t practise by goes on your own list', () => {
  const r = rule({ lev: 2 }, { yours: true })
  assert.ok(typeof r === 'object')
  assert.deepEqual([r.edit, r.list, r.words], [null, [{ key: 'leverage', value: 2 }], '2× at most'])
  const skip = rule({ skip: true }, { yours: true, withTrend: false })
  assert.ok(typeof skip === 'object')
  assert.deepEqual(skip.list, [{ key: 'trend', value: null }])
})

test('a day goes without its year until it’s so long ago that you could take it for another one', () => {
  const now = Date.parse('2027-01-04T10:00:00Z')
  const said = (day: string) => dayOf(Date.parse(day) / 1000, now, 'UTC')
  assert.deepEqual(['2027-01-04T00:10:00Z', '2027-01-03T23:50:00Z', '2026-12-24T12:00:00Z', '2026-03-10T12:00:00Z'].map(said), ['Today', 'Yesterday', '24 Dec', '10 Mar'])
  assert.equal(said('2026-03-09T12:00:00Z'), '9 Mar 2026')
})

test('a trade as a line: however much it was up, it stays under the day written over it, and a bigger one still goes higher', () => {
  // How high the line itself goes, between its points too.
  const top = (path: number[]) => {
    const y = [...wire(path).d.matchAll(/[\d.]+ ([\d.]+)/g)].map(m => Number(m[1]))
    let best = y[0]!
    for (let i = 0; i + 3 < y.length; i += 3) for (let k = 0; k <= 1; k += 0.05) best = Math.min(best, (1 - k) ** 3 * y[i]! + 3 * (1 - k) ** 2 * k * y[i + 1]! + 3 * (1 - k) * k * k * y[i + 2]! + k ** 3 * y[i + 3]!)
    return best
  }
  const best = [0.5, 1, 2, 3, 6, 40].map(r => top([0, r / 2, r, r, r, r, r / 2, -1]))
  for (const [i, y] of best.entries()) {
    assert.ok(y > 17.5, `${y}`)
    if (i) assert.ok(y < best[i - 1]!, `${y} after ${best[i - 1]}`)
  }
  // Up to what it risked it's the same distance up as down.
  assert.deepEqual([wire([0, 1]).end[1], wire([0, -1]).end[1]], [35, 73])
})

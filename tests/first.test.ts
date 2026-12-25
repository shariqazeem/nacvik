import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answersFrom, closeFirst, FIRST_ACCOUNT, gainAt, moveFirst, openFirst, playback, practiseAfter, riskOf, runFirst, stopAway, type FirstTrade } from '../lib/course/first'
import { cleanTrades, FIRST_KEPT, keptEven, widened } from '../lib/course/kept'
import { hasLessons, lessonsStrategy } from '../lib/course/start'
import { TAKER_FEE } from '../lib/practice/math'
import type { Candle } from '../lib/markets/types'

/**
 * A first trade with practice money and no wallet, on the last day of real prices played back: what the chart shows is
 * what the stop and the take profit are checked against, the numbers are the ones a real trade would show, and what
 * your agent takes from it is inside your limits.
 */

const M5 = 300_000
const H1 = 3_600_000
const T0 = Date.UTC(2026, 11, 21, 0, 0)
const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} is not ${b}`)

/** Candles from a list of closes, with a wick either side. */
const candles = (closes: number[], step = M5, wick = 0.1): Candle[] =>
  closes.map((c, i) => {
    const o = i ? closes[i - 1] : c
    return { ts: T0 + i * step, o, h: Math.max(o, c) + wick, l: Math.min(o, c) - wick, c, v: 1 }
  })
const flat = (n: number, p = 100) => Array.from({ length: n }, () => p)

const order = (over: Partial<Parameters<typeof openFirst>[0]> = {}) => {
  const r = openFirst({ symbol: 'SOL', maxLeverage: 20, side: 'long', margin: 100, lev: 3, price: 100, stop: 98, target: 104, at: T0, ...over })
  assert.ok('trade' in r, 'problem' in r ? r.problem : '')
  return r.trade
}

test('price inside a candle keeps to the candle: its open, its high, its low and its close', () => {
  const up: Candle = { ts: T0, o: 100, h: 103, l: 99, c: 102, v: 1 }
  const down: Candle = { ts: T0 + M5, o: 102, h: 102.5, l: 97, c: 98, v: 1 }
  const play = playback([up, down, ...candles(flat(20, 98)).map((c, i) => ({ ...c, ts: T0 + (i + 2) * M5 }))], '5m')!
  assert.equal(play.priceAt(T0), 100)
  near(play.priceAt(T0 + M5 - 0.001), 102, 0.001)
  assert.deepEqual(play.between(T0, T0 + M5 - 0.001).lo, 99)
  assert.deepEqual(play.between(T0, T0 + M5 - 0.001).hi, 103)
  // A candle that closed up touches its low first: early in it, the high hasn't been seen yet.
  assert.ok(play.between(T0, T0 + 0.1 * M5).hi <= 100)
  // One that closed down goes to its high first.
  assert.ok(play.between(T0 + M5, T0 + 1.05 * M5).lo >= 102)
  // Over both candles, the whole of both.
  assert.deepEqual(play.between(T0, T0 + 2 * M5 - 0.001), { hi: 103, lo: 97 })
  // The same stretch read backwards is the same stretch.
  assert.deepEqual(play.between(T0 + 1.4 * M5, T0 + 0.2 * M5), play.between(T0 + 0.2 * M5, T0 + 1.4 * M5))
})

test('stepping through a day in small steps sees every high and low that one big step sees', () => {
  const day = candles(Array.from({ length: 288 }, (_, i) => 100 + 4 * Math.sin(i / 17) + 1.3 * Math.sin(i / 3)))
  const play = playback(day, '5m')!
  let hi = -Infinity
  let lo = Infinity
  for (let t = play.from; t < play.to; t += 15_000) {
    const r = play.between(t, Math.min(t + 15_000, play.to))
    hi = Math.max(hi, r.hi)
    lo = Math.min(lo, r.lo)
    assert.ok(r.lo <= play.priceAt(t) + 1e-9 && play.priceAt(t) - 1e-9 <= r.hi)
  }
  near(hi, Math.max(...day.map(c => c.h)))
  near(lo, Math.min(...day.map(c => c.l)))
})

test('the hour still forming is built from the five-minute candles so far, and never knows its close', () => {
  const fine = candles(Array.from({ length: 48 }, (_, i) => 100 + i))
  const play = playback(fine, '5m')!
  const hours: Candle[] = Array.from({ length: 4 }, (_, h) => {
    const part = fine.slice(h * 12, h * 12 + 12)
    return { ts: T0 + h * H1, o: part[0].o, h: Math.max(...part.map(c => c.h)), l: Math.min(...part.map(c => c.l)), c: part[11].c, v: 1 }
  })
  const at = T0 + 2 * H1 + 20 * 60_000
  const { closed, forming } = play.asOf(hours, '1h', at)
  assert.equal(closed, 2)
  assert.equal(forming!.ts, T0 + 2 * H1)
  assert.equal(forming!.o, hours[2].o)
  assert.ok(forming!.h < hours[2].h, 'it can’t have seen the rest of the hour')
  near(forming!.c, play.priceAt(at))
  // On the hour, the last one has closed and the new one has only just begun.
  const on = play.asOf(hours, '1h', T0 + 3 * H1)
  assert.equal(on.closed, 3)
  assert.equal(on.forming!.o, on.forming!.c)
  // Before the fine candles begin, it's the candle as it closed.
  const before: Candle = { ts: T0 - H1, o: 99, h: 101, l: 98, c: 100, v: 1 }
  assert.deepEqual(play.asOf([before, ...hours], '1h', T0 - H1 / 2), { closed: 0, forming: before })
})

test('too few candles, or broken ones, and there’s nothing to play', () => {
  assert.equal(playback([], '5m'), null)
  assert.equal(playback(candles(flat(5)), '5m'), null)
  assert.equal(playback(candles(flat(20)).map(c => ({ ...c, l: 0 })), '5m'), null)
})

test('what it makes is what a real trade of that size would make, after both fees', () => {
  const t = order()
  // $300 of SOL, up 4%: $12, less the fee on $300 and on $312.
  near(gainAt(t, 104), 12 - (300 + 312) * TAKER_FEE, 1e-9)
  near(gainAt(t, 98), -6 - (300 + 294) * TAKER_FEE, 1e-9)
  const s = order({ side: 'short', stop: 102, target: 96 })
  near(gainAt(s, 96), 12 - (300 + 288) * TAKER_FEE, 1e-9)
  // Nothing moved: only the fees.
  near(gainAt(t, 100), -600 * TAKER_FEE, 1e-9)
})

test('an order that couldn’t work says why, and leverage stays within 5×', () => {
  const bad = (over: Partial<Parameters<typeof openFirst>[0]>) => {
    const r = openFirst({ symbol: 'SOL', maxLeverage: 20, side: 'long', margin: 100, lev: 3, price: 100, stop: 98, target: 104, at: T0, ...over })
    return 'problem' in r ? r.problem : null
  }
  assert.match(bad({ stop: 101 })!, /below the entry/)
  assert.match(bad({ side: 'short' })!, /above the entry/)
  assert.match(bad({ target: 99 })!, /above the entry/)
  assert.match(bad({ lev: 5, stop: 80 })!, /liquidation/)
  assert.match(bad({ margin: 0 })!, /more than \$0/)
  assert.equal(order({ lev: 20 }).lev, 5)
  assert.equal(order({ lev: 5, maxLeverage: 3 }).lev, 3)
})

test('a stop and a take profit close it at their price, the moment price gets there', () => {
  const fall = playback(candles([...flat(10), 99.5, 99, 98.5, 97.5, 97, ...flat(20, 104)]), '5m')!
  const t = order()
  // Still running before the fall reaches it, with its worst price kept.
  const mid = runFirst(t, fall, T0, T0 + 11 * M5)
  assert.equal(mid.how, null)
  assert.ok(mid.lo < 100 && mid.lo > 98)
  const done = runFirst(mid, fall, T0 + 11 * M5, T0 + 14 * M5)
  assert.equal(done.how, 'stop')
  assert.equal(done.exit, 98)
  assert.equal(done.pnl, Math.round(gainAt(t, 98) * 100) / 100)
  assert.ok(done.lo >= 98, 'what price did after it closed isn’t part of it')
  // Once closed, it stays closed however long the clock runs.
  assert.deepEqual(runFirst(done, fall, T0 + 14 * M5, fall.to), done)

  const rise = playback(candles([...flat(10), 101, 102, 103, 104.5, 106, ...flat(20, 90)]), '5m')!
  const up = runFirst(t, rise, T0, T0 + 15 * M5)
  assert.equal(up.how, 'target')
  assert.equal(up.exit, 104)
  assert.equal(up.hi, 104)
})

test('when one step touches both, the stop counts first', () => {
  const play = playback(candles([...flat(10), 90, 110, ...flat(20, 110)]), '5m')!
  assert.equal(runFirst(order(), play, T0, play.to).how, 'stop')
  assert.equal(runFirst(order({ side: 'short', stop: 102, target: 96 }), play, T0, play.to).how, 'stop')
})

test('when the day’s prices run out, it closes at the last one', () => {
  const play = playback(candles(flat(40).map((p, i) => p + i * 0.02)), '5m')!
  const t = runFirst(order(), play, T0, play.to)
  assert.equal(t.how, 'now')
  assert.equal(t.closedAt, play.to)
  near(t.exit!, 100.78, 1e-9)
})

test('step by step or all at once, the same trade ends the same way', () => {
  for (let seed = 1; seed <= 60; seed++) {
    let x = seed * 9301
    const rand = () => ((x = (x * 9301 + 49297) % 233280), x / 233280)
    let p = 100
    const play = playback(candles(Array.from({ length: 200 }, () => (p *= 1 + (rand() - 0.5) * 0.012)), M5, 0.15), '5m')!
    const side = seed % 2 ? 'long' : 'short'
    const price = play.priceAt(T0)
    const d = side === 'long' ? 1 : -1
    const t = order({ side, price, stop: price * (1 - d * 0.012), target: price * (1 + d * 0.024) })
    let step: FirstTrade = t
    for (let at = play.from; at < play.to && !step.how; at += 15_000) step = runFirst(step, play, at, at + 15_000)
    // Five minutes at a time, as a slow phone might: the same end, unless one candle held both.
    let slow: FirstTrade = t
    for (let at = play.from; at < play.to && !slow.how; at += M5) slow = runFirst(slow, play, at, at + M5)
    if (slow.how === step.how) assert.equal(slow.exit, step.exit)
    else assert.equal(slow.how, 'stop', 'a big step only ever counts against you')
    assert.ok(step.how && step.pnl != null)
    assert.ok(step.pnl >= -step.margin)
    // Its best and worst hold its entry and its exit.
    assert.ok(step.lo <= Math.min(step.entry, step.exit!) + 1e-9 && step.hi >= Math.max(step.entry, step.exit!) - 1e-9)
  }
})

test('a stop you move keeps to its side of the price, and never goes past the liquidation price', () => {
  const t = order()
  assert.equal(moveFirst(t, 'stop', 99, 100).stop, 99)
  assert.ok(moveFirst(t, 'stop', 103, 100).stop < 100)
  assert.ok(moveFirst(t, 'stop', 10, 100).stop > t.liq)
  assert.ok(moveFirst(t, 'target', 90, 100).target! > 100)
  const s = order({ side: 'short', stop: 102, target: 96 })
  assert.ok(moveFirst(s, 'stop', 90, 100).stop > 100)
  assert.ok(moveFirst(s, 'stop', 500, 100).stop < s.liq)
  // Moving it is something it notices; the stop it opened with stays on record.
  assert.equal(moveFirst(t, 'stop', 97, 100).firstStop, 98)
  assert.equal(widened(moveFirst(t, 'stop', 97, 100)), true)
  assert.equal(widened(moveFirst(t, 'stop', 99, 100)), false)
  assert.equal(keptEven(moveFirst(t, 'stop', 101, 103)), true)
  assert.equal(keptEven(t), false)
})

test('what this browser kept of them is only ever closed trades of ours, the newest of them', () => {
  const t = JSON.parse(JSON.stringify(closeFirst(order(), 'hand', 101, T0 + H1))) as FirstTrade
  assert.deepEqual(cleanTrades([t]), [t])
  for (const x of [null, undefined, 'gone', 7, {}]) assert.deepEqual(cleanTrades(x), [])
  assert.deepEqual(cleanTrades([null, 7, {}, order(), { ...t, side: 'up' }, { ...t, entry: 0 }, { ...t, pnl: null }, { ...t, how: 'sold' }, { ...t, symbol: 3 }]), [], 'one still open, or with something missing, isn’t one')
  const many = cleanTrades(Array.from({ length: FIRST_KEPT + 5 }, (_, i) => ({ ...t, at: t.at + i })))
  assert.deepEqual([many.length, many[0].at], [FIRST_KEPT, t.at + 5])
})

test('one closed trade is enough for a strategy, and it’s yours', () => {
  const play = playback(candles(flat(40).map((p, i) => p + i * 0.2)), '5m')!
  const t = runFirst(order({ level: { price: 98.2, turns: 3 } }), play, T0, play.to)
  assert.deepEqual(answersFrom([order()]), {}, 'nothing from a trade still running')
  const a = answersFrom([t])
  assert.deepEqual(a, { sides: ['long'], lev: 3, stopPct: 0.02, risk: Math.round(riskOf(t) * 10000) / 10000, tool: 'level' })
  assert.equal(hasLessons(a), true)
  const s = lessonsStrategy(a, [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }])
  assert.deepEqual(s.sides, ['long'])
  assert.equal(s.leverage, 3)
  assert.equal(s.stopPct, 0.02)
})

test('more trades move it to the middle of what you do, inside your limits', () => {
  const close = (over: Parameters<typeof order>[0]) => closeFirst(order(over), 'hand', 100.5, T0 + H1)
  const a = answersFrom([close({ stop: 99 }), close({ stop: 98, lev: 5 }), close({ side: 'short', stop: 101.5, target: 97, lev: 2 })])
  assert.deepEqual(a.sides, ['long', 'short'])
  assert.equal(a.lev, 3)
  assert.equal(a.stopPct, 0.015)
  assert.equal(a.tool, undefined)
  // A stop far wider than its limits is taken as far as they go.
  assert.equal(answersFrom([close({ lev: 1, stop: 80, target: 140 })]).stopPct, 0.05)
  near(stopAway(order()), 0.02)
  near(riskOf(order()), (6 + (300 + 294) * TAKER_FEE) / FIRST_ACCOUNT)
})

test('its practice on the rest of the day starts after your trade, and never looks ahead', () => {
  // Five days of a seeded walk that trends and pulls back: 15-minute candles, and the hours they make.
  const M15 = 900_000
  const days = (seed: number) => {
    let x = seed
    const rnd = () => ((x = (x * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648)
    let p = 100
    const m15: Candle[] = Array.from({ length: 480 }, (_, i) => {
      const o = p
      p = o * (1 + Math.sin(i / 24) * 0.003 + (rnd() - 0.5) * 0.008)
      return { ts: T0 + i * M15, o, h: Math.max(o, p) * (1 + rnd() * 0.004), l: Math.min(o, p) * (1 - rnd() * 0.004), c: p, v: 1 }
    })
    const h1: Candle[] = Array.from({ length: 120 }, (_, h) => {
      const part = m15.slice(h * 4, h * 4 + 4)
      return { ts: T0 + h * H1, o: part[0].o, h: Math.max(...part.map(c => c.h)), l: Math.min(...part.map(c => c.l)), c: part[3].c, v: 1 }
    })
    return { m15, h1 }
  }
  const market = { id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }
  const answers = { sides: ['long', 'short'] as ('long' | 'short')[], lev: 3, stopPct: 0.01, risk: 0.005, tool: 'trend' as const }
  const from = T0 + 60 * H1 + 7 * 60_000
  let trades = 0
  for (const seed of [7, 11, 23, 31, 42, 58]) {
    const { m15, h1 } = days(seed)
    const all = practiseAfter({ answers, market, m15, h1, from, to: T0 + 120 * H1 })
    trades += all.length
    assert.ok(all.every(t => t.at * 1000 >= from), 'nothing from before your trade')
    assert.ok(all.every((t, i) => !i || t.at >= all[i - 1].at), 'oldest first')
    for (let h = 64; h <= 120; h += 8) {
      const to = T0 + h * H1
      // As it was at that moment: the candles after it don't exist yet.
      const then = practiseAfter({ answers, market, m15: m15.filter(c => c.ts < to), h1: h1.filter(c => c.ts < to), from, to })
      assert.deepEqual(then.map(t => [t.at, t.side, t.entry, t.stop, t.target]), all.filter(t => t.at * 1000 < to).map(t => [t.at, t.side, t.entry, t.stop, t.target]))
      // One that had closed by then closed the same way.
      for (const t of then.filter(x => x.how)) assert.deepEqual(t, all.find(x => x.at === t.at))
    }
    assert.deepEqual(practiseAfter({ answers: { lev: 3 }, market, m15, h1, from, to: T0 + 120 * H1 }), [], 'no strategy yet, no practice')
  }
  assert.ok(trades >= 6, `it should trade on days like these: ${trades}`)
})

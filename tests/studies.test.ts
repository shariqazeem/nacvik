import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ABOUT, aboutStudy, atFactor, atLength, fits, GROUPS, offered, put, read, setupFrom, several, usualOf, without } from '../components/screens/trade/studies'
import { View } from '../components/stage/chart/camera'
import { lengthsOf, STUDIES, studyName, type Study, type StudyKind } from '../components/stage/chart/kinds'
import { Studies, valueWords } from '../components/stage/chart/studies'
import { CHART_KINDS, chartBy } from '../lib/agent/chartsetup'
import type { OwnOf } from '../lib/agent/own'
import { OwnLine } from '../lib/agent/ownline'
import { ownFrames, ownReader } from '../lib/agent/ownread'
import type { Candle } from '../lib/markets/types'

/** What you put on the chart: the same sums your agent trades by, the room it takes, and the list you keep. */

const QUARTER = 900_000
const HOUR = 4 * QUARTER
const DAY = 24 * HOUR
const KINDS = Object.keys(STUDIES) as StudyKind[]

/** Quarters of an hour that wander about, the same ones every time. */
function quarters(days: number, from = Date.UTC(2026, 10, 2)): Candle[] {
  let s = 7
  const some = () => (s = (s * 16807) % 2147483647) / 2147483647
  let p = 60
  return Array.from({ length: days * 96 }, (_, i) => {
    const o = p
    p = Math.max(20, p * (1 + (some() - 0.5) * 0.012))
    return { ts: from + i * QUARTER, o, c: p, h: Math.max(o, p) * (1 + some() * 0.003), l: Math.min(o, p) * (1 - some() * 0.003), v: 100 + some() * 900 }
  })
}
const FRAMES = ownFrames(quarters(45))
const SIZES = [['15m', QUARTER], ['1h', HOUR], ['4h', 4 * HOUR], ['1d', DAY]] as const
const of = (...kinds: StudyKind[]): Study[] => kinds.map((kind, i) => ({ id: `s${i}`, kind }))
const on = (list: Study[], cs: Candle[], ms: number, m15: Candle[] | null = FRAMES['15m']) => {
  const st = new Studies()
  st.take(list, true)
  st.feed(cs, ms, m15)
  return st
}

test('every line on the chart is what your agent reads at that candle', () => {
  const reads = ownReader(FRAMES)
  let compared = 0
  for (const [tf, ms] of SIZES) {
    const cs = FRAMES[tf]
    const st = on([...of(...KINDS), { id: 'fast', kind: 'ema', n: 9 }, { id: 'wide', kind: 'bollinger', n: 10, k: 2.5 }, { id: 'near', kind: 'supertrend', n: 7, k: 2 }], cs, ms)
    for (const { s, pieces } of st.on.values()) {
      const { n, k } = lengthsOf(s)
      for (const d of pieces) {
        // VWAP begins again with every day: on a day's own candles there's no line.
        if (tf === '1d' && d.of === 'vwap') {
          assert.equal(d.at(cs.length - 1), null)
          continue
        }
        for (let i = cs.length - 1; i >= 0; i -= i > cs.length - 30 ? 1 : 11) {
          const value = reads.value({ of: d.of, tf, n: d.n ?? n, k }, cs[i].ts + ms)
          assert.equal(d.at(i), value, `${studyName(s)}, its ${d.of}, on ${tf} at ${new Date(cs[i].ts).toISOString()}`)
          if (value != null) compared++
        }
      }
    }
    // The cloud: its upper and its lower edge.
    for (let i = cs.length - 1; i > cs.length - 40; i -= 3) {
      const c = st.cloud(i)
      for (const [edge, x] of [['cloud-top', c && Math.max(c.fast, c.slow)], ['cloud-bottom', c && Math.min(c.fast, c.slow)]] as [OwnOf, number | null][]) assert.equal(x, reads.value({ of: edge, tf }, cs[i].ts + ms), `${edge} on ${tf}`)
    }
  }
  assert.ok(compared > 5000, `${compared}`)
})

test('without the day’s quarters, what belongs to a day comes from the candles there are', () => {
  const cs = FRAMES['1h']
  const st = on(of('vwap', 'yesterday'), cs, HOUR, null)
  const i = cs.length - 3
  const day = cs.filter(c => Math.floor(c.ts / DAY) === Math.floor(cs[i].ts / DAY) && c.ts <= cs[i].ts)
  const before = cs.filter(c => Math.floor(c.ts / DAY) === Math.floor(cs[i].ts / DAY) - 1)
  const [vwap, low, high] = [...st.on.values()].flatMap(q => q.pieces)
  const [sum, all] = day.reduce(([a, b], c) => [a + ((c.h + c.l + c.c) / 3) * c.v, b + c.v], [0, 0])
  assert.ok(Math.abs(vwap.at(i)! - sum / all) < 1e-9)
  assert.equal(low.at(i), Math.min(...before.map(c => c.l)))
  assert.equal(high.at(i), Math.max(...before.map(c => c.h)))
})

test('the values it has kept follow the candles: a new price, a new candle, older ones, and one that’s put right', () => {
  const all = FRAMES['1h']
  const line = new OwnLine()
  const some: [OwnOf, number, number][] = [['ema', 21, 0], ['sma', 20, 0], ['rsi', 14, 0], ['stoch-rsi-signal', 14, 0], ['macd-signal', 0, 0], ['supertrend', 10, 3], ['adx', 14, 0], ['bollinger-lower', 20, 2], ['vwap', 0, 0], ['highest', 20, 0], ['atr', 14, 0], ['volume-average', 20, 0]]
  const holds = (cs: Candle[], what: string) => {
    line.take(cs)
    const fresh = new OwnLine()
    fresh.take(cs)
    for (const [o, n, k] of some) for (let i = 0; i < cs.length; i++) assert.equal(line.row(o, n, k)(i), fresh.row(o, n, k)(i), `${o} at ${i}, ${what}`)
    for (const [o, n, k] of some) assert.equal(line.row(o, n, k)(cs.length), null)
  }
  let cs = all.slice(200, 600)
  holds(cs, 'as they came')
  cs = [...cs.slice(0, -1), { ...cs[399], c: cs[399].c * 1.01, h: cs[399].h * 1.01 }]
  holds(cs, 'the price moved')
  cs = [...cs, all[600]]
  holds(cs, 'the next candle')
  cs = [...all.slice(0, 200), ...cs]
  holds(cs, 'older ones')
  cs = cs.map((c, i) => (i === 420 ? { ...c, v: c.v * 3 } : c))
  holds(cs, 'one of them put right')
  holds(all.slice(100, 300), 'fewer of them')
  holds([], 'none')
})

test('strips under the candles: they add up, the candles keep the larger part, and the last ones wait', () => {
  const list = of('volume', 'rsi', 'macd', 'adx', 'atr')
  for (const phone of [false, true])
    for (const high of [760, 560, 430, 330, 240, 150]) {
      const st = on(list, FRAMES['1h'], HOUR)
      const takes = st.settle(high, phone)
      const least = Math.max(phone ? 116 : 172, high * 0.46)
      if (takes) assert.ok(high - takes >= least - 1e-6, `${high} leaves ${high - takes}`)
      st.tick(0.016, new View({ x: 0, y: 0, w: 800, h: high - takes }, 700, FRAMES['1h'].length, 8, 50, 70, FRAMES['1h'], HOUR))
      const lies = st.lie(high)
      assert.deepEqual(lies.map(l => l.strip.kind), list.slice(0, lies.length).map(s => s.kind), 'the first ones, in the order of the list')
      const gap = phone ? 13 : 20
      assert.ok(Math.abs(lies.reduce((sum, l) => sum + l.h + gap, 0) - takes) < 1e-6)
      lies.forEach((l, i) => {
        assert.ok(l.top >= high - takes + gap - 1e-6 && l.top + l.h <= high + 1e-6)
        if (i) assert.ok(Math.abs(l.top - (lies[i - 1].top + lies[i - 1].h) - gap) < 1e-6)
        assert.ok(l.h >= 26 * 0.7 - 1e-6)
        // What it shows and what's read off it are the same.
        assert.ok(Math.abs(l.value(l.y(40)) - 40) < 1e-9)
      })
    }
  const all = on(list, FRAMES['1h'], HOUR)
  all.settle(760, false)
  assert.equal([...all['strips' as never] as unknown as Map<StudyKind, { h: { to: number } }>].filter(([, q]) => q.h.to > 0).length, 5)
})

test('one that goes makes room again, and its strip is gone once it has faded', () => {
  const cs = FRAMES['1h']
  const st = on(of('rsi', 'macd'), cs, HOUR)
  const v = new View({ x: 0, y: 0, w: 800, h: 400 }, 700, cs.length, 8, 50, 70, cs, HOUR)
  const both = st.settle(600, false)
  st.take(of('rsi'), false)
  assert.ok(st.settle(600, false) < both)
  assert.equal(st.on.size, 2, 'still fading')
  let busy = true
  for (let i = 0; i < 400 && busy; i++) busy = st.tick(1 / 60, v)
  assert.equal(busy, false)
  assert.deepEqual([...st.on.keys()], ['s0'])
  assert.deepEqual(st.lie(600).map(l => l.strip.kind), ['rsi'])
  st.take([], false)
  for (let i = 0; i < 400; i++) st.tick(1 / 60, v)
  assert.equal(st.on.size, 0)
  assert.equal(st.settle(600, false), 0)
})

test('how it’s called, and how its value is written', () => {
  assert.deepEqual(of('ema', 'vwap', 'bollinger', 'supertrend', 'rsi', 'macd').map(studyName), ['EMA 20', 'VWAP', 'Bollinger 20, 2', 'Supertrend 10, 3', 'RSI 14', 'MACD'])
  assert.equal(studyName({ kind: 'ema', n: 200 }), 'EMA 200')
  assert.equal(valueWords('volume', 1_240_000, 60), '1.24M')
  assert.equal(valueWords('volume', 15_120, 60), '15.1K')
  assert.equal(valueWords('volume', 5174.2, 60), '5174')
  assert.equal(valueWords('rsi', 49.66, 60), '49.7')
  assert.equal(valueWords('macd', -0.0412, 60), '−0.041')
  assert.equal(valueWords('atr', 0.724, 60), '0.72%')
  assert.equal(valueWords('ema', 61.234, 60), '61.23')
})

test('how many older candles it needs, and never more than there’s a use for', () => {
  assert.equal(on([], [], HOUR).reach, 0)
  assert.equal(on([{ id: 'a', kind: 'sma', n: 50 }], [], HOUR).reach, 50)
  assert.equal(on([{ id: 'a', kind: 'ema', n: 200 }], [], HOUR).reach, 600)
  assert.equal(on([{ id: 'a', kind: 'ema', n: 500 }, ...of('rsi')], [], HOUR).reach, 600)
})

// ================================================================ the list

test('every indicator can be chosen once, says what it is in two lines, and its usual lengths can all be drawn', () => {
  assert.deepEqual([...GROUPS.flatMap(g => g.kinds)].sort(), [...KINDS].sort())
  for (const g of GROUPS) for (const k of g.kinds) assert.equal(Boolean(STUDIES[k].strip), g.name === 'Under it', k)
  for (const k of KINDS) {
    const words = ABOUT[k](200)
    assert.ok(words.length <= 86, `${k}: ${words.length}`)
    for (const n of usualOf(k).n ?? []) assert.ok(fits(k, n), `${k} ${n}`)
    assert.equal(usualOf(k).n != null, lengthsOf({ kind: k }).n != null, k)
    assert.equal(usualOf(k).k != null, lengthsOf({ kind: k }).k != null, k)
  }
})

test('putting one on, changing its length, and taking it off', () => {
  let list = put([], 'ema')
  assert.deepEqual(list.map(studyName), ['EMA 21'])
  assert.equal(put(list, 'ema'), list, 'the same one twice is one')
  list = atLength(list, 'ema', 200)
  list = atLength(list, 'ema', 9)
  assert.deepEqual(list.map(studyName), ['EMA 21', 'EMA 200', 'EMA 9'])
  assert.equal(new Set(list.map(s => s.id)).size, 3)
  list = atLength(list, 'ema', 21)
  assert.deepEqual(list.map(studyName), ['EMA 200', 'EMA 9'])
  // Of the others there's one, and it changes.
  list = atFactor(atLength(put(list, 'bollinger'), 'bollinger', 50), 'bollinger', 2.5)
  assert.equal(studyName(list[2]), 'Bollinger 50, 2.5')
  assert.equal(several('bollinger'), false)
  assert.equal(atLength(list, 'ema', 1), list)
  assert.equal(atLength(list, 'ema', 9.5), list)
  assert.deepEqual(without(list, 'ema').map(studyName), ['Bollinger 50, 2.5'])
  assert.deepEqual(without(list, 'ema', 9).map(studyName), ['EMA 200', 'Bollinger 50, 2.5'])
  assert.equal(aboutStudy(list, 'bollinger').title, 'Bollinger')
  assert.equal(aboutStudy(list, 'rsi').title, 'Indicators')
  assert.equal(aboutStudy([], null).why, 'Tap one to put it on the chart')
})

test('one you’re at is a setup your agent can trade, at the lengths and on the chart you see it', () => {
  const at = (list: Study[], kind: StudyKind, tf: Parameters<typeof setupFrom>[2] = '1h', on = 'SOL') => setupFrom(list, kind, tf, on)
  // Every one with a direction, at its usual length; how much or how far says nothing about up or down.
  const usual = GROUPS.flatMap(g => g.kinds).map(kind => [kind, at(put([], kind), kind)] as const)
  assert.deepEqual(usual.filter(([, key]) => !key).map(([kind]) => kind).sort(), ['adx', 'atr', 'volume'])
  assert.deepEqual(usual.filter(([, key]) => key).map(([kind]) => kind).sort(), [...CHART_KINDS].sort())
  assert.deepEqual(Object.fromEntries(usual.filter(([, key]) => key)), {
    ema: 'ema21-1h-SOL', sma: 'sma50-1h-SOL', vwap: 'vwap-1h-SOL', bollinger: 'bollinger20x2-1h-SOL', supertrend: 'supertrend10x3-1h-SOL', ichimoku: 'ichimoku-1h-SOL', range: 'range20-1h-SOL',
    yesterday: 'yesterday-1h-SOL', rsi: 'rsi14-1h-SOL', macd: 'macd-1h-SOL', stochastic: 'stochastic14-1h-SOL', 'stoch-rsi': 'stoch-rsi14-1h-SOL', mfi: 'mfi14-1h-SOL',
  })
  // Several averages: the two fastest cross, on the side of the slowest, whatever order you put them on in.
  const emas = (...n: number[]): Study[] => n.map(n => ({ id: `e${n}`, kind: 'ema', n }))
  assert.deepEqual([[21, 9], [200, 9, 21], [50, 200, 100, 9, 21], [21, 21]].map(n => at(emas(...n), 'ema')), ['ema9x21-1h-SOL', 'ema9x21x200-1h-SOL', 'ema9x21x200-1h-SOL', 'ema21-1h-SOL'])
  // Another average beside them is another kind, and has to agree; what isn’t on the chart is none.
  const both: Study[] = [...emas(9), { id: 's', kind: 'sma', n: 50 }]
  assert.deepEqual([at(both, 'ema'), at(both, 'sma'), at(both, 'rsi'), at([], 'ema'), setupFrom(both, null, '1h', 'SOL')], ['ema9~sma50-1h-SOL', 'sma50~ema9-1h-SOL', null, null, null])
  assert.deepEqual((['ema', 'sma'] as const).map(kind => setupFrom(both, kind, '1h', 'SOL', true)), ['ema9-1h-SOL', 'sma50-1h-SOL'])
  // Your lengths and factors, on your chart; the shortest ones count as 15 minutes, and VWAP means nothing on daily candles.
  assert.equal(at([{ id: 'b', kind: 'bollinger', n: 50, k: 2.5 }], 'bollinger', '4h', 'BTC'), 'bollinger50x2.5-4h-BTC')
  assert.deepEqual((['1m', '5m', '15m', '4h', '1d'] as const).map(tf => at(emas(9, 21), 'ema', tf)), ['ema9x21-15m-SOL', 'ema9x21-15m-SOL', 'ema9x21-15m-SOL', 'ema9x21-4h-SOL', 'ema9x21-1d-SOL'])
  assert.deepEqual([at(put([], 'vwap'), 'vwap', '1d'), at(put([], 'vwap'), 'vwap', '1m')], [null, 'vwap-15m-SOL'])
})

test('the others on the chart have to agree: all that say something about it, in one order, whatever order you put them on in', () => {
  const on = (list: Study[], kind: StudyKind, tf: Parameters<typeof setupFrom>[2] = '1h') => setupFrom(list, kind, tf, 'SOL')
  const emas = (...n: number[]): Study[] => n.map(n => ({ id: `e${n}`, kind: 'ema', n }))
  // The chart somebody came with: two averages, then RSI. Tapped at either, it’s the whole chart.
  const chart = put(emas(21, 50), 'rsi')
  assert.deepEqual([on(chart, 'rsi'), on(chart, 'ema'), on([...chart].reverse(), 'rsi')], ['rsi14~ema21x50-1h-SOL', 'ema21x50~rsi14-1h-SOL', 'rsi14~ema21x50-1h-SOL'])
  // How wide a band is says nothing beside another; how far a market moves and its last high and low aren’t for or against.
  const rest = (['bollinger', 'atr', 'range', 'yesterday', 'adx', 'volume'] as const).reduce<Study[]>((l, kind) => put(l, kind), chart)
  assert.equal(on(rest, 'rsi'), 'rsi14~ema21x50~bollinger20~adx14~volume-1h-SOL')
  assert.equal(on(rest, 'range'), 'range20~ema21x50~rsi14~bollinger20~adx14~volume-1h-SOL')
  // One that can’t be read at that length, or on those candles, isn’t in the way of the rest, and neither is one too many.
  assert.equal(on([...emas(2_000), ...put(put([], 'vwap'), 'macd')], 'macd', '1d'), 'macd-1d-SOL')
  // At none of them, the one you put on last says when. One without a direction never does.
  assert.deepEqual([[], emas(21, 50), put(emas(21, 50), 'rsi'), put(put(emas(21, 50), 'rsi'), 'volume'), put([], 'volume')].map(l => offered(l, '1h', 'SOL')), [null, 'ema21x50-1h-SOL', 'rsi14~ema21x50-1h-SOL', 'rsi14~ema21x50~volume-1h-SOL', null])
  // In a dip the fastest of three averages is on the wrong side of the others: only the two slower ones say where the trend goes.
  assert.deepEqual([on(put(emas(9, 21, 200), 'rsi'), 'rsi'), on(put(emas(9, 21, 200), 'macd'), 'macd')], ['rsi14~ema21x200-1h-SOL', 'macd~ema9x21x200-1h-SOL'])
  const many = GROUPS.flatMap(g => g.kinds).reduce<Study[]>((l, kind) => put(l, kind), emas(9, 21, 200))
  for (const kind of CHART_KINDS) assert.ok(chartBy(on(many, kind)), `${kind}: ${on(many, kind)}`)
})

test('what was kept comes back, and whatever else is in there doesn’t', () => {
  const list = atLength(atLength(put(put(put([], 'vwap'), 'ema'), 'rsi'), 'rsi', 7), 'ema', 9)
  assert.deepEqual(read(JSON.stringify(list)).map(studyName), list.map(studyName))
  for (const bad of [null, '', '{', '7', '{"a":1}', '[null,3,"ema"]', '[{"kind":"__proto__"},{"kind":"toString"},{"kind":7}]']) assert.deepEqual(read(bad), [], String(bad))
  assert.deepEqual(read('[{"kind":"ema","n":9},{"kind":"ema","n":9},{"kind":"rsi","n":9999},{"kind":"rsi","n":7},{"kind":"bollinger","n":20,"k":99},{"kind":"vwap","n":5}]').map(studyName), ['EMA 9', 'RSI 14', 'Bollinger 20, 2', 'VWAP'])
  const many = JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ kind: 'sma', n: i + 2 })))
  assert.equal(read(many).length, 40)
  assert.equal(new Set(read(many).map(s => s.id)).size, 40)
})

test('VWAP on one-minute candles that don’t go back to midnight: the day’s quarters, then its own minutes', () => {
  const M = 60_000
  const day = Date.UTC(2026, 11, 20)
  const minutes: Candle[] = Array.from({ length: 1_440 + 400 }, (_, i) => {
    const p = 60 + 3 * Math.sin(i / 70) + Math.sin(i / 7)
    return { ts: day + i * M, o: p, h: p + 0.1, l: p - 0.1, c: p + 0.05, v: 10 + (i % 17) }
  })
  // The same day in quarters, whose own typical price and volume come from these minutes.
  const quarters: Candle[] = []
  for (let i = 0; i + 15 <= minutes.length; i += 15) {
    const q = minutes.slice(i, i + 15)
    quarters.push({ ts: q[0].ts, o: q[0].o, c: q[14].c, h: Math.max(...q.map(c => c.h)), l: Math.min(...q.map(c => c.l)), v: q.reduce((s, c) => s + c.v, 0) })
  }
  const shown = minutes.slice(-300)
  const st = on(of('vwap'), shown, M, quarters)
  const vwap = [...st.on.values()][0].pieces[0].at
  const typ = (c: Candle) => (c.h + c.l + c.c) / 3
  for (const i of [299, 298, 285, 284, 270, 120, 15]) {
    const T = shown[i].ts
    const from = Math.floor(T / QUARTER) * QUARTER
    const parts = [...quarters.filter(q => q.ts >= Math.floor(T / DAY) * DAY && q.ts < from), ...shown.filter(c => c.ts >= from && c.ts <= T)]
    const want = parts.reduce((s, c) => s + typ(c) * c.v, 0) / parts.reduce((s, c) => s + c.v, 0)
    assert.ok(Math.abs(vwap(i)! - want) < 1e-9, `${i}`)
  }
  // The first minutes shown begin inside a quarter: the rest of it isn't here, so nothing is said there.
  assert.equal(on(of('vwap'), minutes.slice(-297), M, quarters).on.get('s0')!.pieces[0].at(1), null)
  // Without the quarters nobody knows what the day was.
  assert.equal(on(of('vwap'), shown, M, null).on.get('s0')!.pieces[0].at(299), null)
})

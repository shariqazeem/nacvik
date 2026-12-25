import assert from 'node:assert/strict'
import { test } from 'node:test'
import { broughtAt } from '../components/screens/trade/brought'
import { doesOf } from '../components/screens/trade/gate'
import { atStop } from '../components/screens/trade/open'
import { amountSteps, away, cameDown, DAY, fitted, keeps, onTick, orderOf, specOf, START, startAmount, type Draft, type Purse } from '../components/screens/trade/order'
import { aimAt, caught, past, PLAIN, reach, shortOf, startAt, targetFor } from '../components/screens/trade/start'
import { closeFirst, openFirst } from '../lib/course/first'
import { buildOrder, myCap, MY_DEFAULTS, type MarketSpec } from '../lib/live/limits'
import { liquidationPrice, TAKER_FEE } from '../lib/practice/math'

/** The order screen's own arithmetic, held to the server's (lib/live/limits.ts, buildOrder). */

const SOL: MarketSpec = { symbol: 'SOL', maxLeverage: 50, minOrder: 10, tick: 0.01, lot: 0.01 }
const BTC: MarketSpec = { symbol: 'BTC', maxLeverage: 50, minOrder: 10, tick: 1, lot: 0.00001 }
const PUMP: MarketSpec = { symbol: 'PUMP', maxLeverage: 10, minOrder: 10, tick: 0.000001, lot: 1 }
const XAG: MarketSpec = { symbol: 'XAG', maxLeverage: 20, minOrder: 10, tick: 0.01, lot: 0.1 }
const MARKETS: [MarketSpec, number][] = [
  [SOL, 57.66],
  [BTC, 86_412],
  [PUMP, 0.002731],
  [XAG, 61.3],
]
const purse = (equity: number, o: Partial<Purse> = {}): Purse => ({ equity, free: equity, fee: 0.0007, mine: MY_DEFAULTS, ...o })
const PRACTICE: Purse = { equity: 1_000, free: 1_000, fee: TAKER_FEE, mine: null, exact: true }
const draft = (o: Partial<Draft> = {}): Draft => ({ side: 'long', amount: 20, lev: 3, stop: 56.5, target: null, ...o })

/** The same numbers every run. */
function dice(seed: number) {
  let x = seed
  return () => {
    x = (x * 1_103_515_245 + 12_345) % 2_147_483_648
    return x / 2_147_483_648
  }
}

/** What the server does with this order: builds it, then looks at what's free (lib/live/real.ts). */
function server(d: Draft, price: number, m: MarketSpec, p: Purse) {
  const b = buildOrder(m, price, { side: d.side, marginUsd: d.amount, leverage: d.lev, stopPrice: d.stop, targetPrice: d.target }, p.fee, myCap(p.equity, p.mine!))
  if (p.free < b.notional / b.leverage + b.notional * p.fee) throw new Error('Not enough free')
  return b
}

test('a button that can be pressed is an order that can go: 6,000 random orders against the server’s rules', () => {
  const next = dice(7)
  let went = 0
  for (let i = 0; i < 6_000; i++) {
    const [m, price] = MARKETS[Math.floor(next() * MARKETS.length)]
    const side = next() < 0.5 ? 'long' : 'short'
    const d = side === 'long' ? 1 : -1
    const equity = [10, 12, 25, 60, 300, 4_000][Math.floor(next() * 6)]
    const lev = 1 + Math.floor(next() * 5)
    const stop = price * (1 - d * (next() < 0.1 ? next() * 0.4 : 0.001 + next() * 0.05))
    const target = next() < 0.4 ? null : price * (1 + d * (next() < 0.1 ? -next() * 0.01 : next() * 0.08))
    const amount = Math.round(equity * next() ** 2 * 1.2 * 100) / 100
    const p = purse(equity, { free: equity * (0.5 + next() * 0.5) })
    const order = draft({ side, lev, stop, target, amount })
    const mine = orderOf(order, price, m, p)
    let theirs: ReturnType<typeof server> | null = null
    let why = ''
    try {
      theirs = server(order, price, m, p)
    } catch (e) {
      why = (e as Error).message
    }
    const note = JSON.stringify({ m: m.symbol, order, equity, free: p.free, why, mine: mine.problem?.words })
    if (!mine.problem) {
      assert.ok(theirs, `it would be refused: ${note}`)
      went++
      assert.equal(mine.stop, Number(theirs!.stop), note)
      assert.equal(mine.target, theirs!.target == null ? null : Number(theirs!.target), note)
      assert.ok(Math.abs(mine.size - theirs!.notional) < 1e-6, note)
      assert.ok(Math.abs(mine.liq - theirs!.liquidation) < 1e-9, note)
      assert.ok(Math.abs(mine.loses - Math.min(amount, theirs!.worstUsd)) < 1e-9, note)
      continue
    }
    // Where the server would have let it go: you typed more than is free (it only counts what the lot leaves of it), or the
    // smallest order, which this screen counts with a little to spare, is a hair too much.
    if (theirs) assert.ok(/ free/.test(mine.problem.words) ? amount + mine.size * p.fee > p.free - 0.01 || mine.least > mine.room : theirs.notional <= mine.least * lev * 1.001, note)
  }
  assert.ok(went > 1_000, `only ${went} went through`)
})

test('what puts an order right does: every fix leads to an order that can go, in a few presses', () => {
  const next = dice(11)
  let fixed = 0
  for (let i = 0; i < 4_000; i++) {
    const [m, price] = MARKETS[Math.floor(next() * MARKETS.length)]
    const side = next() < 0.5 ? 'long' : 'short'
    const d = side === 'long' ? 1 : -1
    const equity = [10, 12, 25, 60, 300][Math.floor(next() * 5)]
    const p = purse(equity, { mine: { ...MY_DEFAULTS, maxLeverage: 10 } })
    let order = draft({ side, lev: 1 + Math.floor(next() * 10), stop: price * (1 - d * (next() * 0.2 - 0.004)), target: next() < 0.5 ? null : price * (1 + d * (next() * 0.05 - 0.004)), amount: Math.round(next() * equity * 150) / 100 })
    const again = startAt(side, price, [])
    for (let n = 0; n < 6; n++) {
      const o = orderOf(order, price, m, p, again)
      if (!o.problem) {
        if (n) fixed++
        assert.doesNotThrow(() => server(order, price, m, p), JSON.stringify({ order, equity, m: m.symbol }))
        break
      }
      if (!o.problem.fix) {
        assert.ok(o.problem.add || o.problem.at === 'lev', JSON.stringify({ order, p: o.problem }))
        break
      }
      assert.ok(n < 5, `it never ends: ${JSON.stringify({ order, p: o.problem })}`)
      order = { ...order, ...o.problem.fix.to }
    }
  }
  assert.ok(fixed > 1_500, `only ${fixed} were put right`)
})

test('the sentences name the amount, and how to put it right', () => {
  const price = 57.66
  const over = orderOf(draft({ amount: 20, stop: 55 }), price, SOL, purse(60))
  assert.equal(over.problem?.at, 'amount')
  assert.match(over.problem!.words, /^This could lose \$3\.\d\d at its stop\. Your limit is \$1\.20 a trade\.$/)
  // What fits is said to the cent while cents matter, and in whole dollars from ten.
  assert.match(over.problem!.fix!.words, /^Make it \$\d\.\d\d$/)
  assert.match(orderOf(draft({ amount: 120, stop: 55 }), price, SOL, purse(600)).problem!.fix!.words, /^Make it \$\d\d$/)
  // $25 with a stop 4.6% away: even the smallest order loses more than fifty cents, so a closer stop is offered.
  const tight = orderOf(draft({ amount: 4, stop: 55 }), price, SOL, purse(25))
  assert.match(tight.problem!.words, /^At this stop even the smallest order could lose \$0\.\d\d\. Your limit is \$0\.50 a trade\.$/)
  assert.equal(tight.problem!.fix!.words, 'Use a 3% stop')
  assert.equal(orderOf({ ...draft({ amount: 4, stop: 55 }), ...tight.problem!.fix!.to }, price, SOL, purse(25)).problem, null)
  const small = orderOf(draft({ amount: 2, stop: 57 }), price, SOL, purse(300))
  assert.match(small.problem!.words, /^The smallest order here is \$10 of SOL\. At 3× that’s \$3\.\d\d of yours\.$/)
  assert.match(small.problem!.fix!.words, /^Make it \$3\.\d\d$/)
  const none = orderOf(draft({ amount: 20 }), price, SOL, purse(300, { free: 2.1 }))
  assert.match(none.problem!.words, /^The smallest order here takes \$3\.\d\d\. You have \$2\.10 free\.$/)
  assert.equal(none.problem!.add, true)
  const lev = orderOf(draft({ lev: 10, stop: 50 }), price, SOL, purse(3_000))
  assert.match(lev.problem!.words, /^At 10× you’d be closed out before your stop\.$/)
  assert.equal(lev.problem!.fix!.words, 'Make it 6×')
  const past = orderOf(draft({ stop: 57.7 }), price, SOL, purse(300), { stop: 56.4, target: null })
  assert.deepEqual([past.problem!.words, past.problem!.fix], ['The price has gone past your stop.', { words: 'Set it again', to: { stop: 56.4 } }])
  const reached = orderOf(draft({ target: 57 }), price, SOL, purse(300), { stop: 56.4, target: null })
  assert.deepEqual(reached.problem!.fix, { words: 'Leave it out', to: { target: null } })
  // Nothing a higher limit could still do is offered once yours is at its highest.
  assert.ok(over.problem!.raise)
  assert.ok(!orderOf(draft({ amount: 60, stop: 55 }), price, SOL, purse(80, { mine: { ...MY_DEFAULTS, riskPct: 0.05 } })).problem!.raise)
})

test('practice money has no limit a trade, and says what it loses all the same', () => {
  const o = orderOf(draft({ amount: 100, stop: 56.5 }), 57.66, SOL, PRACTICE)
  assert.equal(o.problem, null)
  assert.equal(o.cap, null)
  assert.ok(o.loses > 6 && o.loses < 7)
  assert.equal(o.fit, o.room)
})

test('practice money loses at its stop what the button said, to the cent, and makes what the target said', () => {
  const next = dice(31)
  let went = 0
  for (let i = 0; i < 4_000; i++) {
    const [m, price] = MARKETS[Math.floor(next() * MARKETS.length)]
    const side = next() < 0.5 ? 'long' : 'short'
    const d = side === 'long' ? 1 : -1
    const lev = 1 + Math.floor(next() * 5)
    const amount = Math.round((10 + next() * 900) * 100) / 100
    const o = orderOf(draft({ side, lev, amount, stop: price * (1 - d * (0.002 + next() * 0.06)), target: price * (1 + d * (0.002 + next() * 0.08)) }), price, m, PRACTICE)
    const r = openFirst({ symbol: m.symbol, maxLeverage: m.maxLeverage, side, margin: amount, lev, price, stop: o.stop, target: o.target, at: 0 })
    if (o.problem || 'problem' in r) continue
    went++
    const note = `${m.symbol} ${side} $${amount} at ${lev}x, stop ${o.stop}, target ${o.target}`
    assert.equal(closeFirst(r.trade, 'stop', o.stop, 1).pnl, -o.loses, note)
    assert.ok(Math.abs(closeFirst(r.trade, 'target', o.target!, 1).pnl! - o.makes!) < 0.00501, note)
    // Once it's open its stop still says the same.
    const s = atStop({ side, entry: price, amount: (amount * lev) / price }, o.stop, TAKER_FEE, true)
    assert.ok('loses' in s && Math.abs(s.loses - o.loses) < 0.00501, note)
  }
  assert.ok(went > 3_000, `${went}`)
  // A drop of 2.4% on $300, and both fees. Real money counts on a worse fill besides.
  const at = draft({ amount: 100, stop: 97.6 })
  assert.equal(orderOf(at, 100, SOL, PRACTICE).loses, 7.44)
  assert.equal(orderOf(at, 100, SOL, { ...PRACTICE, exact: false }).loses, 8.94)
})

test('an order stays only while the money is the same', () => {
  assert.equal(keeps('W1', 'W1'), true)
  assert.equal(keeps('', 'W1'), true, 'set up before you connected: it’s yours')
  assert.equal(keeps(DAY, 'W1'), false, 'your deposit lands: practice money never turns into it')
  assert.equal(keeps(DAY, ''), false)
  assert.equal(keeps('', DAY), false)
  assert.equal(keeps('W1', DAY), false)
  assert.equal(keeps('W1', 'W2'), false, 'nobody gets an order from someone else')
  assert.equal(keeps('W1', ''), false, 'and none stays behind when you sign out')
})

test('where a trade starts: the stop past the level behind, the target at one worth the risk, or none', () => {
  const at = startAt('long', 57.66, [57.1, 55, 58.9, 60.2])
  assert.ok(Math.abs(at.stop - 57.1 * 0.997) < 1e-9)
  assert.equal(at.target, 60.2 >= 57.66 * (1 + away(57.66, at.stop) * 1.2) ? 58.9 : null)
  const none = startAt('long', 57.66, [])
  assert.ok(Math.abs(away(57.66, none.stop) - PLAIN) < 1e-9)
  assert.equal(none.target, null)
  const short = startAt('short', 57.66, [58.2, 55.6])
  assert.ok(Math.abs(short.stop - 58.2 * 1.003) < 1e-9)
  assert.equal(short.target, 55.6)
  // A level right beside the price, or far behind it, doesn't hold a stop.
  assert.ok(Math.abs(away(57.66, startAt('long', 57.66, [57.64, 54]).stop) - PLAIN) < 1e-9)
  // The nearest level ahead isn't worth it: the next one is taken.
  assert.equal(targetFor('long', 57.66, 57.1, [57.9, 58.5, 60]), 58.5)
  // When even the smallest order can't carry a stop that far, it starts closer.
  assert.ok(Math.abs(away(57.66, startAt('long', 57.66, [56.2], d => d < 0.015).stop) - PLAIN / 2) < 1e-9)
  // And when none does, it stays at the level: the order says why it can't go.
  assert.ok(Math.abs(startAt('long', 57.66, [56.2], () => false).stop - past('long', 56.2)) < 1e-9)
})

test('a pulled stop stays between the price and where leverage would close it out, and sticks just past a level', () => {
  const price = 57.66
  for (const side of ['long', 'short'] as const) {
    const liq = liquidationPrice(price, side, 5, 50)
    const d = side === 'long' ? 1 : -1
    for (const to of [price * 1.5, price, price * 0.5, price * 0.99, price * 1.01]) {
      const { stop } = aimAt(side, to, price, liq, [])
      assert.ok(d * (price - stop) > 0, `${side} ${to}: on its own side`)
      const o = orderOf(draft({ side, lev: 5, stop, amount: 100 }), price, SOL, purse(100_000))
      assert.equal(o.problem, null, `${side} ${to}: ${o.problem?.words}`)
    }
    const r = reach(side, price, liq)
    assert.ok(r.stop[0] < r.stop[1] && r.target[0] < r.target[1])
  }
  const px = (a: number, b: number) => Math.abs(a - b) * 40
  assert.ok(Math.abs(caught('stop', 'long', 56.95, [57.1], px) - past('long', 57.1)) < 1e-9)
  assert.equal(caught('target', 'long', 58.42, [58.5], px), 58.5)
  assert.equal(caught('target', 'long', 58.1, [58.5], px), 58.1)
  // Two levels 18 px apart, as on a low chart: each holds a line that's close, and half of the way between them is free.
  for (const [to, ends] of [[58.6, 58.5], [58.64, 58.64], [58.72, 58.72], [58.81, 58.81], [58.85, 58.95]]) assert.equal(caught('target', 'long', to, [58.5, 58.95], px), ends)
  // The same one twice is one.
  assert.equal(caught('target', 'long', 58.42, [58.5, 58.5], px), 58.5)
  assert.equal(shortOf('long', price, 57.2, [57.1]), 57.1)
  assert.equal(shortOf('long', price, 56.95, [57.1]), null)
})

test('the amounts on the slider start at the smallest order, end at what’s free, and only go up', () => {
  for (const [least, most] of [[3.36, 24.94], [3.36, 9.7], [0.1, 7], [10.2, 125_000], [5, 5], [6, 4]] as const) {
    const s = amountSteps(least, most)
    assert.equal(s[0], least)
    assert.ok(s.every((x, i) => !i || x > s[i - 1]), `${s}`)
    if (most > least) assert.equal(s[s.length - 1], most)
  }
  assert.deepEqual(amountSteps(3.36, 24.94), [3.36, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 24.94])
})

test('what it starts with fits the account: twenty dollars, or whole dollars under the limit', () => {
  assert.equal(startAmount({ least: 3.36, fit: 200 }, START.amount), 20)
  assert.equal(startAmount({ least: 3.36, fit: 8.77 }, START.amount), 8)
  assert.equal(startAmount({ least: 3.36, fit: 3.1 }, START.amount), 3.36)
  assert.equal(startAmount({ least: 33.4, fit: 200 }, START.amount), 33.4)
})

test('an amount that came down for your limit says so only while the usual one doesn’t fit', () => {
  const usual = { ...draft({ stop: 56.5 }), own: false }
  // $25 in it, and half a dollar to lose.
  const small = fitted(usual, 57.66, SOL, purse(25), START.amount)
  assert.ok(small.draft.amount < START.amount)
  assert.equal(small.order.problem, null)
  assert.equal(cameDown(small.draft, small.order, START.amount), true)
  // More of it arrives while the order is open: the amount stays, because nobody changed it, and there's nothing to say.
  const later = fitted(small.draft, 57.66, SOL, purse(500), START.amount)
  assert.equal(later.draft.amount, small.draft.amount)
  assert.equal(cameDown(later.draft, later.order, START.amount), false)
  // Nor when it's your own amount, or when it's only as much as you have.
  assert.equal(cameDown({ ...small.draft, own: true }, small.order, START.amount), false)
  const all = fitted(usual, 57.66, SOL, { ...purse(5_000), free: 9 }, START.amount)
  assert.ok(all.draft.amount < START.amount)
  assert.equal(cameDown(all.draft, all.order, START.amount), false)
})

test('the figure in the button moves with the price, and it’s still the same button', () => {
  // $80 in it, and an amount of your own that's too much for a stop this far away.
  const d = draft({ amount: 18, stop: 54.4 })
  const next = dice(7)
  const says = new Set<string>()
  const does = new Set<string>()
  for (let i = 0; i < 200; i++) {
    const { problem } = orderOf(d, 57.66 + (next() - 0.5) * 0.3, SOL, purse(80), startAt('long', 57.66, []))
    says.add(problem?.fix?.words ?? 'Open long')
    does.add(doesOf('open', problem))
  }
  assert.ok(says.size > 5, [...says].slice(0, 9).join(', '))
  assert.deepEqual([...does], ['fix amount'])
  assert.deepEqual([doesOf('add', null), doesOf('open', null), doesOf('open', { at: 'amount', words: '', add: true })], ['add', 'open', 'add amount'])
})

test('its lines stand where they go: on the market’s own prices, rounded as the server does', () => {
  const next = dice(41)
  for (const [m, price] of MARKETS)
    for (const side of ['long', 'short'] as const)
      for (let i = 0; i < 200; i++) {
        const d = side === 'long' ? 1 : -1
        const as = { side, amount: 20, lev: 3, own: true, stop: price * (1 - d * (0.004 + next() * 0.03)), target: next() < 0.3 ? null : price * (1 + d * (0.004 + next() * 0.06)) }
        const { draft, order } = fitted(as, price, m, purse(5_000), START.amount)
        assert.deepEqual([draft.stop, draft.target], [order.stop, order.target], 'what stands is what goes')
        const b = buildOrder(m, price, { side, marginUsd: 20, leverage: 3, stopPrice: as.stop, targetPrice: as.target }, 0.0007, myCap(5_000, MY_DEFAULTS))
        assert.deepEqual([draft.stop, draft.target], [Number(b.stop), b.target == null ? null : Number(b.target)])
        // The same ones again are the same ones.
        assert.deepEqual(onTick(side, draft, m.tick), draft)
        assert.ok(d * (as.stop - draft.stop) >= -1e-12, 'a stop is never tighter than where it was put')
      }
})

test('a market with no perp can’t be ordered here', () => {
  assert.equal(specOf(undefined), null)
  assert.equal(specOf({ id: 'x', kind: 'token', symbol: 'X', name: 'X', category: 'x', maxLeverage: 5, price: 1, change24h: null } as never), null)
})

test('one you set up in the lessons comes along as it was: its stop as far away, and as much in it as loses what you said', () => {
  const at = (c: Parameters<typeof broughtAt>[0], o: Partial<Parameters<typeof broughtAt>[1]> = {}) => {
    const price = o.price ?? 57.66
    const levels = o.levels ?? []
    return broughtAt(c, { price, spec: SOL, purse: purse(200), start: START, maxLev: 5, usual: startAt(c.side, price, levels), levels, ...o })
  }
  // 1% of $200, with a stop 2% away.
  const d = at({ side: 'long', stopPct: 0.02, targetPct: 0.04, lev: 3, riskPct: 0.01 })
  assert.equal(d.stop, 57.66 * 0.98)
  assert.equal(d.target, 57.66 * 1.04)
  assert.equal(d.lev, 3)
  assert.equal(d.own, true)
  assert.equal(d.amount, Math.floor(d.amount), 'whole dollars')
  const loses = orderOf(d, 57.66, SOL, purse(200)).loses
  assert.ok(loses <= 2 && loses > 1.85, `it loses ${loses}`)
  assert.equal(server(d, 57.66, SOL, purse(200)).side, 'long')
  assert.equal(at({ side: 'short', stopPct: 0.02, targetPct: 0.04, lev: 3, riskPct: 0.01 }).stop, 57.66 * 1.02)

  // A stop you tried on a market's days: the usual amount, and the target that goes with that stop.
  const tried = at({ side: 'long', stopPct: 0.015 }, { levels: [59.4] })
  assert.deepEqual({ ...tried, stop: 0 }, { side: 'long', stop: 0, target: 59.4, lev: 3, amount: 20, own: false })
  // A stop at a price the market has gone past since: it starts where any other one does.
  assert.equal(at({ side: 'long', stop: 58 }).stop, startAt('long', 57.66, []).stop)
  // More leverage than its stop can have: the stop stays, the leverage comes down.
  const high = at({ side: 'long', stopPct: 0.12, lev: 10, riskPct: 0.02 }, { maxLev: 20 })
  assert.equal(high.stop, 57.66 * 0.88)
  assert.ok(high.lev < 8 && orderOf(high, 57.66, SOL, purse(200)).problem?.at !== 'lev', `${high.lev}×`)
  // Too little in the account for that share of it: the smallest order. Nothing in it yet: the usual amount.
  assert.equal(server(at({ side: 'long', stopPct: 0.02, lev: 3, riskPct: 0.005 }, { purse: purse(25) }), 57.66, SOL, purse(25)).symbol, 'SOL')
  assert.equal(at({ side: 'long', stopPct: 0.02, riskPct: 0.01 }, { purse: { equity: 0, free: Infinity, fee: 0.0007, mine: null } }).amount, 20)

  // Whatever the lessons made, it can go, or its button says what puts it right.
  const next = dice(5)
  for (let i = 0; i < 2_000; i++) {
    const [m, price] = MARKETS[Math.floor(next() * MARKETS.length)]
    const p = purse(30 + next() * 2_000)
    const side = next() < 0.5 ? ('long' as const) : ('short' as const)
    const c = { side, stopPct: 0.003 + next() * 0.12, targetPct: next() < 0.5 ? undefined : 0.004 + next() * 0.2, lev: 1 + Math.floor(next() * 20), riskPct: 0.002 + next() * 0.03 }
    const maxLev = Math.min(5, m.maxLeverage)
    const one = broughtAt(c, { price, spec: m, purse: p, start: START, maxLev, usual: startAt(side, price, []), levels: [] })
    const { problem } = orderOf(one, price, m, p)
    if (!problem) assert.ok(server(one, price, m, p))
    else assert.ok(problem.fix || problem.raise || problem.add, `${JSON.stringify(one)}: ${problem.words}`)
  }
})

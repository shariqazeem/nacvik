import assert from 'node:assert/strict'
import { test } from 'node:test'
import { priceOf, priceTyped } from '../components/screens/trade/AtPrice'
import { atMarket, besideWords, fateOf, freedBy, lastLine, toldOf, type Reading } from '../components/screens/trade/fate'
import { away, DAY, fitted, onTick, orderOf, type Draft, type Kept, type Purse } from '../components/screens/trade/order'
import { atMark, caught, past, startAt, waitAt, waitReach } from '../components/screens/trade/start'
import { allStand, byStand, standsAt } from '../components/screens/past/words'
import { carried, priceExact, priceWords } from '../components/stage/chart'
import type { RealAtPrice } from '../lib/client/real'
import { buildOrder, myCap, MY_DEFAULTS, waitPrice, type MarketSpec } from '../lib/live/limits'

/** An order that waits at a price of yours: its sums, held to the server's (waitPrice and buildOrder in lib/live/limits.ts), where it starts, and what became of it. */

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
const draft = (o: Partial<Draft> = {}): Draft => ({ side: 'long', amount: 20, lev: 3, at: 56, stop: 55, target: null, ...o })

/** The same numbers every run. */
function dice(seed: number) {
  let x = seed
  return () => {
    x = (x * 1_103_515_245 + 12_345) % 2_147_483_648
    return x / 2_147_483_648
  }
}

/** What the server does with it: the price it waits at first, then everything else from there. */
function server(d: Draft, now: number, m: MarketSpec, p: Purse) {
  const at = Number(waitPrice(m, d.side, d.at!, now))
  const b = buildOrder(m, at, { side: d.side, marginUsd: d.amount, leverage: d.lev, stopPrice: d.stop, targetPrice: d.target }, p.fee, myCap(p.equity, p.mine!))
  if (p.free < b.notional / b.leverage + b.notional * p.fee) throw new Error('Not enough free')
  return { ...b, at }
}

test('a button that can be pressed is an order that can wait there: 6,000 random ones against the server’s rules', () => {
  const next = dice(23)
  let went = 0
  let early = 0
  for (let i = 0; i < 6_000; i++) {
    const [m, now] = MARKETS[Math.floor(next() * MARKETS.length)]
    const side = next() < 0.5 ? 'long' : 'short'
    const d = side === 'long' ? 1 : -1
    const equity = [10, 12, 25, 60, 300, 4_000][Math.floor(next() * 6)]
    const lev = 1 + Math.floor(next() * 5)
    const at = now * (1 - d * (next() < 0.12 ? -next() * 0.02 : 0.0005 + next() * 0.12))
    const stop = at * (1 - d * (next() < 0.1 ? next() * 0.4 : 0.001 + next() * 0.05))
    const target = next() < 0.4 ? null : at * (1 + d * (next() < 0.1 ? -next() * 0.01 : next() * 0.08))
    const amount = Math.round(equity * next() ** 2 * 1.2 * 100) / 100
    const p = purse(equity, { free: equity * (0.5 + next() * 0.5) })
    const order = draft({ side, lev, at, stop, target, amount })
    const mine = orderOf(order, now, m, p)
    let theirs: ReturnType<typeof server> | null = null
    let why = ''
    try {
      theirs = server(order, now, m, p)
    } catch (e) {
      why = (e as Error).message
    }
    const note = JSON.stringify({ m: m.symbol, order, now, equity, free: p.free, why, mine: mine.problem?.words })
    if (!mine.problem) {
      assert.ok(theirs, `it would be refused: ${note}`)
      went++
      assert.equal(mine.at, theirs!.at, note)
      assert.equal(mine.entry, theirs!.at, note)
      assert.equal(mine.stop, Number(theirs!.stop), note)
      assert.equal(mine.target, theirs!.target == null ? null : Number(theirs!.target), note)
      assert.ok(Math.abs(mine.size - theirs!.notional) < 1e-6, note)
      assert.ok(Math.abs(mine.liq - theirs!.liquidation) < 1e-9, note)
      assert.ok(Math.abs(mine.loses - Math.min(amount, theirs!.worstUsd)) < 1e-9, note)
      continue
    }
    if (mine.problem.at === 'entry') {
      early++
      assert.match(why, / already\. Open it now, or pick a price /, note)
      continue
    }
    if (theirs) assert.ok(/ free/.test(mine.problem.words) ? amount + mine.size * p.fee > p.free - 0.01 || mine.least > mine.room : theirs.notional <= mine.least * lev * 1.001, note)
  }
  assert.ok(went > 900, `only ${went} went through`)
  assert.ok(early > 200, `only ${early} were there already`)
})

test('what puts one right does: every fix leads to an order that can go, in a few presses', () => {
  const next = dice(29)
  let fixed = 0
  for (let i = 0; i < 4_000; i++) {
    const [m, now] = MARKETS[Math.floor(next() * MARKETS.length)]
    const side = next() < 0.5 ? 'long' : 'short'
    const d = side === 'long' ? 1 : -1
    const equity = [10, 12, 25, 60, 300][Math.floor(next() * 5)]
    const p = purse(equity, { mine: { ...MY_DEFAULTS, maxLeverage: 10 } })
    const at = now * (1 - d * (next() * 0.06 - 0.004))
    let order = draft({ side, at, lev: 1 + Math.floor(next() * 10), stop: at * (1 - d * (next() * 0.2 - 0.004)), target: next() < 0.5 ? null : at * (1 + d * (next() * 0.05 - 0.004)), amount: Math.round(next() * equity * 150) / 100 })
    for (let n = 0; n < 7; n++) {
      const from = order.at ?? now
      const o = orderOf(order, now, m, p, startAt(side, from, []))
      if (!o.problem) {
        if (n) fixed++
        if (order.at != null) assert.doesNotThrow(() => server(order, now, m, p), JSON.stringify({ order, equity, m: m.symbol }))
        break
      }
      if (!o.problem.fix) {
        assert.ok(o.problem.add || o.problem.at === 'lev', JSON.stringify({ order, p: o.problem }))
        break
      }
      assert.ok(n < 6, `it never ends: ${JSON.stringify({ order, p: o.problem })}`)
      // Opened now instead, its lines go along with it (useOrder.ts).
      const to = o.problem.at === 'entry' ? { stop: carried(order.stop, from, now), target: order.target == null ? null : carried(order.target, from, now) } : null
      order = { ...order, ...to, ...o.problem.fix.to }
    }
  }
  assert.ok(fixed > 1_500, `only ${fixed} were put right`)
})

test('it says that the price is there already, with yours in it and not the market’s, so the sentence stands still', () => {
  const words = (o: Partial<Draft>, now: number, m = SOL) => orderOf(draft(o), now, m, purse(300)).problem?.words
  assert.equal(words({ at: 58.9, stop: 57 }, 58.8), 'SOL is under 58.90 already. Open it now, or wait for a lower price.')
  assert.equal(words({ at: 58.9, stop: 57 }, 58.7), 'SOL is under 58.90 already. Open it now, or wait for a lower price.')
  assert.equal(words({ at: 58.9, stop: 57 }, 58.9), 'SOL is at 58.90 already. Open it now, or wait for a lower price.')
  assert.equal(words({ side: 'short', at: 58.9, stop: 60 }, 59.2), 'SOL is over 58.90 already. Open it now, or wait for a higher price.')
  assert.equal(words({ at: 58.9, stop: 57 }, 58.91), undefined)
  // Its lines count from the price it waits at, and not from the market's.
  assert.equal(words({ at: 56, stop: 56.5 }, 57.66), 'Your stop has to be under 56.00.')
  assert.equal(words({ side: 'short', at: 59, stop: 58.5 }, 57.66), 'Your stop has to be over 59.00.')
  assert.equal(words({ at: 56, stop: 55.95 }, 57.66), 'Your stop is too close to 56.00.')
  assert.equal(words({ at: 56, stop: 55, target: 55.8 }, 57.66), 'Your target has to be over 56.00.')
  assert.equal(words({ at: 56, stop: 55, target: 57 }, 57.66), undefined, 'a target short of the price now is fine')
  // The same lines, for one that opens now.
  assert.equal(words({ at: null, stop: 58 }, 57.66), 'The price has gone past your stop.')
})

test('its price is one of the market’s own: a long never pays more than you said, a short never sells for less, and the same again is the same', () => {
  const at = (side: 'long' | 'short', x: number, tick: number) => onTick(side, { at: x, stop: x * (side === 'long' ? 0.97 : 1.03), target: null }, tick)
  assert.equal(at('long', 58.907, 0.01).at, 58.9)
  assert.equal(at('short', 58.901, 0.01).at, 58.91)
  assert.equal(at('long', 86_412.9, 1).at, 86_412)
  const next = dice(31)
  for (let i = 0; i < 2_000; i++) {
    const [m, now] = MARKETS[Math.floor(next() * MARKETS.length)]
    const side = next() < 0.5 ? 'long' : 'short'
    const once = at(side, now * (0.9 + next() * 0.2), m.tick)
    assert.deepEqual(onTick(side, once, m.tick), once)
    assert.equal(Number(waitPrice(m, side, once.at!, side === 'long' ? now * 2 : now / 2)), once.at)
  }
})

test('without an amount of your own it fits your limit there as it does now', () => {
  const as: Kept = { side: 'long', amount: 20, lev: 3, at: 56, stop: 50, target: null, own: false }
  const { draft: d, order: o } = fitted(as, 57.66, SOL, purse(60), 20)
  assert.equal(o.problem, null)
  assert.ok(d.amount < 20 && o.loses <= 1.2 + 0.005)
  assert.equal(d.at, 56)
  // Practice money has no exchange to wait on, but its sums would be the same.
  assert.equal(orderOf({ ...as, own: undefined } as Draft, 57.66, SOL, { equity: 1_000, free: 1_000, fee: 0.0004, mine: null, exact: true }).entry, 56)
  assert.equal(DAY, 'day')
})

test('where it starts waiting: at the nearest level behind the price, or one percent away', () => {
  assert.equal(waitAt('long', 60, [59, 58, 61, 59.95]), 59)
  assert.equal(waitAt('short', 60, [59, 61, 62, 60.05]), 61)
  assert.equal(waitAt('long', 60, [40, 61]), 59.4, 'one that’s far away isn’t where you’d wait')
  assert.equal(waitAt('short', 60, []), 60.6)
  // How far a hand can take it.
  for (const side of ['long', 'short'] as const) {
    const [lo, hi] = waitReach(side, 60)
    const at = waitAt(side, 60, [])
    assert.ok(lo < at && at < hi)
    assert.ok(side === 'long' ? hi < 60 && lo === 30 : lo > 60 && hi === 90)
  }
})

test('an order at something you drew: you buy under the price and short over it, and a zone has the stop past its far edge', () => {
  assert.deepEqual(atMark([58], 60, []), { side: 'long', at: 58 })
  assert.deepEqual(atMark([62], 60, []), { side: 'short', at: 62 })
  const under = atMark([57, 58], 60, [57, 58, 61])!
  assert.deepEqual([under.side, under.at, under.lines], ['long', 58, { stop: past('long', 57), target: 61 }])
  const over = atMark([62, 63], 60, [])!
  assert.deepEqual([over.side, over.at, over.lines], ['short', 62, { stop: past('short', 63), target: null }])
  // One too narrow for a stop of its own is a level.
  assert.deepEqual(atMark([57.9, 58], 60, []), { side: 'long', at: 58 })
  // The price is in it, or right there, or it's nowhere near.
  assert.equal(atMark([59, 61], 60, []), null)
  assert.equal(atMark([59.97], 60, []), null)
  assert.equal(atMark([20], 60, []), null)
  assert.equal(atMark([100], 60, []), null)
  // A line of yours that runs down has no price at some point.
  assert.equal(atMark([-3], 60, []), null)
})

test('the price it waits at sticks to a level itself, and its stop still goes just past one', () => {
  const px = (a: number, b: number) => Math.abs(a - b) * 50
  assert.equal(caught('entry', 'long', 58.05, [58], px), 58)
  assert.equal(caught('entry', 'long', 58.3, [58], px), 58.3)
  assert.equal(caught('stop', 'long', 57.8, [58], px), past('long', 58))
})

test('what you type is a price, as fine as prices get', () => {
  assert.equal(priceOf('58,9'), '58.9')
  assert.equal(priceOf('$86,412.5'), '86412.5')
  assert.equal(priceOf('0.002731'), '0.002731')
  assert.equal(priceOf('.5'), '0.5')
  assert.equal(priceOf('0058.'), '58.')
  assert.equal(priceOf('abc'), '')
  assert.equal(priceOf('1.2.3'), '1.23')
  for (const [p, as] of [[58.9, '58.90'], [86_412, '86412'], [86_412.5, '86412.5'], [2950.5, '2950.5'], [0.002731, '0.002731'], [0.00000123, '0.000001230'], [1.5, '1.500']] as const) {
    assert.equal(priceTyped(p), as)
    assert.equal(Number(priceOf(priceTyped(p))), p)
  }
})

test('what became of one that was sent: your account says it’s there, or why it isn’t, and nothing is sent twice', () => {
  const at = 1_766_700_000_000
  const row = (o: Partial<RealAtPrice>) => ({ id: 8, symbol: 'SOL', side: 'long', price: 58.9, is: 'waiting', words: 'It waits until SOL falls to $58.90.', endedAt: null, ...o }) as RealAtPrice
  const read = (o: Partial<Reading> = {}): Reading => ({ open: [], orders: [], placing: [], waits: [], askedAt: at + 1_000, whole: true, ...o })
  const sent = { who: 'you' as const, symbol: 'SOL', at, after: 0, ended: null as number | null, taken: false, waits: { id: null as number | null, after: 7 } }
  const waiting = { is: 'waiting' }
  assert.equal(lastLine([row({ id: 3 }), row({ id: 7 })]), 7)

  // The call is still out: it's there once the account shows one that's newer than the press, on this market.
  assert.deepEqual(toldOf(sent, read()), waiting)
  assert.deepEqual(toldOf(sent, read({ waits: [row({ id: 7 }), row({ id: 8, symbol: 'BTC' })] })), waiting)
  // On its way, or not confirmed by the exchange: nobody can say yet that it waits there.
  for (const is of ['sending', 'unsure'] as const) assert.deepEqual(toldOf(sent, read({ waits: [row({ is })] })), waiting, is)
  for (const is of ['waiting', 'filling', 'leaving', 'filled', 'part'] as const) assert.deepEqual(toldOf(sent, read({ waits: [row({ is })] })), { is: 'open' }, is)
  for (const is of ['cancelled', 'expired', 'failed'] as const) assert.deepEqual(toldOf(sent, read({ waits: [row({ is, words: 'Said.' })] })), { is: 'not', words: 'Said.' }, is)

  // The server gave it a number: then it's that one and no other.
  const known = { ...sent, ended: at + 600, taken: true, waits: { id: 9, after: 7 } }
  assert.deepEqual(toldOf(known, read({ waits: [row({ id: 8, is: 'failed', words: 'Another one.' })] })), waiting)
  assert.deepEqual(toldOf(known, read({ waits: [row({ id: 9 })] })), { is: 'open' })
  // The exchange took it, and it's not in the list any more by the time the account was read: it was over long ago.
  assert.deepEqual(toldOf(known, read({ askedAt: at + 9_000 })), { is: 'open' })

  // Nobody answered. Only a reading asked for well after can say that it never got there.
  const lost = { ...sent, ended: at + 5_000 }
  assert.deepEqual(toldOf(lost, read({ askedAt: at + 6_000 })), waiting)
  assert.deepEqual(toldOf(lost, read({ askedAt: at + 9_000 })), { is: 'not', words: 'It didn’t reach the exchange, so nothing waits there.' })
  // The phone slept: orders that are over are listed for ten minutes only, so it can have been there and filled.
  const slept = at + 11 * 60_000
  assert.deepEqual(toldOf(lost, read({ askedAt: slept })), { is: 'gone', words: 'Nobody could say whether it got there. Your trades show whether it filled.' })
  // The positions are the ones from before: they can't say that it isn't open.
  assert.deepEqual(toldOf(lost, read({ askedAt: slept, whole: false })), waiting)
  assert.deepEqual(toldOf(known, read({ askedAt: slept })), { is: 'gone', words: 'It isn’t waiting there any more. Your trades show whether it filled.' })
  assert.deepEqual(toldOf(lost, read({ askedAt: slept, open: [{ symbol: 'SOL', by: 'you' }] })), { is: 'open' })
  assert.deepEqual(toldOf(lost, read({ askedAt: slept, open: [{ symbol: 'SOL', by: 'agent' }, { symbol: 'BTC', by: 'you' }] })).is, 'gone')
  // The server is still at it: checking the price can take longer than that, and then it goes after all.
  assert.deepEqual(toldOf(lost, read({ askedAt: at + 9_000, placing: ['SOL'] })), waiting)
  assert.equal(fateOf('The exchange didn’t answer in time, so your order may or may not be waiting there. Nacvik is looking it up.'), 'unknown')
  // An open trade on that market says nothing about one that waits.
  assert.deepEqual(toldOf(sent, read({ open: [{ symbol: 'SOL', by: 'you' }] })), waiting)
})

test('what stands on the page: the order that waits, then for a moment the one that filled, until its trade is there', () => {
  const now = 1_766_700_000_000
  const row = (id: number, o: Partial<RealAtPrice> = {}) => ({ id, symbol: 'SOL', side: 'long', price: 58.9, marginUsd: 20, is: 'waiting', words: '', filled: 0, endedAt: null, ...o }) as RealAtPrice
  const heard = new Map<number, { is: RealAtPrice['is']; words: string; at: number }>()
  const landed = new Set<number>()
  const at = (list: RealAtPrice[], open = false, t = now) => {
    const { it, lands } = atMarket(list, 'SOL', { heard: id => heard.get(id), landed: o => landed.has(o.id), open, now: t })
    return [it?.id ?? null, lands, it?.is ?? null]
  }
  const none = [null, false, null]
  const filled = (id: number, ago = 1) => row(id, { is: 'filled', filled: 1, words: 'Filled.', endedAt: now / 1000 - ago })
  assert.deepEqual(at([]), none)
  assert.deepEqual(at([row(1, { symbol: 'BTC' })]), none)
  assert.deepEqual(at([row(2)]), [2, false, 'waiting'])
  // It has filled, and the exchange's list of trades is slower: the page is never empty meanwhile.
  assert.deepEqual(at([filled(2)]), [2, true, 'filled'])
  assert.deepEqual(at([filled(2, 44)]), [2, true, 'filled'])
  assert.deepEqual(at([filled(2, 46)]), none)
  assert.deepEqual(at([row(2, { is: 'part', filled: 0.4, endedAt: now / 1000 - 3 })]), [2, true, 'part'])
  for (const is of ['cancelled', 'expired', 'failed'] as const) assert.deepEqual(at([row(2, { is, endedAt: now / 1000 - 1 })]), none, is)
  // Its trade is there, or was and has closed again.
  assert.deepEqual(at([filled(2)], true), none)
  landed.add(2)
  assert.deepEqual(at([filled(2)]), none)
  // Another one waits there by now: that's the one you see. The newest that filled comes before an older one.
  assert.deepEqual(at([row(4), filled(3)]), [4, false, 'waiting'])
  assert.deepEqual(at([filled(5, 20), filled(6, 2)]), [6, true, 'filled'])
  // The button that cancelled it knows before the account does. What it held is free again at once.
  heard.set(7, { is: 'cancelled', words: 'You cancelled it.', at: now })
  assert.deepEqual(at([row(7)]), none)
  assert.equal(freedBy([row(7), row(8)], id => heard.get(id)), 20)
  assert.equal(freedBy([row(7, { is: 'cancelled', endedAt: now / 1000 })], id => heard.get(id)), 0, 'the account has counted it by then')
  heard.set(9, { is: 'filled', words: 'It had already filled.', at: now - 2_000 })
  assert.deepEqual(at([row(9)]), [9, true, 'filled'])
  assert.deepEqual(at([row(9)], false, now + 60_000), none)
})

test('beside a trade that’s open there it says what the rest of the order does, and that it can still fill', () => {
  const says = (is: RealAtPrice['is'], words: string, filled = 0, side: 'long' | 'short' = 'short') => besideWords({ price: 58.9, side: 'long', is, words, filled } as RealAtPrice, side)
  assert.equal(says('waiting', 'It waits until SOL falls to $58.90.'), 'Your order at 58.90 still waits.')
  // The trade it opens can be there a moment before anything says that it filled.
  assert.equal(says('waiting', 'It waits until SOL falls to $58.90.', 0, 'long'), null)
  assert.equal(says('filling', '$8 of your $20 filled at $58.90. Its stop is being set.', 0.4, 'long'), '$8 of your $20 filled at $58.90. Its stop is being set.')
  assert.equal(says('waiting', 'It can still fill, and Nacvik has no key to cancel it with now. Cancel it on pacifica.fi with this wallet.'), 'Your order at 58.90 can still fill, and Nacvik has no key to cancel it with now. Cancel it on pacifica.fi with this wallet.')
  assert.equal(says('leaving', 'It’s being cancelled.'), 'Your order at 58.90 is being cancelled.')
  for (const is of ['filling', 'leaving'] as const) assert.equal(says(is, '$8 of your $20 filled at $58.90. The rest is being cancelled.', 0.4), '$8 of your $20 filled at $58.90. The rest is being cancelled.')
  // Nobody knows about it yet: the trade beside it is most likely that very order.
  assert.equal(says('unsure', 'The exchange hasn’t confirmed it yet. Nacvik is looking it up.'), null)
})

test('a price you picked is written with every figure of it, and never with fewer than the scale has', () => {
  for (const [p, as] of [[58.9, '58.90'], [58.907, '58.907'], [86_412, '86,412'], [86_412.5, '86,412.5'], [2950.25, '2,950.25'], [0.123456, '0.123456'], [0.0027313, '0.0027313'], [1.5, '1.500'], [0.00000123456, '0.00000123456']] as const) assert.equal(priceExact(p), as)
  // Where the scale writes them all already, both are the same.
  for (const p of [58.9, 57.66, 86_412, 0.002731]) assert.equal(priceExact(p), priceWords(p))
  assert.equal(orderOf(draft({ at: 0.123456, stop: 0.12 }), 0.1234, { symbol: 'ENA', maxLeverage: 20, minOrder: 10, tick: 0.000001, lot: 1 }, purse(300)).problem?.words, 'ENA is under 0.123456 already. Open it now, or wait for a lower price.')
})

test('several of them in a list: how each stands, the same ones beside each other', () => {
  const row = (id: number, is: RealAtPrice['is']) => ({ id, is }) as RealAtPrice
  assert.deepEqual((['waiting', 'filling', 'leaving', 'sending', 'unsure'] as const).map(is => standsAt({ is })), ['Waiting', 'Filling', 'Cancelling', 'On its way', 'On its way'])
  assert.deepEqual(byStand([row(5, 'leaving'), row(4, 'waiting'), row(3, 'filling'), row(2, 'waiting')]).map(o => o.id), [4, 2, 3, 5])
  const all = (...is: RealAtPrice['is'][]) => allStand(is.map(x => ({ is: x })))
  assert.equal(all('waiting', 'waiting'), 'Waiting')
  assert.equal(all('waiting', 'leaving', 'waiting'), '2 waiting')
  assert.equal(all('leaving', 'leaving'), 'Being cancelled')
  assert.equal(all('filling', 'leaving', 'sending'), '1 filling')
  assert.equal(all('unsure', 'leaving'), '1 being cancelled')
  assert.equal(all('sending', 'unsure'), 'On their way')
})

test('its lines keep their share of the price it’s moved to', () => {
  const [from, to] = [60, 57]
  assert.ok(Math.abs(away(to, carried(58.8, from, to)) - away(from, 58.8)) < 1e-12)
  assert.ok(Math.abs(away(to, carried(63, from, to)) - away(from, 63)) < 1e-12)
})

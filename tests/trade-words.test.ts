import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { factsOf, lossOf } from '../components/screens/trade/facts'
import { fateOf, GONE, lastLine, onlySkip, toldOf, wayOn, type Reading } from '../components/screens/trade/fate'
import { gateOf, thenOf } from '../components/screens/trade/gate'
import { aboutAsk, aboutElsewhere, aboutIts, aboutNow, aboutOpen, aboutOrder, askWaits, backOf } from '../components/screens/trade/line'
import { markPrices, yoursNow } from '../components/screens/trade/marks'
import { atStop, boundsFor, makesAt, type Trade } from '../components/screens/trade/open'
import { orderOf, START, type Purse } from '../components/screens/trade/order'
import type { Strategy } from '../lib/agent/learn'
import type { MarketRead } from '../lib/agent/market-read'
import type { Ready } from '../lib/agent/ready'
import type { Readiness } from '../lib/agent/readiness'
import type { CoachRule, Proposal } from '../lib/client/agent'
import type { RealOrder } from '../lib/client/real'
import type { Check } from '../lib/course/check'
import { callRule } from '../lib/course/rules'
import { isCloser, lineOnTick, lineProblem, losesAt } from '../lib/live/move'
import { MY_DEFAULTS, riskCapUsd, type MarketSpec } from '../lib/live/limits'
import { liquidationPrice } from '../lib/practice/math'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-trade-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

/** What the Trade screen says, and what it lets a hand do to an open trade. */

const SOL: MarketSpec = { symbol: 'SOL', maxLeverage: 50, minOrder: 10, tick: 0.01, lot: 0.01 }
const PRICE = 57.66

test('one thing at a time stands between you and an order', () => {
  const o = { symbol: 'SOL', perp: true, connected: true, read: true, late: false, funded: true, approved: true, stopped: null }
  assert.equal(gateOf(o).is, 'open')
  assert.equal(gateOf({ ...o, connected: false, read: false, funded: false, approved: false }).is, 'connect')
  assert.deepEqual(gateOf({ ...o, read: false, funded: false }), { is: 'reading', words: 'Reading your account' })
  assert.deepEqual(gateOf({ ...o, read: false, funded: false, late: true }), { is: 'reading', words: 'Your account didn’t load. Trying again' })
  assert.equal(gateOf({ ...o, funded: false, approved: false }).is, 'add')
  assert.equal(gateOf({ ...o, approved: false }).is, 'approve')
  assert.deepEqual(gateOf({ ...o, stopped: 1.25 }), { is: 'shut', limits: true, words: 'Your day stop is reached (−$1.25). Trading opens again at 00:00 UTC.' })
  assert.match((gateOf({ ...o, perp: false }) as { words: string }).words, /^SOL has no perp here/)
  // After a practice trade: a wallet, USDC, then your own money. Nothing's promised while your account hasn't answered.
  const after = (more: Partial<typeof o>) => thenOf(gateOf({ ...o, ...more }).is, more.funded ?? o.funded)
  assert.equal(after({ connected: false, read: false, funded: false, approved: false }), 'connect')
  assert.equal(after({ read: false, funded: false, approved: false }), 'unread')
  assert.equal(after({ read: false, funded: false, approved: false, late: true }), 'unread')
  assert.equal(after({ funded: false, approved: false }), 'add')
  assert.equal(after({ approved: false }), 'real')
  assert.equal(after({}), 'real')
})

test('beside the order: what it comes to, then at most two things worth knowing', () => {
  const purse: Purse = { equity: 25, free: 25, fee: 0.0007, mine: MY_DEFAULTS }
  const order = orderOf({ side: 'long', amount: 8, lev: 3, stop: 56.5, target: 59.4 }, PRICE, SOL, purse)
  const o = { symbol: 'SOL', side: 'long' as const, amount: 8, lev: 3, order, down: true, price: PRICE, days: 30, funding: 0.0001, levels: [56.4] }
  const f = factsOf(o)
  assert.equal(f.length, 4)
  assert.match(f[0].words, /^\$2\d\.\d\d of SOL, \$0\.03 in fees$/)
  assert.match(f[1].words, /^3× closes you out at 39\.\d\d$/)
  assert.deepEqual(f.slice(2).map(x => x.words), ['A touch of 56.40 would end it', '$8 keeps a loss under your $0.50 limit'])
  // Nothing worth saying: nothing said.
  const quiet = { ...o, down: false, levels: [], funding: 0.000001, order: { ...order, cap: 40 } }
  assert.equal(factsOf({ ...quiet, days: null }).length, 2)
  // Someone who sees the threads for the first time reads what they are, when there's nothing that matters more.
  assert.equal(factsOf(quiet)[2].words, 'Each thread is one of the last 30 days')
  // Your limit, when the order is near it. Past it the order says so itself, and it isn't said twice.
  const near = (cap: number, waits?: boolean) => factsOf({ ...o, down: false, levels: [], days: null, funding: 0, waits, order: { ...order, cap } }).slice(2).map(x => x.key)
  assert.deepEqual(near(order.loses + 0.01), ['limit'])
  assert.deepEqual(near(order.loses - 0.02), [])
  assert.deepEqual(near(order.loses - 0.02, true), ['limit'], 'with a hand on it, the sentence waits and this doesn’t')
  // Funding when it costs something, and who pays whom.
  const big = { ...o, down: false, levels: [], order: { ...order, cap: null, size: 3000 } }
  assert.equal(factsOf(big)[2].words, 'Holding it costs $7.20 a day')
  assert.equal(factsOf({ ...big, side: 'short', funding: 0.0001 })[2].words, 'Holding it pays you $7.20 a day')
  assert.equal(factsOf({ ...big, lev: 1 })[1].words, 'No leverage to close you out')
  assert.equal(factsOf(big)[0].words.startsWith('$3,000 of SOL'), true)
})

test('what’s in the loss at a stop adds up to what the button says', () => {
  const dollars = (s: string) => [...s.matchAll(/\$([\d,]+(?:\.\d+)?)/g)].map(m => Number(m[1].replace(/,/g, '')))
  const at = { side: 'long' as const, amount: 20, lev: 3, stop: 56.91, target: null }
  const real: Purse = { equity: 100, free: 100, fee: 0.0004, mine: MY_DEFAULTS }
  const of = (o: Partial<typeof at> = {}, purse = real) => {
    const d = { ...at, ...o }
    const order = orderOf(d, PRICE, SOL, purse)
    return { loses: order.loses, f: lossOf({ ...order, dist: 1 - d.stop / PRICE, amount: d.amount, slips: !purse.exact }) }
  }
  const { loses, f } = of()
  assert.deepEqual(f.map(x => x.words), ['$0.78 to your stop, $0.05 in fees', '$0.30 if the price slips: $1.13 in all'])
  assert.equal(loses, 1.13)
  // The fees are what you pressed: they stay where they stood.
  assert.equal(f[0].opens, '$0.05 in fees')
  assert.ok(f[0].words.endsWith(f[0].opens!))
  for (let i = 0; i < 400; i++) {
    const { loses, f } = of({ amount: 5 + i * 0.37, lev: 1 + (i % 5), stop: 57.5 - i * 0.004 })
    const all = f.flatMap(x => dollars(x.words))
    assert.equal(all.length, 4, f[1].words)
    assert.equal(Math.round(all.slice(0, 3).reduce((a, b) => a + b, 0) * 100), Math.round(all[3] * 100), f.map(x => x.words).join(' '))
    assert.equal(all[3], loses)
  }
  // Practice money doesn't slip.
  const practice = of({ amount: 100 }, { equity: 1_000, free: 1_000, fee: 0.0004, mine: null, exact: true })
  assert.match(practice.f[0].words, /^\$3\.\d\d to your stop, \$0\.24 in fees$/)
  assert.match(practice.f[1].words, /^\$4\.\d\d in all$/)
  // Nobody loses more than they put in: then the three don't add up to it, and it says so.
  assert.deepEqual(lossOf({ size: 100, loses: 20, fees: 0.08, dist: 0.198, amount: 20, slips: true }).map(x => x.words), ['$19.80 to your stop, $0.08 in fees', '$0.50 if the price slips, and $20 at most'])
  assert.equal(lossOf({ size: 60, loses: 1.13, fees: 0.05, dist: 0, slips: true }, 'its')[0].words, '$0.78 to its stop, $0.05 in fees')
})

test('what a sentence of the server’s means: nothing sent, part of it, or nobody knows', () => {
  const unknown = [
    'The exchange didn’t answer in time, so the order may or may not have gone through. Check your positions before trying again.',
    'Your last SOL order may still be going through. Check your positions; you can try again in two minutes.',
    'An order on SOL is already on its way.',
    'Nacvik didn’t answer. Check your connection and try again.',
    'The exchange took your new stop and doesn’t show it yet. Look again in a moment.',
    'The exchange didn’t answer, so your stop may or may not have moved. Look again in a moment.',
    'The exchange didn’t answer in time, so it may or may not be closed. Look at your positions in a moment.',
    'The exchange took the close, but the positions couldn’t be read to see it through. Look again in a moment.',
    // What stands before our server gave up on it: the order may still be placed.
    'Nacvik didn’t answer. It may still be working on it: look again in a moment.',
    'Request failed (504)',
    // Your yes to its question, sent twice: the one from before is on its way.
    'You already placed this one.',
    'You already answered this one.',
  ]
  for (const w of unknown) assert.equal(fateOf(w), 'unknown', w)
  assert.equal(fateOf('Only part of your SOL long closed. Look again in a moment, then close the rest.'), 'part')
  for (const w of ['Approve trading first: one signature in your wallet.', 'Not enough free USDC: $2.10 free.', 'The order didn’t go through: the exchange was busy.', 'Nacvik’s price and CoinGecko’s disagree by 1.4% right now, so this isn’t placed. Try again in a minute.']) assert.equal(fateOf(w), 'not', w)
})

test('an order nobody answered for: the account says what became of it, and nothing is sent twice', () => {
  const at = 1_766_500_000_000
  const row = (o: Partial<RealOrder>) => ({ id: 41, who: 'you', symbol: 'SOL', side: 'long', notional: 60, leverage: 3, stop: null, target: null, why: null, orderId: null, error: null, at: at / 1000 + 1, ...o }) as RealOrder
  // Sent when the newest line of its log was number 40. Its call ended after 10 s with nobody knowing.
  const sent = { who: 'you' as const, symbol: 'SOL', at, after: 40, ended: at + 10_000 as number | null, taken: false }
  const read = (o: Partial<Reading> = {}): Reading => ({ open: [], orders: [], placing: [], waits: [], askedAt: at + 3_000, whole: true, ...o })
  const long = { symbol: 'SOL', by: 'you' as const }
  const waiting = { is: 'waiting' }

  assert.deepEqual(toldOf(sent, read({ open: [long] })), { is: 'open' })
  assert.deepEqual(toldOf(sent, read()), waiting)
  // It's open and the call is still out: what the account shows is enough.
  assert.deepEqual(toldOf({ ...sent, ended: null }, read({ open: [long] })), { is: 'open' })
  // Its own trade on that market isn't yours, and one of yours on another market isn't this one.
  assert.deepEqual(toldOf(sent, read({ open: [{ symbol: 'SOL', by: 'agent' }, { symbol: 'BTC', by: 'you' }] })), waiting)

  // "It never got there" takes a reading that was asked for 8 s after the press, whenever it came back.
  assert.deepEqual(toldOf({ ...sent, ended: at + 2_000 }, read({ askedAt: at + 7_900 })), waiting)
  assert.equal(toldOf({ ...sent, ended: at + 2_000 }, read({ askedAt: at + 8_000 })).is, 'not')
  // And after its call was over: until then it may only be slow. It's said late, or not at all, but never while it could still buy.
  assert.deepEqual(toldOf(sent, read({ askedAt: at + 9_000 })), waiting)
  assert.match((toldOf(sent, read({ askedAt: at + 10_000 })) as { words: string }).words, /^It didn’t reach the exchange\. Nothing was bought\.$/)
  assert.deepEqual(toldOf({ ...sent, ended: null }, read({ askedAt: at + 90_000 })), waiting)
  // The server is working on one for that market, also before there's a line in its log: it waits, whatever the time.
  assert.deepEqual(toldOf(sent, read({ askedAt: at + 90_000, placing: ['SOL'] })), waiting)
  assert.equal(toldOf(sent, read({ askedAt: at + 90_000, placing: ['BTC'] })).is, 'not')

  // Its line in the log: refused, or nobody knows yet, also about one from before that could still be bought.
  assert.deepEqual(toldOf(sent, read({ orders: [row({ error: 'The exchange never filled it.' })] })), { is: 'not', words: 'The exchange never filled it.' })
  assert.deepEqual(toldOf(sent, read({ orders: [row({ unsure: true, error: 'may or may not' })], askedAt: at + 60_000 })), waiting)
  assert.deepEqual(toldOf(sent, read({ orders: [row({ id: 40, sending: true })], askedAt: at + 60_000 })), waiting)
  // One from before, whatever its clock says, on another market, of its own, or a close: none of them is this order.
  const others = [row({ id: 40, at: at / 1000 + 900, error: 'old' }), row({ symbol: 'ETH', error: 'other' }), row({ who: 'agent', error: 'its' }), row({ kind: 'close', error: 'close' })]
  assert.deepEqual(toldOf(sent, read({ orders: others })), waiting)
  assert.match((toldOf(sent, read({ orders: others, askedAt: at + 60_000 })) as { words: string }).words, /Nothing was bought/)
  assert.equal(lastLine(others), 41)
  assert.equal(lastLine([]), 0)

  // The exchange took it and the account doesn't show it: its list can be late, for so long. After that it isn't there.
  const took = { ...sent, taken: true }
  assert.deepEqual(toldOf(took, read({ orders: [row({})], askedAt: at + 40_000 })), waiting)
  assert.deepEqual(toldOf(took, read({ orders: [row({})], askedAt: at + 56_000 })), { is: 'gone', words: GONE })
  assert.deepEqual(toldOf(took, read({ orders: [row({})], askedAt: at + 56_000, whole: false })), waiting)
  assert.deepEqual(toldOf(sent, read({ orders: [row({ closed: { at: at / 1000 + 9, exit: 56.5, pnl: -0.4, how: 'stop' } })], askedAt: at + 11_000 })), { is: 'gone', words: GONE })

  // Your yes to its question is its own order.
  const yes = { ...sent, who: 'agent' as const }
  assert.deepEqual(toldOf(yes, read({ orders: [row({ who: 'agent', error: 'The price moved.' })] })), { is: 'not', words: 'The price moved.' })
  assert.deepEqual(toldOf(yes, read({ open: [long] })), waiting)
  assert.deepEqual(toldOf(yes, read({ open: [{ symbol: 'SOL', by: 'agent' }] })), { is: 'open' })
})

test('a reason that has a way on says which, also for a trade that can’t be closed or moved from here any more', () => {
  assert.equal(wayOn('Approve trading again to close it here.')?.next, 'approve')
  assert.equal(wayOn('Approve trading again to move your stop here. What you set before stays in place.')?.next, 'approve')
  assert.equal(wayOn('Not enough free USDC: $2.10 free.')?.next, 'add')
  assert.equal(wayOn('Trading has stopped for today: the account reached your day stop of −$25.00. It opens again at 00:00 UTC.')?.next, 'limits')
  assert.equal(wayOn('The order didn’t go through: the exchange was busy.'), null)
  // The server's two sentences about a day that would go past its stop: yours can be changed, its question can only be skipped.
  assert.equal(wayOn('If this trade hits its stop, the day would be down $27.10, past your day stop of −$25.00. Make it smaller or move the stop closer.'), null)
  assert.equal(onlySkip('If this trade hits its stop, the day would be down $27.10, past your agent’s day stop of −$25.00. Skip this one, or close a trade first.'), true)
  assert.equal(onlySkip('The price moved since your agent asked, so this trade could now lose more than it said. Skip this one; it asks again if the setup comes back.'), true)
  assert.equal(onlySkip('Not enough free USDC: $2.10 free.'), false)
})

const ready = (o: Partial<Ready> = {}): Ready => ({ state: 'learning', mode: 'Learning', asks: false, ...o })
const learning = (yours: number, open: string): Readiness => ({ yours, practice: { n: 6 }, checks: ['learned', 'practised', 'holds', 'past'].map((key, i, all) => ({ key, ok: i < all.indexOf(open) })) }) as unknown as Readiness
const address = (t: { by: string; id: number }) => `${t.by}${t.id}`

test('beside the ring with nothing going on: what’s new, then what comes next', () => {
  const o = { ready: ready(), readiness: learning(2, 'learned'), news: null, stranger: false, address }
  assert.deepEqual(aboutNow(o), { title: 'Learning', why: '3 more trades and it writes your rules' })
  assert.equal(aboutNow({ ...o, readiness: learning(4, 'learned') }).why, 'One more trade and it writes your rules')
  assert.equal(aboutNow({ ...o, readiness: learning(9, 'practised') }).why, '6 of 10 practice trades')
  assert.equal(aboutNow({ ...o, readiness: learning(9, 'holds') }).why, 'Practising until it beats luck')
  assert.equal(aboutNow({ ...o, reading: true }).why, 'Reading your past trades', 'nobody knows yet how many there are')
  assert.equal(aboutNow({ ...o, reading: true, readiness: learning(9, 'practised') }).why, '6 of 10 practice trades', 'it has its rules already')
  // The same words as on the page it leads to.
  assert.deepEqual([aboutNow({ ...o, stranger: true }).title, aboutNow({ ...o, stranger: true }).why], ['Your agent', 'Pick how it trades'])
  // Something it could trade is on the chart, and it has nothing yet: that's what it says, and where a tap leads.
  const offers = '/agent?setup=rsi14~ema21x50-1h-SOL-only'
  assert.deepEqual(aboutNow({ ...o, stranger: true, offers }), { title: 'Your agent', why: 'It can trade this setup for you', href: offers })
  assert.deepEqual(aboutNow({ ...o, readiness: learning(0, 'learned'), offers }), { title: 'Learning', why: 'It can trade this setup for you', href: offers })
  assert.equal(aboutNow({ ...o, offers }).why, '3 more trades and it writes your rules', 'it’s learning from your own already')
  assert.equal(aboutNow({ ...o, readiness: learning(0, 'practised'), offers }).why, '6 of 10 practice trades', 'you gave it one')
  assert.equal(aboutNow({ ...o, readiness: null, offers }).why, '5 more trades and it writes your rules', 'what it has isn’t known')
  // Your account and your trades come one after the other. In between nothing is said, so its words come once.
  assert.deepEqual(aboutNow({ ...o, wait: true }), { title: 'Your agent' })
  // Your money is here and your trades aren't yet: it doesn't count what it hasn't read.
  assert.deepEqual(aboutNow({ ...o, readiness: null, unread: true }), { title: 'Your agent' })
  assert.equal(aboutNow({ ...o, readiness: null, unread: true, ready: ready({ state: 'trading', mode: 'Trading' }) }).why, 'It trades on its own', 'your account says so itself')
  assert.equal(aboutNow({ ...o, ready: ready({ state: 'trading', mode: 'Trading', asks: true }) }).why, 'It asks you before each trade')
  // Set to trade isn't the same as trading: its day may have ended, or there's nothing to trade with.
  const trading = ready({ state: 'trading', mode: 'Trading' })
  assert.equal(aboutNow({ ...o, ready: trading, ended: true }).why, 'Its day ended at its loss limit. It trades again at 00:00 UTC')
  assert.equal(aboutNow({ ...o, ready: trading, ended: true, empty: true }).why, 'There’s no USDC for it to trade with')
  assert.equal(aboutNow({ ...o, ready: trading, empty: true, stranger: true }).why, 'There’s no USDC for it to trade with', 'also over a practice day')
  assert.equal(aboutNow({ ...o, empty: true }).why, '3 more trades and it writes your rules', 'while it learns that says nothing about it')
  const news = { kind: 'closed', by: 'agent', trade: { id: 7 }, more: 0, words: 'Its SOL long closed at its target, +$1.24' } as never
  assert.deepEqual(aboutNow({ ...o, news }), { title: 'Learning', why: 'Its SOL long closed at its target, +$1.24', href: 'agent7', news: true })
})

test('beside the ring with nothing going on: its practice trade here, and else what it waits for', () => {
  const o = { ready: ready(), readiness: learning(9, 'practised'), news: null, stranger: false, address }
  const practice = { side: 'long' as const, symbol: 'SOL', pnl: 0.42 }
  const waits = 'It waits for a close over 62.41'
  assert.deepEqual(aboutNow({ ...o, practice, waits }), { title: 'It bought SOL', made: 0.42, why: 'in practice money' })
  assert.equal(aboutNow({ ...o, practice: { ...practice, side: 'short' } }).title, 'It shorted SOL')
  assert.deepEqual(aboutNow({ ...o, waits }), { title: 'Learning', why: waits })
  // It's being worked out: nothing is said that changes a moment later.
  assert.deepEqual(aboutNow({ ...o, soon: true }), { title: 'Learning' })
  assert.equal(aboutNow({ ...o, waits: null }).why, '6 of 10 practice trades')
  const trading = ready({ state: 'trading', mode: 'Trading' })
  assert.equal(aboutNow({ ...o, ready: trading, waits }).why, waits)
  assert.equal(aboutNow({ ...o, ready: trading, waits, ended: true }).why, 'Its day ended at its loss limit. It trades again at 00:00 UTC')
  // What you just answered, and what just closed, still come before what it waits for.
  assert.equal(aboutNow({ ...o, practice, said: { id: null, why: 'It leaves SOL alone' } }).why, 'It leaves SOL alone')
  const news = { kind: 'closed', by: 'agent', trade: { id: 7 }, more: 0, words: 'Its SOL long closed at its target, +$1.24' } as never
  assert.equal(aboutNow({ ...o, news, waits }).why, 'Its SOL long closed at its target, +$1.24')
  assert.equal(aboutNow({ ...o, news, practice }).title, 'It bought SOL', 'this one is on the chart you’re looking at')
})

test('beside the ring with an order: your own trades, a rule of yours, then its rules', () => {
  const o = { side: 'long' as const, symbol: 'SOL', check: null, lastLoss: null, strategy: null, read: null, address: (id: number) => `/y${id}` }
  assert.deepEqual(aboutOrder(o), { title: 'Your agent', why: 'It learns from this one' })
  const check: Check = { kind: 'after-loss', key: 'after-loss', line: 'Your last trade lost $0.40, 12 minutes ago. Your 3 trades like that lost $1.20.', ruler: null, rule: null, watch: { id: 12, n: 3 }, like: { n: 3, pnl: -1.2 } } as never
  assert.deepEqual(aboutOrder({ ...o, check }), { title: 'Right after a loss', why: 'Your 3 trades like that lost $1.20', watch: { href: '/y12', words: 'Watch one' }, wait: 'after-loss' })
  assert.deepEqual(aboutOrder({ ...o, check: { ...check, like: null, watch: null }, lastLoss: 0.4 }), { title: 'Right after a loss', why: 'Your last trade lost $0.40', watch: undefined, wait: 'after-loss' })
  const s = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 50 }], sides: ['long', 'short'], withTrendOnly: true, entry: 'reversal', rsi: 32, maxMove1h: 0.03 } as unknown as Strategy
  const read = { price: PRICE, trend: 'up', move1h: 0, rsi15m: 43, support: 56.6, resistance: 58.1, last: { c: PRICE, up: true, rsi: 43, rsiWas: 41 } } as unknown as MarketRead
  assert.deepEqual(aboutOrder({ ...o, strategy: s, read }), { title: 'It would wait', why: 'RSI is 43, your rule is under 32' })
  assert.deepEqual(aboutOrder({ ...o, strategy: s, read: { ...read, last: { c: PRICE, up: true, rsi: 34, rsiWas: 29 } } as MarketRead }), { title: 'Your rules say yes', why: 'RSI turned up' })
  assert.equal(aboutOrder({ ...o, strategy: { ...s, sides: ['short'] } as Strategy, read }).why, 'Your rules only go short')
  // It's in one here itself: its rules' moment has passed by then, and "it would wait" would be wrong.
  const practice = { side: 'long' as const, pnl: 0.42 }
  assert.deepEqual(aboutOrder({ ...o, strategy: s, read, practice }), { title: 'It’s in too', made: 0.42, why: 'in practice money' })
  assert.equal(aboutOrder({ ...o, side: 'short', strategy: s, read, practice }).title, 'It’s long here')
  assert.equal(aboutOrder({ ...o, strategy: s, read, practice, check }).title, 'Right after a loss', 'your own habits come first')
})

test('while a trade is open, and when it asks', () => {
  assert.deepEqual(aboutOpen(null), { title: 'It’s watching', why: 'It learns when this closes' })
  assert.deepEqual(aboutOpen({ pnl: 1.03, real: false }), { title: 'It’s in too', made: 1.03, why: 'on its practice trade' })
  const p = { id: 4, side: 'short' as const, symbol: 'SOL', why: 'SOL came back to 57.61 and turned. The trend is down on the hour.', expiresAt: 1_000 + 38 * 60 }
  assert.deepEqual(aboutAsk(p, 1_000), { title: 'It wants to short SOL', why: 'SOL came back to 57.61 and turned', more: 'The trend is down on the hour', rule: undefined, left: '38 min left', asks: 'now' })
  // By the second in its last minute, so it's never gone without having said so.
  assert.deepEqual([61, 60, 30, 1, 0.4].map(s => aboutAsk(p, p.expiresAt - s).left), ['2 min left', '60 s left', '30 s left', '1 s left', '1 s left'])
  assert.equal(aboutAsk(p, p.expiresAt).left, 'It’s over')
  // What else waits for an answer, after this one.
  const left = (...others: string[]) => aboutAsk(p, 1_000, { others }).left
  assert.deepEqual([left('ETH'), left('ETH', 'BTC'), left('ETH', 'BTC', 'HYPE')], ['38 min left. ETH waits too', '38 min left. ETH and BTC wait too', '38 min left. 3 more wait'])
  // On another market: from the words, from its own open trade, and from a trade of yours that has just closed.
  const there = { href: '/trade?m=pac-SOL', market: 'pac-SOL' }
  const there1 = { ...p, marketId: 'pac-SOL' }
  assert.deepEqual(aboutElsewhere(there1, 1_000), { title: 'It wants to short SOL', why: 'On another market', left: '38 min left', ...there })
  assert.equal(aboutElsewhere(there1, 1_000, ['BTC']).left, '38 min left. BTC waits too')
  assert.deepEqual(askWaits(there1, p.expiresAt - 9), { words: 'It wants to short SOL, 9 s left', ...there })
  const its = { side: 'long' as const, symbol: 'ETH', entry: 2_310.4, ago: '3 min ago', why: 'RSI turned up.' }
  assert.deepEqual(aboutIts({ ...its, asks: there1 }), { title: 'It bought ETH', why: 'At 2,310.4, 3 min ago', more: 'RSI turned up', watch: { words: 'It wants to short SOL', ...there } })
  assert.equal(aboutIts(its).watch, undefined)
  // What it says back: about this question while it stands, and once it's settled, where its state was.
  const asked = { ...p, marginUsd: 20, leverage: 3 } as Proposal
  const smaller = backOf('smaller', asked, { proposal: null, rule: { text: '$12 a trade.' } as CoachRule })
  assert.deepEqual(smaller, { id: 4, why: '$12 a trade, from now on', more: 'It had asked for $20' })
  assert.equal(aboutAsk(p, 1_000, { said: smaller }).why, '$12 a trade, from now on')
  assert.equal(aboutAsk({ ...p, id: 5 }, 1_000, { said: smaller }).why, 'SOL came back to 57.61 and turned')
  // Once you've said yes, what you decided by isn't seen any more, and it keeps its place: nothing moves under your finger.
  const both = { rule: 'Your rule, from you: $20 a trade.' }
  assert.deepEqual(aboutAsk({ ...p, ...both }, 1_000, { going: true, others: ['ETH'] }), { ...aboutAsk({ ...p, ...both }, 1_000, { others: ['ETH'] }), asks: 'said' })
  // Opened again after that: its reason is back, and what it had asked for is still said.
  const after = { ...asked, marginUsd: 12, was: { marginUsd: 20, leverage: 3 } }
  assert.equal(aboutAsk(after, 1_000).more, 'It had asked for $20. The trend is down on the hour')
  assert.equal(aboutAsk({ ...after, marginUsd: 20, leverage: 2 }, 1_000).more, 'It had asked for 3×. The trend is down on the hour')
  assert.deepEqual(backOf('skip', asked, { proposal: null, rule: null }), { id: null, why: 'You said no. It won’t ask about SOL for an hour' })
})

test('the rule of yours its question keeps: whose it is, what it says, and the way to it', () => {
  const p = { id: 4, side: 'long' as const, symbol: 'SOL', why: 'It held.', expiresAt: 2_000 }
  const made = (key: string, text: string, value: number | null, source: CoachRule['source'], fromTrade: number | null = null) => ({ key, text, value, source, fromTrade, why: '', at: 1, active: true })
  const t = { id: 0, side: 'long' as const, leverage: 3, margin: 20, size: 60, entry: 100, stop: 98, target: 104, pnl: null, fees: 0.08, opened_at: 1, closed_at: null, context: { atLevel: true, withTrend: true } }
  // In the server's own sentence for each of the three it can come from.
  const words = (rules: ReturnType<typeof made>[]) => aboutAsk({ ...p, rule: callRule(rules, t) }, 1_000, { rules }).rule
  const lesson = made('level', 'Go in at a level price has respected.', null, 'lesson', 3)
  const yours = made('size', '$20 a trade.', 20, 'correction')
  const found = made('leverage', '3× at most.', 3, 'trades')
  assert.deepEqual(words([found, yours, lesson]), { words: 'Your rule from trade 3', text: 'go in at a level price has respected', href: '/agent/rules?rule=own-level' })
  assert.deepEqual(words([found, yours]), { words: 'Your own rule', text: '$20 a trade', href: '/agent/rules?rule=own-size' })
  assert.deepEqual(words([found]), { words: 'A rule from your trades', text: '3× at most', href: '/agent/rules' })
  assert.equal(words([]), undefined)
  // One that isn't in the list any more still says what it was.
  assert.equal(aboutAsk({ ...p, rule: 'Your rule, from you: $20 a trade.' }, 1_000).rule?.href, '/agent/rules')
  // Just made by your answer, it's said once.
  const said = { id: 4, why: '$20 a trade, from now on' }
  assert.equal(aboutAsk({ ...p, rule: 'Your rule, from you: $20 a trade.' }, 1_000, { said, rules: [yours] }).rule, undefined)
  assert.equal(aboutAsk({ ...p, rule: 'Your rule, from trade 3: go in at a level price has respected.' }, 1_000, { said, rules: [lesson] }).rule?.words, 'Your rule from trade 3')
})

test('your marks as it reads them are the server’s own', async () => {
  const { yourLevels } = await import('../lib/agent/marks')
  const sec = 1_766_500_000
  const marks = [
    { id: 1, symbol: 'SOL', kind: 'level', price: 57.1, price2: null, t1: null, t2: null, text: null, at: 0 },
    { id: 2, symbol: 'SOL', kind: 'zone', price: 58, price2: 58.4, t1: null, t2: null, text: null, at: 0 },
    { id: 3, symbol: 'SOL', kind: 'trend', price: 55, price2: 56, t1: sec - 7_200, t2: sec - 3_600, text: null, at: 0 },
    { id: 4, symbol: 'SOL', kind: 'note', price: 60, price2: null, t1: sec, t2: null, text: 'Sold off', at: 0 },
    { id: 5, symbol: 'SOL', kind: 'fib', price: 50, price2: 60, t1: sec - 7_200, t2: sec - 3_600, text: null, at: 0 },
  ] as never[]
  for (const price of [57.66, 58.2, 59]) {
    const theirs = yourLevels(marks, price, sec).map(l => [l.kind, l.price])
    assert.deepEqual(yoursNow(marks, price, sec).map(l => [l.kind, l.price]), theirs, `at ${price}`)
  }
  // Every line of a Fib can hold a stop or a target.
  assert.deepEqual(markPrices(marks, sec).map(p => Number(p.toFixed(6))), [57.1, 58, 58.4, 57, 60, 57.64, 56.18, 55, 53.82, 52.14, 50])
})

test('a line of an open trade: wherever the chart lets it go, the server lets it stand', () => {
  let x = 5
  const next = () => (x = (x * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648
  let far = 0
  for (let i = 0; i < 4_000; i++) {
    const side = next() < 0.5 ? 'long' : 'short'
    const d = side === 'long' ? 1 : -1
    const lev = 1 + Math.floor(next() * 5)
    const price = PRICE * (1 + d * (next() * 0.06 - 0.03))
    const equity = [10, 25, 300][Math.floor(next() * 3)]
    const amount = (equity * (0.1 + next() * 0.5) * lev) / PRICE
    const fee = 0.0007
    const t: Trade = { side, entry: PRICE, amount, stop: next() < 0.15 ? null : PRICE * (1 - d * (0.004 + next() * 0.03)), target: null, liq: liquidationPrice(PRICE, side, lev, 50) }
    if (t.stop != null && d * (price - t.stop) <= price * 0.003) continue
    const b = boundsFor(t, price, { equity, mine: MY_DEFAULTS, fee })
    const note = JSON.stringify({ t, price, equity, b })
    assert.ok(b.stop[0] <= b.stop[1] && b.target[0] < b.target[1], note)
    const open = { side, entry: PRICE, amount, price, liquidation: t.liq } as const
    for (const k of [0, 0.01, 0.5, 0.99, 1]) {
      const to = Number(lineOnTick(side, 'stop', b.stop[0] + (b.stop[1] - b.stop[0]) * k, SOL.tick))
      // Where it stands already is always allowed, wherever that is.
      if (t.stop != null && Math.abs(to - t.stop) <= 0.011) continue
      assert.equal(lineProblem(open, 'stop', to), null, `${k} ${note}`)
      // Further away, it stays inside your limit. Closer is always fine, also for a stop that's past it already.
      if (!isCloser(side, t.stop, to)) assert.ok(losesAt(open, to, fee) <= riskCapUsd(equity, MY_DEFAULTS) + 0.005 + amount * SOL.tick, `${k} ${to} ${losesAt(open, to, fee)} ${note}`)
      far++
      const up = Number(lineOnTick(side, 'target', b.target[0] + (b.target[1] - b.target[0]) * k, SOL.tick))
      assert.equal(lineProblem(open, 'target', up), null, `target ${k} ${note}`)
    }
  }
  assert.ok(far > 8_000, `${far}`)
})

test('an open trade’s one number has both fees in it, and its stop says what’s lost or kept', () => {
  const t = { side: 'long', entry: 57, amount: 1.05 } as const
  assert.ok(Math.abs(makesAt(t, 58, 0.0007) - (1.05 - 1.05 * 115 * 0.0007)) < 1e-9)
  assert.ok('loses' in atStop(t, 56, 0.0007))
  const kept = atStop(t, 57.9, 0.0007)
  assert.ok('keeps' in kept && kept.keeps > 0.5 && kept.keeps < 0.95)
  assert.ok(makesAt({ side: 'short', entry: 57, amount: 1 }, 56, 0.0007) > 0.9)
  assert.equal(START.amount, 20)
})

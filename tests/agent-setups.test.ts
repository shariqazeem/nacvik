import assert from 'node:assert/strict'
import { test } from 'node:test'
import { actOf, captionOf, chartKeyOf, choiceOf, choicesOf, doingOf, drawnOn, factsOf, hereOf, keyOf, marketOf, nameOf, NOBODYS, paceOf, waysOf, whenOf, whereOf, type Did, type FromChart, type Yours } from '../components/screens/agent/setups'
import { chartBy, chartSetup, type ChartKey } from '../lib/agent/chartsetup'
import { SETUPS, type SetupTrade, type SetupView, type Thin } from '../lib/agent/setups'

/** What the page says of each setup, and what its button does (components/screens/agent/setups.ts). */

const trade = (symbol: string, pnl: number, at = 1_000): SetupTrade => ({ symbol, side: 'long', at, entry: 100, stop: 98.5, target: 104, exitAt: at + 600, exit: 101, how: 'target', pnl })
const did = (list: SetupTrade[], more: Partial<Did> = {}): Did => ({
  trades: list.length,
  wins: list.filter(t => t.pnl! > 0).length,
  pnl: Math.round(list.reduce((s, t) => s + t.pnl!, 0) * 100) / 100,
  days: 30,
  markets: ['BTC', 'SOL', 'ETH'],
  marginUsd: 25,
  leverage: 3,
  list,
  ...more,
})
const thin: Thin = [1, 0, 1_000, 100, 98.5, 104, 1_600, 101, 1, 1.2]
const views: SetupView[] = SETUPS.map((s, i) => ({ key: s.key, at: 1, run: i ? null : { trades: 1, wins: 1, pnl: 1.2, worstDay: 0, days: 30, markets: ['BTC', 'SOL'], from: 0, to: 1, marginUsd: 25, leverage: 3, list: [thin] } }))
const yours = (o: Partial<Yours> = {}): Yours => ({ ...NOBODYS, ...o })
const keys = (o?: Partial<Yours>) => choicesOf(views, false, yours(o)).map(c => c.key)
const its = SETUPS.map(s => s.key)

test('the ones it comes with stand in their fixed order, whatever they made; yours come first once they say something', () => {
  assert.deepEqual(keys(), [...its, 'words', 'trades'])
  assert.deepEqual(keys({ words: { text: 'Buy SOL.', did: null, stands: 'trying' } }), ['words', ...its, 'trades'])
  assert.deepEqual(keys({ trades: { have: 9, held: false, reading: false, says: null, did: null, stands: 'trying' } }), ['trades', ...its, 'words'])
  assert.deepEqual(keys({ theirs: { name: 'Sam', says: null, did: null, stands: 'trying' } }), ['theirs', ...its, 'words', 'trades'])
})

test('one from your chart stands first, says what it did like the others, and is the one it goes by when it is', () => {
  const key = 'ema9x21-1h-WIF' as ChartKey
  const said = chartSetup(chartBy(key)!)
  const from = (o: Partial<FromChart> = {}): FromChart => ({ key, view: null, stands: 'trying', ...o })
  const at = (charts: FromChart[], o: Partial<Yours> = {}) => choicesOf(views, false, yours(o), charts)
  assert.deepEqual(at([from()], { words: { text: 'Buy SOL.', did: null, stands: 'trying' } }).map(c => c.key), [key, 'words', ...its, 'trades'])
  // On the way, not to be had, and there.
  const [on] = at([from()])
  assert.deepEqual([on.name, on.says, on.words, on.stands, on.did, on.on, captionOf(on, 'WIF')], ['9/21 EMA cross', said.says, said.words, 'trying', null, false, 'Working out the trades it would have made.'])
  assert.equal(captionOf(at([from({ stands: 'failed' })])[0], 'WIF'), 'Its last 30 days didn’t load. Trying again.')
  const view: SetupView = { ...views[0], key, run: { ...views[0].run!, markets: ['SOL', 'WIF'] } }
  const [there] = at([from({ view })])
  assert.deepEqual([there.stands, there.did!.pnl, whenOf(there)], ['here', 1.2, '30 days'])
  // The one it goes by: with its rules as they are now, and first of two.
  const mine = did([trade('WIF', -2)])
  const two = at([from({ view }), from({ key: 'rsi14-1h-SOL' })], { on: key, now: { did: mine, stands: 'here' } })
  assert.deepEqual([two.slice(0, 3).map(c => c.key), two[0].on, two[0].did, choiceOf(two, null).key], [[key, 'rsi14-1h-SOL', 'breakout'], true, mine, key])
  assert.deepEqual([choiceOf(two, 'rsi14-1h-SOL').key, choiceOf(at([]), key).key], ['rsi14-1h-SOL', 'breakout'])
  // Its key is one only when it can be read; its name stands wherever the app names what it goes by.
  assert.deepEqual([chartKeyOf(key), chartKeyOf('dip'), chartKeyOf('ema21x9-1h-WIF'), chartKeyOf(null)], [key, null, null, null])
  assert.deepEqual([nameOf(key), doingOf('Learning', key), keyOf({ whose: 'words', setup: key })], ['9/21 EMA cross', 'Practises 9/21 EMA cross', key])
})

test('one from your chart comes twice: on its own pair, which is what you tapped, and on any pair; without what stood beside it, once more', () => {
  const [any, only] = ['ema9x21-1h-SOL', 'ema9x21-1h-SOL-only'] as ChartKey[]
  assert.deepEqual([waysOf(any), waysOf(only), waysOf(null)], [[only, any], [only, any], []])
  const more = ['ema9x21~rsi14-1h-SOL', 'ema9x21~rsi14-1h-SOL-only'] as ChartKey[]
  for (const k of more) assert.deepEqual(waysOf(k), [more[1], only, more[0]])
  assert.deepEqual([only, any, 'dip', 'words'].map(whereOf), ['SOL', 'any pair', null, null])
  const all = choicesOf(views, false, NOBODYS, waysOf(any).map((key): FromChart => ({ key, view: null, stands: 'trying' })))
  assert.deepEqual(all.slice(0, 3).map(c => c.key), [only, any, 'breakout'])
  assert.deepEqual([choiceOf(all, only).words.slice(-9), choiceOf(all, any).words.slice(-20)], ['Only SOL.', 'Any pair, SOL first.'])
  // On one pair the sum stands beside its name already.
  const c = { did: did([trade('SOL', 1.5), trade('SOL', -0.8)], { markets: ['SOL'] }), stands: 'here' as const }
  assert.equal(captionOf(c, 'SOL'), 'Every thread is one of its 2 trades on SOL.')
  assert.equal(captionOf({ ...c, did: did([trade('SOL', 1.5)], { markets: ['SOL'] }) }, 'SOL'), 'The thread is its one trade on SOL.')
})

test('it opens on the one asked for, on the one your agent goes by, or on the first', () => {
  const all = choicesOf(views, false, yours({ on: 'turn' }))
  assert.equal(choiceOf(all, 'level').key, 'level')
  assert.equal(choiceOf(all, null).key, 'turn')
  assert.equal(choiceOf(all, 'to the moon').key, 'turn')
  assert.equal(choiceOf(choicesOf(views, false, NOBODYS), null).key, 'breakout')
})

test('what a setup did: here, being worked out, or not to be had', () => {
  const [a, b] = choicesOf(views, false, NOBODYS)
  assert.deepEqual([a.stands, a.did!.list[0].symbol, a.did!.pnl, whenOf(a)], ['here', 'SOL', 1.2, '30 days'])
  assert.deepEqual([b.stands, b.did, whenOf(b), captionOf(b, 'SOL')], ['trying', null, 'the last 30 days, in a moment', 'Working out the trades it would have made.'])
  assert.equal(captionOf(choicesOf(undefined, true, NOBODYS)[0], 'SOL'), 'Its last 30 days didn’t load. Trying again.')
})

test('the one it goes by shows what it did with your own rules over it', () => {
  const mine = did([trade('SOL', -2)])
  const at = (o: Partial<Yours>) => choicesOf(views, false, yours(o)).find(c => c.key === 'breakout')!
  assert.deepEqual([at({ on: 'breakout', now: { did: mine, stands: 'here' } }).did, at({ on: 'breakout', now: { did: mine, stands: 'here' } }).on], [mine, true])
  // Until that's there, everybody's own result stands.
  assert.equal(at({ on: 'breakout', now: { did: null, stands: 'trying' } }).did!.pnl, 1.2)
  assert.equal(at({ on: 'dip', now: { did: mine, stands: 'here' } }).did!.pnl, 1.2)
})

test('from your own trades: how many it still needs, or what it wrote from them', () => {
  const at = (o: Partial<Yours['trades']>) => choicesOf(views, false, yours({ trades: { ...NOBODYS.trades, ...o } })).find(c => c.key === 'trades')!
  assert.deepEqual([at({}).note, at({ have: 2 }).note, at({ have: 2 }).stands], ['0 of 5', '2 of 5', 'none'])
  assert.match(at({ have: 2 }).words, /^After five real trades/)
  assert.equal(at({ reading: true }).words, 'It’s reading your past trades.')
  assert.equal(at({ have: 1, held: true }).words, 'It learns when your trade closes.')
  const written = at({ have: 6, says: 'Shorts with the trend.', stands: 'here', did: did([trade('SOL', 3)]) })
  assert.deepEqual([written.words, written.note, written.stands], ['Shorts with the trend.', null, 'here'])
})

test('the picture: the market you tapped, the one you’re on, SOL, or where it traded most', () => {
  const d = did([trade('BTC', 1), trade('BTC', 1), trade('ETH', -1)])
  assert.equal(marketOf(d, 'SOL', 'ETH'), 'SOL')
  assert.equal(marketOf(d, null, 'ETH'), 'ETH')
  assert.equal(marketOf(d, null, 'SOL'), 'BTC')
  assert.equal(marketOf(d, 'WIF', 'WIF'), 'BTC')
  assert.equal(marketOf(did([trade('SOL', 1), trade('BTC', 1), trade('BTC', 1)]), null, 'WIF'), 'SOL')
  assert.equal(marketOf(did([]), null, 'WIF'), 'BTC')
  assert.equal(marketOf(null, null, 'WIF'), 'WIF')
  // Oldest first, and only that market's.
  const drawn = drawnOn(did([trade('SOL', 1, 3_000), trade('BTC', 1, 2_000), trade('SOL', -1, 1_000)]), 'SOL')
  assert.deepEqual(drawn.map(t => t.made), [-1, 1])
  assert.deepEqual(drawnOn(null, 'SOL'), [])
})

test('its words: what the picture is, and what it came to', () => {
  const d = did([trade('SOL', 1.5), trade('SOL', -0.8), trade('BTC', -2)])
  const c = { did: d, stands: 'here' as const }
  assert.equal(captionOf(c, 'SOL'), 'Every thread is one of its 2 trades on SOL, +$0.70 together.')
  assert.equal(captionOf(c, 'BTC'), 'The thread is its one trade on BTC, −$2.00.')
  assert.equal(captionOf(c, 'ETH'), 'It found no trade like these on ETH.')
  assert.equal(captionOf({ ...c, did: did([]) }, 'SOL'), 'It found no trade like these on BTC, SOL and ETH in the last 30 days.')
  assert.equal(captionOf({ ...c, did: did([], { markets: ['SOL'], held: 'Without volume it would have found 7.' }) }, 'SOL'), 'It found no trade like these on SOL in the last 30 days. Without volume it would have found 7.')
  assert.equal(factsOf(d), '3 trades of $25 at 3×, 1 won, after fees. Too few to tell from luck.')
  assert.equal(factsOf(d, true), '3 trades of $25 at 3×, 1 won. Too few to tell from luck.')
  assert.equal(factsOf({ ...d, trades: 10 }, true), '10 trades of $25 at 3×, 1 won.')
  assert.equal(factsOf(did([])), null)
  assert.equal(whenOf({ did: did([]), stands: 'here' }), 'no trades in 30 days')
  // On a phone: how much of it is on this market, unless that's all of it.
  assert.deepEqual([hereOf(d, 'SOL'), hereOf(d, 'ETH'), hereOf(did([trade('SOL', 1)]), 'SOL'), hereOf(null, 'SOL')], ['2 of them on SOL, +$0.70.', 'None on ETH.', null, null])
})

test('the button: what it does, and what it takes away from you is asked once more', () => {
  const [a, , , , , words, trades] = choicesOf(views, false, NOBODYS)
  const o = { account: true, its: 'Learning' as const, testing: false, closed: 0, practised: 0 }
  const nothing = { ...a, did: null, stands: 'trying' as const }
  assert.deepEqual(actOf(nothing, { ...o, account: false }), { does: 'connect', under: 'Then your agent practises this' })
  assert.deepEqual(actOf(nothing, o), { does: 'give', under: 'With practice money, on live prices', sure: null })
  // How long its ten practice trades take, at the pace of those 30 days: said before you pick it.
  const often = { ...a, did: did(Array.from({ length: 17 }, () => trade('SOL', 1))) }
  assert.deepEqual([actOf(often, { ...o, account: false }), actOf(often, o)], [
    { does: 'connect', under: 'Then it practises this, 18 days or more' },
    { does: 'give', under: 'Practice money first, 18 days or more', sure: null },
  ])
  const many = (n: number) => paceOf(did(Array.from({ length: n }, () => trade('SOL', 1))))
  assert.deepEqual([0, 1, 3, 4, 77, 299, 300, 900].map(many), [null, 'for months: it trades rarely', 'for months: it trades rarely', '75 days or more', '4 days or more', '2 days or more', '1 day or more', '1 day or more'])
  assert.deepEqual(actOf(a, { ...o, its: 'Trading' }), { does: 'give', under: 'It stops trading your money until it’s ready on this', sure: 'Practise this, and stop trading' })
  assert.deepEqual(actOf(a, { ...o, testing: true }), { does: 'give', under: 'Its live test ends', sure: 'Practise this, and end the test' })
  assert.deepEqual(actOf(a, { ...o, its: 'Ready' }), { does: 'give', under: 'It’s ready on another one. On this it starts again', sure: 'Practise this, and start again' })
  assert.deepEqual(actOf({ ...a, on: true }, o), { does: 'go', to: '/agent', words: 'See how it’s doing' })
  // Nothing to give yet: where to get it, with a wallet or without one.
  for (const account of [true, false]) {
    assert.deepEqual(actOf(words, { ...o, account }), { does: 'go', to: '/agent/words', words: 'Type your setup' })
    assert.deepEqual(actOf(trades, { ...o, account }), { does: 'go', to: '/trade', words: 'Make your first trade' })
  }
  // Its past 30 days have to be no loss before it can use your money (lib/agent/readiness.ts): said before you pick it.
  const lost = { ...a, did: did(Array.from({ length: 6 }, () => trade('SOL', -1))) }
  assert.deepEqual(actOf(lost, o), { does: 'give', under: 'Practice money only, while these 30 days are a loss', sure: null })
  assert.equal((actOf(lost, { ...o, account: false }) as { under: string }).under, 'Then your agent practises this')
  assert.equal((actOf({ ...a, did: did([trade('SOL', -1)]) }, o) as { under: string }).under, 'Practice money first, for months: it trades rarely')
  // Practice trades already behind it count for nothing on another one. What a losing one can never do is said before that.
  assert.deepEqual([1, 12].map(practised => (actOf(a, { ...o, practised }) as { under: string }).under), ['Its practice starts again, after 1 trade', 'Its practice starts again, after 12 trades'])
  assert.equal((actOf(lost, { ...o, practised: 12 }) as { under: string }).under, 'Practice money only, while these 30 days are a loss')
})

test('what it goes by, by name, and by the ring what it does with it', () => {
  assert.deepEqual([keyOf({ whose: 'basics' }), keyOf({ whose: 'words' }), keyOf({ whose: 'words', setup: 'dip' }), keyOf({ whose: 'trades' }), keyOf({ whose: 'theirs' })], [null, 'words', 'dip', 'trades', 'theirs'])
  assert.deepEqual([nameOf(null), nameOf('dip'), nameOf('words'), nameOf('trades'), nameOf('theirs', 'Sam')], ['The basics', 'Dip in a trend', 'Your own words', 'From your trades', 'Sam’s'])
  assert.deepEqual([doingOf('Learning', null), doingOf('Learning', 'dip'), doingOf('Ready', 'trades'), doingOf('Trading', 'words'), doingOf('Learning', 'theirs', 'Sam')], ['Pick how it trades', 'Practises Dip in a trend', 'Ready on your own setup', 'Trades your own words', 'Practises Sam’s setup'])
})

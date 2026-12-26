import assert from 'node:assert/strict'
import test from 'node:test'
import { inOrder, sorted } from '../components/screens/markets/sort'
import { find, fundingWords, kindsOf, nameOf, noteOf, usualFunding } from '../components/screens/trade/find'
import type { Market } from '../lib/markets/types'

const m = (symbol: string, name: string, category: Market['category'], volume24h: number, o: Partial<Market> = {}): Market => ({ id: `pac-${symbol}`, kind: 'perp', symbol, name, category, maxLeverage: 20, price: 1, change24h: 0, volume24h, funding: 0.0000125, ...o })
const ALL = [m('WLD', 'Worldcoin', 'crypto', 40), m('SOL', 'Solana', 'crypto', 900), m('BTC', 'Bitcoin', 'crypto', 5000), m('WIF', 'dogwifhat', 'meme', 60), m('DOGE', 'Dogecoin', 'meme', 90), m('TSLA', 'Tesla', 'stock', 70), m('SP500', 'S&P 500', 'index', 30), m('SOLV', 'Solv Protocol', 'crypto', 3), m('GOLD', 'Gold', 'commodity', 20, { funding: 0.0005 }), m('TOK', 'Some token', 'crypto', 99_999, { kind: 'token' })]
const names = (xs: Market[]) => xs.map(x => x.symbol)

test('every market that can be traded, the one traded most first', () => {
  assert.deepEqual(names(find(ALL, 'all', '')), ['BTC', 'SOL', 'DOGE', 'TSLA', 'WIF', 'WLD', 'SP500', 'GOLD', 'SOLV'])
  assert.deepEqual(names(find(ALL, 'meme', '')), ['DOGE', 'WIF'])
  assert.deepEqual(names(find(ALL, 'fx', '')), [])
})

test('typing looks through all of them, whatever kind was chosen', () => {
  assert.deepEqual(names(find(ALL, 'stock', 'sol')), ['SOL', 'SOLV'], 'its own symbol comes first, then what begins with it')
  assert.deepEqual(names(find(ALL, 'all', ' Tesla ')), ['TSLA'])
  assert.deepEqual(names(find(ALL, 'all', 'coin')), ['BTC', 'DOGE', 'WLD'], 'inside a name, by how much it’s traded')
  assert.deepEqual(names(find(ALL, 'all', 'protocol')), ['SOLV'])
  assert.deepEqual(names(find(ALL, 'all', 's&p')), ['SP500'])
  assert.deepEqual(names(find(ALL, 'all', 'w')), ['WIF', 'WLD'], 'one letter only begins a word')
  assert.deepEqual(names(find(ALL, 'all', 'some token')), [], 'no perp, no row')
  assert.deepEqual(names(find(ALL, 'all', 'zzz')), [])
})

test('only the kinds that have a market in them', () => {
  assert.deepEqual(kindsOf(ALL).map(([k]) => k), ['all', 'crypto', 'meme', 'stock', 'commodity', 'index'])
})

test('funding is said where it isn’t what most markets have', () => {
  assert.equal(usualFunding(ALL), 0.0000125)
  assert.equal(usualFunding([]), null)
  assert.equal(fundingWords(0.0000125), 'Longs pay 0.0013%')
  assert.equal(fundingWords(-0.0005), 'Shorts pay 0.05%')
  assert.equal(fundingWords(0.0012), 'Longs pay 0.12%')
  assert.equal(fundingWords(0), 'Nobody pays')
})

test('a name that only says the symbol again isn’t one', () => {
  const of = (symbol: string, name: string) => nameOf(m(symbol, name, 'stock', 1))
  assert.deepEqual([of('SAMSUNG', 'Samsung'), of('SKHYNIX', 'SK hynix'), of('XRP', 'XRP'), of('SP500', 'S&P 500')], [null, null, null, null])
  assert.deepEqual([of('SOL', 'Solana'), of('SOLV', 'Solv Protocol'), of('ZEC', 'Zcash')], ['Solana', 'Solv Protocol', 'Zcash'])
})

test('beside its symbol: its name while you search, and what holding it costs where that’s unusual', () => {
  const of = (symbol: string, typed: string) => noteOf(ALL.find(x => x.symbol === symbol)!, typed, usualFunding(ALL))
  assert.deepEqual(of('WIF', 'do'), ['dogwifhat'])
  assert.deepEqual(of('GOLD', 'go'), [], 'the same word twice says nothing')
  assert.deepEqual(of('SP500', '500'), [])
  assert.deepEqual(of('WIF', ' '), [])
  assert.deepEqual(of('GOLD', ''), ['Longs pay', '0.05%'])
})

test('markets sort by any column, and what isn’t known comes last', () => {
  const m = (symbol: string, change24h: number | null, volume24h: number) => ({ id: symbol, symbol, change24h, volume24h, price: 1, maxLeverage: 10 }) as unknown as Market
  const list = [m('B', 0.02, 5), m('A', null, 9), m('C', -0.01, 1), m('D', 0.02, 7)]
  const by = (o: Parameters<typeof sorted>[1]) => sorted(list, o).map(x => x.symbol).join('')
  assert.equal(by({ by: 'day', down: true }), 'DBCA')
  assert.equal(by({ by: 'day', down: false }), 'CDBA')
  assert.equal(by({ by: 'volume', down: true }), 'ADBC')
  assert.equal(by({ by: 'name', down: false }), 'ABCD')
})

test('the market you name is the first, whatever the table is sorted by: Enter opens that one', () => {
  const m = (symbol: string, change24h: number, volume24h: number) => ({ id: symbol, symbol, change24h, volume24h, price: 1, maxLeverage: 10 }) as unknown as Market
  // What's found for "eth", the closest first: Ethena's name begins with it.
  const some = [m('ETH', 0.019, 130), m('ETHFI', 0.01, 2), m('ENA', 0.021, 148)]
  const by = (o: Parameters<typeof sorted>[1], typed: string) => inOrder(some, o, typed).map(x => x.symbol)
  assert.deepEqual(by({ by: 'volume', down: true }, 'eth'), ['ETH', 'ETHFI', 'ENA'])
  assert.deepEqual(by({ by: 'day', down: true }, 'eth'), ['ETH', 'ENA', 'ETHFI'])
  assert.deepEqual(by({ by: 'day', down: false }, ' Eth '), ['ETH', 'ETHFI', 'ENA'])
  assert.deepEqual(by({ by: 'day', down: true }, 'et'), ['ENA', 'ETH', 'ETHFI'])
  assert.deepEqual(by({ by: 'volume', down: true }, ''), ['ENA', 'ETH', 'ETHFI'])
})

import { test } from 'node:test'
import assert from 'node:assert/strict'

/**
 * Pacifica's live stream, with a stand-in WebSocket: nothing leaves this process. Prices arrive for every
 * market; an account's positions come as complete snapshots (an empty list is flat, an older snapshot never
 * replaces a newer one); fills arrive in the trade history's shape, PnL net of the fee; a closed connection
 * means callers ask the API again.
 */

process.env.PAC_STREAM = 'on'

type Sent = { method: string; params?: { source: string; account?: string } }
class FakeSocket {
  static all: FakeSocket[] = []
  readyState = 0
  sent: Sent[] = []
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  onclose: (() => void) | null = null
  constructor(readonly url: string) {
    FakeSocket.all.push(this)
  }
  send(s: string) {
    this.sent.push(JSON.parse(s))
  }
  close() {
    this.readyState = 3
    this.onclose?.()
  }
  open() {
    this.readyState = 1
    this.onopen?.()
  }
  push(m: unknown) {
    this.onmessage?.({ data: JSON.stringify(m) })
  }
}
;(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeSocket

const { streamPrices, watchAccount, streamAccount, noteOpened, needsOpened, onStreamFills } = await import('../lib/markets/pacstream')

test('prices: one connection subscribes to every market; nothing counts until it flows', () => {
  assert.equal(streamPrices(), null)
  const ws = FakeSocket.all.find(w => w.url.includes('pacifica'))!
  ws.open()
  assert.deepEqual(ws.sent[0], { method: 'subscribe', params: { source: 'prices' } })
  assert.equal(streamPrices(), null, 'open but no prices yet')
  const rows = Array.from({ length: 25 }, (_, i) => ({ symbol: i ? `X${i}` : 'SOL', mark: '60.97', mid: '60.96', oracle: '60.98', funding: '0.0000125', open_interest: '1', volume_24h: '2', yesterday_price: '56.14', timestamp: 1 }))
  ws.push({ channel: 'prices', data: rows })
  const m = streamPrices()!
  assert.equal(m.get('SOL')?.mark, 60.97)
  assert.equal(m.get('SOL')?.yesterday, 56.14)
  assert.equal(m.size, 25)
})

test('prices: a connection that goes quiet without closing, or never opens, is let go and a new one opens', () => {
  const realNow = Date.now
  const sock = () => FakeSocket.all.filter(w => w.url.includes('pacifica') && w.sent.some(s => s.params?.source === 'prices')).at(-1)!
  const rows = Array.from({ length: 25 }, (_, i) => ({ symbol: i ? `X${i}` : 'SOL', mark: '61', mid: '61', oracle: '61', funding: '0', open_interest: '1', volume_24h: '2', yesterday_price: '56', timestamp: 2 }))
  try {
    const first = sock()
    first.push({ channel: 'prices', data: rows })
    assert.equal(streamPrices()?.get('SOL')?.mark, 61)
    // Open, never closed, and nothing for 31 s: callers ask the API, and the socket is replaced.
    const t0 = realNow()
    Date.now = () => t0 + 31_000
    const before = FakeSocket.all.length
    assert.equal(streamPrices(), null)
    assert.equal(FakeSocket.all.length, before + 1, 'a new connection')
    assert.equal(first.readyState, 3, 'the quiet one is closed')
    // The new one is still opening 31 s later: let go too.
    const opening = FakeSocket.all.at(-1)!
    Date.now = () => t0 + 62_000
    assert.equal(streamPrices(), null)
    assert.equal(FakeSocket.all.length, before + 2)
    assert.equal(opening.readyState, 3)
    // This one opens and its prices flow: live again, and nothing else is replaced.
    const next = FakeSocket.all.at(-1)!
    next.open()
    next.push({ channel: 'prices', data: rows.map(r => ({ ...r, mark: '62' })) })
    assert.equal(streamPrices()?.get('SOL')?.mark, 62)
    assert.equal(FakeSocket.all.length, before + 2)
  } finally {
    Date.now = realNow
  }
})

test('an account: its own connection, three subscriptions, snapshots that replace, fills in the history’s shape', () => {
  const wallet = 'EsWeTestWallet1111111111111111111111111111'
  const fills: { wallet: string; f: unknown[] }[] = []
  onStreamFills((w, f) => fills.push({ wallet: w, f }))
  watchAccount(wallet)
  const ws = FakeSocket.all[FakeSocket.all.length - 1]
  assert.equal(streamAccount(wallet), null, 'not until it opens and sends its snapshot')
  ws.open()
  assert.deepEqual(
    ws.sent.map(s => s.params?.source),
    ['account_info', 'account_positions', 'account_trades'],
  )
  assert.ok(ws.sent.every(s => s.params?.account === wallet))
  assert.equal(streamAccount(wallet), null, 'still no snapshot')

  // Flat: an empty snapshot is a real answer.
  ws.push({ channel: 'account_positions', data: [], li: 100 })
  assert.deepEqual(streamAccount(wallet)?.positions, [])
  ws.push({ channel: 'account_info', data: { ae: '9.995158', as: '9.995158', aw: '9.995158', b: '9.995158', pc: 0, oc: 0, sc: 0, t: 5 } })
  assert.equal(streamAccount(wallet)?.info?.balance, '9.995158')

  // A long opens after the snapshot: it opened at its first message.
  ws.push({ channel: 'account_positions', data: [{ s: 'SOL', d: 'bid', a: '0.17', p: '60.59', m: '0', f: '0', i: false, l: '41.2', t: 1_796_598_000_000, I: 'p1', li: 101 }], li: 101 })
  const p = streamAccount(wallet)!.positions[0]
  assert.equal(p.symbol, 'SOL')
  assert.equal(p.side, 'bid')
  assert.equal(p.entry_price, '60.59')
  assert.equal(p.liquidation_price, '41.2')
  assert.equal(p.created_at, 1_796_598_000_000)

  // An older snapshot arriving late never brings back what's gone, nor hides what's open.
  ws.push({ channel: 'account_positions', data: [], li: 99 })
  assert.equal(streamAccount(wallet)!.positions.length, 1)

  // Funding moves the row's time: when it opened stays.
  ws.push({ channel: 'account_positions', data: [{ s: 'SOL', d: 'bid', a: '0.17', p: '60.59', m: '0', f: '-0.0001', i: false, l: '41.2', t: 1_796_598_600_000, I: 'p1', li: 102 }], li: 102 })
  assert.equal(streamAccount(wallet)!.positions[0].created_at, 1_796_598_000_000)

  // The close: its fill, PnL net of the fee as in the trade history, then the empty snapshot.
  ws.push({ channel: 'account_trades', data: [{ h: 80063441, i: 15498116340, I: null, u: wallet, s: 'SOL', p: '60.61', o: '60.59', a: '0.17', te: 'fulfill_taker', ts: 'close_long', tc: 'normal', f: '0.004121', n: '-0.000721', t: 1_796_598_700_000, li: 103, it: 0 }] })
  ws.push({ channel: 'account_positions', data: [], li: 104 })
  assert.deepEqual(streamAccount(wallet)!.positions, [])
  assert.equal(fills.length, 1)
  assert.equal(fills[0].wallet, wallet)
  assert.deepEqual(fills[0].f[0], { history_id: 80063441, order_id: 15498116340, symbol: 'SOL', side: 'close_long', amount: '0.17', price: '60.61', entry_price: '60.59', fee: '0.004121', pnl: '-0.000721', cause: 'normal', created_at: 1_796_598_700_000 })
  assert.equal(streamAccount(wallet)!.fills, 1)

  // A dropped connection: callers ask the API until a new snapshot arrives.
  ws.readyState = 3
  ws.onclose?.()
  assert.equal(streamAccount(wallet), null)
})

test('a position already open when the stream starts takes its opening time from the next API read', () => {
  const wallet = 'EsWeTestWallet2222222222222222222222222222'
  watchAccount(wallet)
  const ws = FakeSocket.all[FakeSocket.all.length - 1]
  ws.open()
  ws.push({ channel: 'account_positions', data: [{ s: 'ETH', d: 'ask', a: '0.01', p: '3000', m: '0', f: '0', i: false, l: null, t: 1_796_599_000_000, I: 'p9', li: 7 }], li: 7 })
  assert.equal(needsOpened(wallet), true)
  noteOpened(wallet, [{ symbol: 'ETH', side: 'ask', created_at: 1_796_590_000_000 }])
  assert.equal(needsOpened(wallet), false)
  assert.equal(streamAccount(wallet)!.positions[0].created_at, 1_796_590_000_000)
  assert.equal(streamAccount(wallet)!.positions[0].liquidation_price, null)
})

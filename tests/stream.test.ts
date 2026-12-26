import { test } from 'node:test'
import assert from 'node:assert/strict'

/**
 * Pacifica's live stream, with a stand-in WebSocket: nothing leaves this process. Prices arrive for every
 * market; an account's positions come as complete snapshots (an empty list is flat, an older snapshot never
 * replaces a newer one); fills arrive in the trade history's shape, PnL net of the fee; a closed connection
 * means callers ask the API again.
 */

process.env.PAC_STREAM = 'on'

type Sent = { method: string; params?: { source: string; account?: string; symbol?: string; interval?: string } }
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

const { streamPrices, streamStatus, watchAccount, streamAccount, noteOpened, needsOpened, onStreamFills, followCandles } = await import('../lib/markets/pacstream')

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

test('an account: a connection that goes quiet is let go, and one that answers is made anew every ten minutes; until the new one’s first snapshot callers ask the API', () => {
  const wallet = 'EsWeTestWallet3333333333333333333333333333'
  const long = { s: 'SOL', d: 'bid', a: '0.17', p: '60.59', m: '0', f: '0', i: false, l: '41.2', t: 1_796_598_000_000, I: 'p3', li: 50 }
  const clock = Date.now
  const t0 = clock()
  const at = (sec: number) => (Date.now = () => t0 + sec * 1000)
  try {
    at(0)
    watchAccount(wallet)
    const first = FakeSocket.all.at(-1)!
    first.open()
    first.push({ channel: 'account_positions', data: [long], li: 50 })
    // A quiet account still answers every ping, so it's alive.
    at(30)
    first.push({ channel: 'pong' })
    at(60)
    assert.equal(streamAccount(wallet)?.positions.length, 1)
    // Not a word for 41 s, and never closed: its last snapshot says nothing about now.
    at(71)
    assert.equal(streamAccount(wallet), null)
    const n = FakeSocket.all.length
    watchAccount(wallet)
    assert.equal(FakeSocket.all.length, n + 1)
    assert.equal(first.readyState, 3, 'the quiet one is closed')
    const second = FakeSocket.all.at(-1)!
    second.open()
    assert.equal(streamAccount(wallet), null, 'nothing kept from the old one')
    // The new connection counts its snapshots from the start again.
    second.push({ channel: 'account_positions', data: [], li: 3 })
    assert.deepEqual(streamAccount(wallet)?.positions, [])
    // One that never opens is let go too.
    at(71 + 599)
    second.push({ channel: 'pong' })
    watchAccount(wallet)
    assert.equal(FakeSocket.all.length, n + 1, 'nine minutes on, the same one')
    at(71 + 601)
    watchAccount(wallet)
    assert.equal(FakeSocket.all.length, n + 2, 'after ten, a new one')
    assert.equal(second.readyState, 3)
    assert.equal(streamAccount(wallet), null)
    const third = FakeSocket.all.at(-1)!
    at(71 + 601 + 41)
    watchAccount(wallet)
    assert.equal(third.readyState, 3, 'still opening after 40 s')
    assert.equal(FakeSocket.all.length, n + 3)
  } finally {
    Date.now = clock
  }
})

test('what an order is checked against comes from the exchange itself, never from the stream', async () => {
  const { pacAccount, pacPositions } = await import('../lib/live/pacifica')
  const wallet = 'EsWeTestWallet4444444444444444444444444444'
  watchAccount(wallet)
  const ws = FakeSocket.all.at(-1)!
  ws.open()
  ws.push({ channel: 'account_positions', data: [], li: 1 })
  ws.push({ channel: 'account_info', data: { ae: '10', as: '10', aw: '10', b: '10', pc: 0, oc: 0, sc: 0, t: 5 } })
  const position = { symbol: 'SOL', side: 'bid', amount: '0.17', entry_price: '60.59', margin: '0', funding: '0', isolated: false, liquidation_price: null, created_at: Date.now() }
  const fetchWas = globalThis.fetch
  let down = false
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input)
    if (down) return new Response('no', { status: 503 })
    const data = url.includes('/account?') ? { balance: '9', account_equity: '9', available_to_spend: '9', available_to_withdraw: '9', taker_fee: '0.0004', positions_count: 1 } : [position]
    return new Response(JSON.stringify({ success: true, data, error: null, code: null }), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
  try {
    // The stream says $10 and flat; the exchange says $9 and a position.
    assert.equal((await pacAccount(wallet, { fresh: true }))?.balance, '9')
    assert.equal((await pacPositions(wallet, { strict: true })).length, 1)
    assert.equal((await pacAccount(wallet))?.balance, '10', 'a screen takes the stream’s')
    // The exchange doesn't answer: an order gets nothing to go on, and a screen what the stream has.
    down = true
    await assert.rejects(pacAccount(wallet, { fresh: true }))
    await assert.rejects(pacPositions(wallet, { strict: true }))
    assert.deepEqual(await pacPositions(wallet, { fresh: true }), [])
  } finally {
    globalThis.fetch = fetchWas
  }
})

test('an account: a connection that still answers but missed a position is let go as soon as a read shows that position', () => {
  const wallet = 'EsWeTestWallet5555555555555555555555555555'
  watchAccount(wallet)
  const ws = FakeSocket.all.at(-1)!
  ws.open()
  ws.push({ channel: 'account_positions', data: [], li: 1 })
  // Open for a moment: the stream may be about to say it.
  noteOpened(wallet, [{ symbol: 'SOL', side: 'bid', created_at: Date.now() - 2_000 }])
  assert.deepEqual(streamAccount(wallet)?.positions, [])
  noteOpened(wallet, [{ symbol: 'SOL', side: 'bid', created_at: Date.now() - 60_000 }])
  assert.equal(streamAccount(wallet), null, 'callers ask the API')
  assert.equal(ws.readyState, 3)
  watchAccount(wallet)
  const next = FakeSocket.all.at(-1)!
  assert.notEqual(next, ws)
  // Another read while the new one opens leaves it alone.
  noteOpened(wallet, [{ symbol: 'SOL', side: 'bid', created_at: Date.now() - 60_000 }])
  assert.equal(next.readyState, 0)
  next.open()
  next.push({ channel: 'account_positions', data: [{ s: 'SOL', d: 'bid', a: '0.17', p: '60.59', m: '0', f: '0', i: false, l: null, t: Date.now(), I: 'p5' }], li: 2 })
  assert.equal(streamAccount(wallet)?.positions.length, 1)
})

test('a position already open when the stream starts takes its opening time from the next API read', () => {
  const wallet = 'EsWeTestWallet2222222222222222222222222222'
  watchAccount(wallet)
  const ws = FakeSocket.all[FakeSocket.all.length - 1]
  ws.open()
  ws.push({ channel: 'account_positions', data: [{ s: 'ETH', d: 'ask', a: '0.01', p: '3000', m: '0', f: '0', i: false, l: null, t: 1_796_599_000_000, I: 'p9', li: 7 }], li: 7 })
  assert.equal(needsOpened(wallet), true)
  assert.equal(streamAccount(wallet)!.positions[0].created_at, 0, 'nobody has said yet: never the moment of the message')
  noteOpened(wallet, [{ symbol: 'ETH', side: 'ask', created_at: 1_796_590_000_000 }])
  assert.equal(needsOpened(wallet), false)
  assert.equal(streamAccount(wallet)!.positions[0].created_at, 1_796_590_000_000)
  assert.equal(streamAccount(wallet)!.positions[0].liquidation_price, null)
})

test('a read before the first snapshot already says when what it finds had opened; the next one makes it sure', () => {
  const wallet = 'EsWeTestWallet6666666666666666666666666666'
  const row = (o: Record<string, unknown> = {}) => ({ s: 'SOL', d: 'bid', a: '0.17', p: '60.59', m: '0', f: '0', i: false, l: null, t: 1_796_599_000_000, I: 'p1', ...o })
  watchAccount(wallet)
  // The page's first look asks the API: the stream is still opening.
  noteOpened(wallet, [{ symbol: 'SOL', side: 'bid', created_at: 1_796_590_000_000 }])
  const ws = FakeSocket.all.at(-1)!
  ws.open()
  ws.push({ channel: 'account_positions', data: [row()], li: 1 })
  assert.equal(streamAccount(wallet)!.positions[0].created_at, 1_796_590_000_000)
  assert.equal(needsOpened(wallet), true, 'it may be another one that opened in between, so a read is still asked for')
  noteOpened(wallet, [{ symbol: 'SOL', side: 'bid', created_at: 1_796_590_000_400 }])
  assert.equal(needsOpened(wallet), false)
  assert.equal(streamAccount(wallet)!.positions[0].created_at, 1_796_590_000_400)
  // It closes, and while the connection is made anew another opens on the same side: it hasn't the old one's time.
  ws.push({ channel: 'account_positions', data: [], li: 2 })
  const clock = Date.now
  const t0 = clock()
  try {
    Date.now = () => t0 + 41_000
    watchAccount(wallet)
    const next = FakeSocket.all.at(-1)!
    assert.notEqual(next, ws)
    next.open()
    next.push({ channel: 'account_positions', data: [row({ I: 'p2' })], li: 1 })
    assert.equal(streamAccount(wallet)!.positions[0].created_at, 0)
    assert.equal(needsOpened(wallet), true)
    // The same when nobody saw it close: the next connection's first message has another one in its place.
    noteOpened(wallet, [{ symbol: 'SOL', side: 'bid', created_at: 1_796_598_000_000 }])
    assert.equal(streamAccount(wallet)!.positions[0].created_at, 1_796_598_000_000)
    Date.now = () => t0 + 82_000
    watchAccount(wallet)
    const third = FakeSocket.all.at(-1)!
    assert.notEqual(third, next)
    third.open()
    third.push({ channel: 'account_positions', data: [row({ I: 'p3' })], li: 1 })
    assert.equal(streamAccount(wallet)!.positions[0].created_at, 0)
    assert.equal(needsOpened(wallet), true)
  } finally {
    Date.now = clock
  }
})

test('candles: the charts somebody looks at share a connection, each once, and stop a while after the last look', async () => {
  const { chartCandles, forgetCharts } = await import('../lib/markets/charts')
  const realNow = Date.now
  const M = 60_000
  let t = Math.floor(realNow() / M) * M + 10_000
  Date.now = () => t
  try {
    forgetCharts()
    const before = FakeSocket.all.length
    followCandles('SOL', '1m')
    followCandles('SOL', '1m')
    followCandles('SOL', '1h')
    assert.equal(FakeSocket.all.length, before + 1)
    const ws = FakeSocket.all.at(-1)!
    ws.open()
    const of = (s: { params?: unknown }) => s.params
    assert.deepEqual(ws.sent.map(of), [
      { source: 'mark_price_candle', symbol: 'SOL', interval: '1m' },
      { source: 'mark_price_candle', symbol: 'SOL', interval: '1h' },
    ])
    followCandles('BTC', '15m')
    assert.equal(ws.sent.length, 3)
    assert.equal(streamStatus().charts, 3)

    // Its candle runs the chart, whole; what isn't a candle is nothing.
    const minute = Math.floor(t / M) * M
    const read = async (_s: string, _t: string, n: number) => Array.from({ length: n }, (_, i) => ({ ts: minute - (n - 1 - i) * M, o: 60, h: 61, l: 59, c: 60, v: 1 }))
    await chartCandles('SOL', '1m', 200, read)
    ws.push({ channel: 'mark_price_candle', data: { t: minute, T: minute + M, s: 'SOL', i: '1m', o: '61.29', c: '61.25', h: '61.31', l: '61.2', v: '94.46', n: 4 } })
    for (const bad of [null, {}, { t: minute, s: 'SOL', i: '1m', o: '0', c: 'x', h: '1', l: '1' }, { t: minute, s: 'SOL', i: '7m', o: '1', c: '1', h: '1', l: '1' }]) ws.push({ channel: 'mark_price_candle', data: bad })
    assert.deepEqual((await chartCandles('SOL', '1m', 1, read))[0], { ts: minute, o: 61.29, h: 61.31, l: 61.2, c: 61.25, v: 94.46 })

    // Dropped: made again by itself, with all of them. (Its own wait is a second; here the next look makes it.)
    t += 2 * M
    followCandles('SOL', '1m')
    assert.equal(FakeSocket.all.length, before + 2, 'silent for two minutes, so it’s let go')
    const next = FakeSocket.all.at(-1)!
    next.open()
    assert.equal(next.sent.length, 3)
  } finally {
    Date.now = realNow
    forgetCharts()
  }
})

test('candles: their close is the live price, but not the last word on one that’s over', () => {
  const realNow = Date.now
  const M = 60_000
  const minute = Math.floor(realNow() / M) * M
  let t = minute + 30_000
  Date.now = () => t
  try {
    const had = FakeSocket.all.length
    streamPrices()
    const sock = FakeSocket.all.length > had ? FakeSocket.all.at(-1)! : FakeSocket.all.filter(w => w.onmessage && w.sent.some(s => s.params?.source === 'prices')).at(-1)!
    if (sock.readyState === 0) sock.open()
    const rows = Array.from({ length: 25 }, (_, i) => ({ symbol: i ? `X${i}` : 'SOL', mark: '61', mid: '61', oracle: '61', funding: '0', open_interest: '1', volume_24h: '2', yesterday_price: '56', timestamp: t }))
    sock.push({ channel: 'prices', data: rows })
    followCandles('SOL', '1m')
    const ws = FakeSocket.all.filter(w => w.sent.some(s => s.params?.source === 'mark_price_candle')).at(-1)!
    const say = (at: number, c: string) => ws.push({ channel: 'mark_price_candle', data: { t: at, T: at + M, s: 'SOL', i: '1m', o: '61', c, h: '70', l: '50', v: '1', n: 1 } })
    say(minute, '61.4')
    assert.equal(streamPrices()?.get('SOL')?.mark, 61.4)
    assert.equal(streamPrices()?.get('SOL')?.yesterday, 56)
    t = minute + M + 650
    sock.push({ channel: 'prices', data: rows.map(r => ({ ...r, mark: '61.9', timestamp: t })) })
    say(minute, '61.7')
    assert.equal(streamPrices()?.get('SOL')?.mark, 61.9)
  } finally {
    Date.now = realNow
  }
})

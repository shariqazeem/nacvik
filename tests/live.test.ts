import assert from 'node:assert/strict'
import { test } from 'node:test'
import { NextRequest } from 'next/server'
import { withLive, withNewest } from '../lib/client/live'
import type { Candle } from '../lib/markets/types'

/** The market on the chart, moving by itself: what the server says of it, and how the page takes it in. */

const M = 60_000
const at = (i: number, c = 60, v = 1): Candle => ({ ts: i * M, o: 60, h: 61, l: 59, c, v })

test('the newest candle takes its place among the others', () => {
  const list = [at(1), at(2), at(3)]
  assert.deepEqual(withNewest(list, at(3, 60.5, 2), M), [at(1), at(2), at(3, 60.5, 2)])
  assert.deepEqual(withNewest(list, at(4), M), [at(1), at(2), at(3), at(4)])
  assert.equal(withNewest(list, at(3), M), list, 'nothing moved')
  // The last word on the one before comes after the next has begun.
  assert.deepEqual(withNewest(list, at(2, 59.5, 9), M), [at(1), at(2, 59.5, 9), at(3)])
  assert.equal(withNewest(list, at(0), M), list, 'older than all of them')
  assert.equal(withNewest(list, at(6), M), null, 'there are some between them')
  assert.deepEqual(withNewest([], at(1), M), [])
})

test('the live price stands in for the one that was asked for, and the day’s change moves with it', () => {
  const asked = { 'pac-SOL': { price: 61.2, change24h: 0.02, funding: 0.00001 }, 'pac-BTC': { price: 50_000, change24h: -0.01, funding: 0 } }
  const now = withLive(asked, 'pac-SOL', 61.5)!
  assert.equal(now['pac-SOL'].price, 61.5)
  assert.ok(Math.abs(now['pac-SOL'].change24h! - (61.5 / (61.2 / 1.02) - 1)) < 1e-12)
  assert.equal(now['pac-SOL'].funding, 0.00001)
  assert.equal(now['pac-BTC'], asked['pac-BTC'])
  assert.equal(withLive(asked, 'pac-SOL', null), asked)
  assert.equal(withLive(asked, 'pac-SOL', 61.2), asked)
  assert.deepEqual(withLive(undefined, 'pac-SOL', 61.5), { 'pac-SOL': { price: 61.5, change24h: null, funding: null } })
})

test('the server says a chart’s newest candle as it moves, to so many at once, and stops when they leave', async () => {
  // The exchange has SOL; nothing else is asked of it.
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request) => {
    if (!String(url).endsWith('/info')) throw new Error(`asked for ${url}`)
    return new Response(JSON.stringify({ success: true, data: [{ symbol: 'SOL', instrument_type: 'perpetual', max_leverage: 50, tick_size: '0.01', lot_size: '0.01', min_order_size: '10', funding_rate: '0' }] }), { status: 200 })
  }) as typeof fetch
  try {
    const { GET } = await import('../app/api/live/route')
    const { chartCandle } = await import('../lib/markets/charts')
    const ask = (q: string, ip = '9.9.9.9', signal?: AbortSignal) => GET(new NextRequest(`http://localhost/api/live?${q}`, { headers: { 'x-forwarded-for': ip }, signal }))
    assert.equal((await ask('id=pac-SOL&tf=3m')).status, 400)
    assert.equal((await ask('id=sol-abc&tf=1m')).status, 404)
    assert.equal((await ask('id=pac-NOPE&tf=1m')).status, 404)

    const left = new AbortController()
    const r = await ask('id=pac-SOL&tf=1m', '9.9.9.9', left.signal)
    assert.equal(r.status, 200)
    assert.match(r.headers.get('content-type')!, /^text\/event-stream/)
    assert.equal(r.headers.get('x-accel-buffering'), 'no')
    const reader = r.body!.getReader()
    const next = async () => new TextDecoder().decode((await reader.read()).value)
    assert.equal(await next(), 'retry: 2000\n\n')
    chartCandle('SOL', '1m', at(5, 61.25, 94.46))
    chartCandle('SOL', '5m', at(5))
    chartCandle('SOL', '1m', at(5, 61.3, 95))
    assert.equal(await next(), `data: ${JSON.stringify([5 * M, 60, 61, 59, 61.25, 94.46])}\n\n`)
    assert.equal(await next(), `data: ${JSON.stringify([5 * M, 60, 61, 59, 61.3, 95])}\n\n`)
    left.abort()
    assert.equal((await reader.read()).done, true)

    // Sixty for one address; one that leaves makes room, and others go on.
    const mine = await Promise.all(Array.from({ length: 60 }, () => ask('id=pac-SOL&tf=1h', '8.8.8.8')))
    assert.ok(mine.every(x => x.status === 200))
    assert.equal((await ask('id=pac-SOL&tf=1h', '8.8.8.8')).status, 429)
    const other = await ask('id=pac-SOL&tf=1h', '7.7.7.7')
    assert.equal(other.status, 200)
    await mine[0].body!.cancel()
    const again = await ask('id=pac-SOL&tf=1h', '8.8.8.8')
    assert.equal(again.status, 200)
    for (const x of [...mine.slice(1), other, again]) await x.body!.cancel()
  } finally {
    globalThis.fetch = realFetch
  }
})

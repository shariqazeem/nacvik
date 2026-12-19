import { test } from 'node:test'
import assert from 'node:assert/strict'
import bs58 from 'bs58'
import nacl from 'tweetnacl'

/**
 * Pacifica limits each IP to 100 credits a minute and says how many are left on every answer (the
 * `ratelimit` header). A read waits and tries again; your history waits for room; a screen's read skips
 * when the window is nearly spent; a signed request goes once more only while its signature is still
 * valid. Pacifica is answered here; nothing leaves this process.
 */

let limited = 0
let header: string | null = null
const asked: { method: string; path: string }[] = []
const ok = (data: unknown) =>
  new Response(JSON.stringify({ success: true, data, error: null, code: null }), { headers: { 'content-type': 'application/json', ...(header ? { ratelimit: header } : {}) } })
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith('https://api.pacifica.fi/')) throw new Error(`blocked ${url}`)
  const method = (init?.method ?? 'GET').toUpperCase()
  asked.push({ method, path: new URL(url).pathname })
  if (limited > 0) {
    limited--
    return new Response('rate limited', { status: 429, headers: { 'retry-after': '0', ...(header ? { ratelimit: header } : {}) } })
  }
  if (url.includes('/info/prices')) return ok([{ symbol: 'SOL', mark: '70', mid: '70', oracle: '70', funding: '0', open_interest: '1', volume_24h: '1', yesterday_price: '69', timestamp: Date.now() }])
  if (url.includes('/account?')) return ok({ balance: '25', account_equity: '25', available_to_spend: '25', available_to_withdraw: '25', taker_fee: '0.0004', positions_count: 0 })
  if (url.includes('/kline/mark')) return ok(Array.from({ length: 160 }, (_, i) => ({ t: 1_700_000_000_000 + i * 3_600_000, o: '70', h: '71', l: '69', c: '70', v: '1' })))
  if (url.includes('/account/leverage')) return ok({})
  if (url.includes('/agent/bind')) return ok({})
  if (url.includes('/trades/history')) return ok([])
  throw new Error(`blocked ${url}`)
}) as typeof fetch

const { backoffMs, pacPrices } = await import('../lib/markets/pacifica')
const { pacAccount, updateLeverage, bindAgent } = await import('../lib/live/pacifica')
const { budgetNow, mayCall, noteRate, resetBudget, waitTurn, withPriority } = await import('../lib/markets/pacbudget')

const fresh = () => {
  resetBudget()
  header = null
  limited = 0
  asked.length = 0
}

test('the wait: as long as Pacifica says, up to 3 s, or a moment that grows', () => {
  assert.equal(backoffMs('2', 0), 2_000)
  assert.equal(backoffMs('10', 0), 3_000)
  for (const v of [null, '0', 'soon']) {
    const a = backoffMs(v, 0)
    assert.ok(a >= 700 && a <= 1_000, `${v}: ${a}`)
  }
  const b = backoffMs(null, 1)
  assert.ok(b >= 1_400 && b <= 1_700)
})

test('the count is Pacifica’s own: credits left (r is ten times) and seconds to the next window', () => {
  fresh()
  noteRate(new Headers({ ratelimit: '"credits";r=990;t=59' }), 200)
  assert.equal(budgetNow().left, 99)
  assert.ok(budgetNow().refreshInMs > 58_000)
  // Plenty left: everyone goes.
  assert.ok(mayCall('background') && mayCall('view') && mayCall('user'))
  // 30 left: your history waits, screens and you go.
  noteRate(new Headers({ ratelimit: '"credits";r=300;t=20' }), 200)
  assert.equal(mayCall('background'), false)
  assert.ok(mayCall('view') && mayCall('user'))
  // 5 left: only what you do goes.
  noteRate(new Headers({ ratelimit: '"credits";r=50;t=20' }), 200)
  assert.equal(mayCall('view'), false)
  assert.ok(mayCall('user'))
  // A 429 spends the window.
  noteRate(new Headers(), 429)
  assert.equal(budgetNow().left, 0)
  assert.ok(mayCall('user'))
})

test('your history waits for the next window instead of taking your credits', async () => {
  fresh()
  noteRate(new Headers({ ratelimit: '"credits";r=100;t=1' }), 200)
  const t0 = Date.now()
  assert.equal(await waitTurn('background', 3_000), true)
  assert.ok(Date.now() - t0 >= 900, 'waited for the window')
  fresh()
  noteRate(new Headers({ ratelimit: '"credits";r=100;t=30' }), 200)
  assert.equal(await waitTurn('background', 200), false, 'gives up after its own limit')
})

test('market data: one 429 is waited out, and three in a row fail plainly', async () => {
  fresh()
  limited = 1
  assert.equal((await pacPrices(0)).get('SOL')?.mark, 70)
  assert.equal(asked.length, 2)
  // Three in a row: two tries more, then the caller hears it (and the cache's last good answer stands in).
  fresh()
  limited = 3
  const realNow = Date.now
  Date.now = () => realNow() + 60_000
  try {
    await assert.rejects(pacPrices(0), /Pacifica answered 429/)
  } finally {
    Date.now = realNow
  }
  assert.equal(asked.length, 3)
})

test('real money: a read waits out a 429; a screen’s read skips when the window is nearly spent, yours never does', async () => {
  const owner = nacl.sign.keyPair()
  const account = bs58.encode(owner.publicKey)
  fresh()
  limited = 1
  assert.equal((await pacAccount(account))?.balance, '25')
  assert.deepEqual(asked.map(a => a.method), ['GET', 'GET'])

  fresh()
  noteRate(new Headers({ ratelimit: '"credits";r=40;t=30' }), 200)
  await assert.rejects(pacAccount(account), /busy/)
  assert.equal(asked.length, 0, 'nothing was asked')
  assert.equal((await withPriority('user', () => pacAccount(account)))?.balance, '25', 'the checks before your trade go')
})

test('a signed request goes once more only while its signature is valid: approving trading gets its retry, a stale order doesn’t', async () => {
  const owner = nacl.sign.keyPair()
  const agent = nacl.sign.keyPair()
  const account = bs58.encode(owner.publicKey)

  // Approving trading: signed for 30 seconds, and the window clears in one. The same signed body goes again.
  fresh()
  limited = 1
  header = '"credits";r=0;t=1'
  await bindAgent({ account, agentWallet: bs58.encode(agent.publicKey), signature: 'sig', timestamp: Date.now(), expiryWindow: 30_000 })
  assert.deepEqual(
    asked.map(a => a.path),
    ['/api/v1/agent/bind', '/api/v1/agent/bind'],
  )

  // Leverage signed for 5 seconds while the window needs 20 more: it fails, sent once.
  fresh()
  limited = 1
  header = '"credits";r=0;t=20'
  const s = { account, agentWallet: bs58.encode(agent.publicKey), secretKey: agent.secretKey }
  await assert.rejects(updateLeverage(s, 'SOL', 3), /rate limited/)
  assert.deepEqual(asked, [{ method: 'POST', path: '/api/v1/account/leverage' }])

  // Twice limited: never a third send.
  fresh()
  limited = 2
  header = '"credits";r=0;t=1'
  await assert.rejects(bindAgent({ account, agentWallet: bs58.encode(agent.publicKey), signature: 'sig', timestamp: Date.now(), expiryWindow: 30_000 }), /rate limited/)
  assert.equal(asked.length, 2)
  fresh()
})

test('the agent reads hourly candles up to five minutes old; a chart on screen keeps its minute', async () => {
  const { pacCandles } = await import('../lib/markets/pacifica')
  fresh()
  const kline = () => asked.filter(a => a.path.endsWith('/kline/mark')).length
  const n = kline()
  await pacCandles('SOL', '1h', 160, 5 * 60_000)
  assert.equal(kline(), n + 1)
  const real = Date.now
  try {
    Date.now = () => real() + 3 * 60_000
    await pacCandles('SOL', '1h', 160, 5 * 60_000)
    assert.equal(kline(), n + 1, 'three minutes on, the agent uses what it has')
    await pacCandles('SOL', '1h', 160)
    assert.equal(kline(), n + 2, 'a chart asks again after a minute')
  } finally {
    Date.now = real
  }
})

test('a page of history waits for room for itself and the reserve, so a round of pages leaves the screens theirs', async () => {
  const { costOf } = await import('../lib/markets/pacbudget')
  const { pacFillsPage } = await import('../lib/live/pacifica')
  assert.equal(costOf('/api/v1/trades/history?account=a&limit=100'), 12)
  assert.equal(costOf('/api/v1/kline/mark?symbol=SOL&interval=1h'), 12)
  assert.equal(costOf('/api/v1/account/balance/history?account=a'), 12)
  assert.equal(costOf('/api/v1/info/prices'), 1)
  assert.equal(costOf('/api/v1/account?account=a'), 1)
  assert.equal(costOf('/api/v1/orders?account=a'), 1)

  // 45 left: room for a one-credit read above the background reserve of 40, not for a page of about twelve.
  fresh()
  noteRate(new Headers({ ratelimit: '"credits";r=450;t=1' }), 200)
  assert.equal(mayCall('background'), true)
  assert.equal(mayCall('background', costOf('/trades/history')), false)
  const t0 = Date.now()
  const p = await withPriority('background', () => pacFillsPage(bs58.encode(nacl.sign.keyPair().publicKey)))
  assert.deepEqual(p.rows, [])
  assert.ok(Date.now() - t0 >= 900, `it waited for the next window (${Date.now() - t0} ms)`)
  assert.deepEqual(asked.map(a => a.path), ['/api/v1/trades/history'])

  // With room for the page and the reserve, it goes at once.
  fresh()
  noteRate(new Headers({ ratelimit: '"credits";r=600;t=30' }), 200)
  const t1 = Date.now()
  await withPriority('background', () => pacFillsPage(bs58.encode(nacl.sign.keyPair().publicKey)))
  assert.ok(Date.now() - t1 < 500)
  fresh()
})

test('the agents’ practice candles read in the background lane; a chart’s read with the same room goes at once', async () => {
  const { pacCandles } = await import('../lib/markets/pacifica')
  const kline = () => asked.filter(a => a.path.endsWith('/kline/mark')).length

  // 45 left: a screen's read goes; the practice look's read waits for the next window.
  fresh()
  noteRate(new Headers({ ratelimit: '"credits";r=450;t=30' }), 200)
  await pacCandles('SOL', '15m', 121)
  assert.equal(kline(), 1, 'a chart on screen reads at once')

  fresh()
  noteRate(new Headers({ ratelimit: '"credits";r=450;t=1' }), 200)
  const t0 = Date.now()
  await withPriority('background', () => pacCandles('SOL', '15m', 122))
  assert.ok(Date.now() - t0 >= 900, `it waited for room (${Date.now() - t0} ms)`)
  assert.equal(kline(), 1)
  fresh()
})

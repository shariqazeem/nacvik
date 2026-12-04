import { test } from 'node:test'
import assert from 'node:assert/strict'
import bs58 from 'bs58'
import nacl from 'tweetnacl'

/**
 * Pacifica limits bursts (a 429), as when every cache asks at once after a deploy. A read waits and tries
 * again, twice at most; a signed request (an order, leverage, a bind, a withdrawal) is never sent twice.
 * Pacifica is answered here; nothing leaves this process.
 */

let limited = 0
const asked: { method: string; path: string }[] = []
const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data, error: null, code: null }), { headers: { 'content-type': 'application/json' } })
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith('https://api.pacifica.fi/')) throw new Error(`blocked ${url}`)
  const method = (init?.method ?? 'GET').toUpperCase()
  asked.push({ method, path: new URL(url).pathname })
  if (limited > 0) {
    limited--
    return new Response('rate limited', { status: 429, headers: { 'retry-after': '0' } })
  }
  if (url.includes('/info/prices')) return ok([{ symbol: 'SOL', mark: '70', mid: '70', oracle: '70', funding: '0', open_interest: '1', volume_24h: '1', yesterday_price: '69', timestamp: Date.now() }])
  if (url.includes('/account?')) return ok({ balance: '25', account_equity: '25', available_to_spend: '25', available_to_withdraw: '25', taker_fee: '0.0004', positions_count: 0 })
  if (url.includes('/account/leverage')) return ok({})
  throw new Error(`blocked ${url}`)
}) as typeof fetch

const { backoffMs, pacPrices } = await import('../lib/markets/pacifica')
const { pacAccount, updateLeverage } = await import('../lib/live/pacifica')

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

test('market data: one 429 is waited out, and three in a row fail plainly', async () => {
  asked.length = 0
  limited = 1
  assert.equal((await pacPrices(0)).get('SOL')?.mark, 70)
  assert.equal(asked.length, 2)
  // Three in a row: two tries more, then the caller hears it (and the cache's last good answer stands in).
  asked.length = 0
  limited = 3
  const realNow = Date.now
  Date.now = () => realNow() + 60_000
  try {
    await assert.rejects(pacPrices(0), /Pacifica answered 429/)
  } finally {
    Date.now = realNow
  }
  assert.equal(asked.length, 3)
  limited = 0
})

test('real money: a read waits out a 429; a signed request is never sent twice', async () => {
  const owner = nacl.sign.keyPair()
  const agent = nacl.sign.keyPair()
  const account = bs58.encode(owner.publicKey)
  asked.length = 0
  limited = 1
  assert.equal((await pacAccount(account))?.balance, '25')
  assert.deepEqual(asked.map(a => a.method), ['GET', 'GET'])

  asked.length = 0
  limited = 1
  const s = { account, agentWallet: bs58.encode(agent.publicKey), secretKey: agent.secretKey }
  await assert.rejects(updateLeverage(s, 'SOL', 3), /rate limited/)
  assert.deepEqual(asked, [{ method: 'POST', path: '/api/v1/account/leverage' }])
  limited = 0
})

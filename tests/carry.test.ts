import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import bs58 from 'bs58'
import nacl from 'tweetnacl'

/**
 * Carrying a guest's practice to another browser (Safari to Phantom's or Solflare's own browser): a guest
 * asks for a one-time pass, the other browser sends it to POST /api/auth/guest and becomes that guest. The
 * pass lasts 10 minutes, works once, can't be forged, and is never logged. Nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-carry-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { NextRequest } = await import('next/server')
const { db } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { COOKIE, newGuestToken, walletOf, newChallenge, verifyChallenge, newCarryToken, CARRY_SEC } = await import('../lib/session')
const carry = await import('../app/api/auth/carry/route')
const guest = await import('../app/api/auth/guest/route')

/** Everything the server prints while the pass is made and spent, to check the pass is never in it. */
const printed: string[] = []
for (const k of ['log', 'info', 'warn', 'error'] as const) {
  const real = console[k]
  console[k] = (...a: unknown[]) => {
    printed.push(a.map(String).join(' '))
    real(...a)
  }
}

function newGuest() {
  const g = newGuestToken()
  ensureUser(g.id)
  return { id: g.id, cookie: `${COOKIE}=${g.token}` }
}
const ask = async (cookie: string) => {
  const r = await carry.POST(new NextRequest('http://localhost/api/auth/carry', { method: 'POST', headers: { cookie } }))
  return { status: r.status, body: (await r.json()) as { token?: string; error?: string } }
}
const take = async (token: string, cookie = '') => {
  const r = await guest.POST(new NextRequest('http://localhost/api/auth/guest', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ carry: token }) }))
  const set = r.headers.get('set-cookie') ?? ''
  const value = set.match(new RegExp(`${COOKIE}=([^;]+)`))?.[1] ?? null
  return { status: r.status, body: (await r.json()) as { wallet?: string; guest?: boolean; carried?: boolean; error?: string }, session: value ? walletOf(decodeURIComponent(value)) : null }
}

test('a guest’s pass: the other browser becomes that guest, once', async () => {
  const safari = newGuest()
  db().prepare("INSERT INTO events (wallet, at, kind, text) VALUES (?, 1, 'test', 'practised in Safari')").run(safari.id)
  const { status, body } = await ask(safari.cookie)
  assert.equal(status, 200)
  const token = body.token!
  assert.match(token, /^[\w-]{24}\.\d+\.[\w-]{43}$/)
  assert.ok(!token.includes(safari.id))

  const phantom = await take(token)
  assert.deepEqual([phantom.status, phantom.body.wallet, phantom.body.guest, phantom.body.carried, phantom.session], [200, safari.id, true, true, safari.id])
  // Once only.
  const again = await take(token)
  assert.deepEqual([again.status, again.body.error, again.session], [400, 'That practice link has expired or was already used.', null])
  // A browser with its own guest takes over the carried one.
  const other = newGuest()
  const second = await take((await ask(safari.cookie)).body.token!, other.cookie)
  assert.deepEqual([second.status, second.session], [200, safari.id])
  assert.ok(!printed.some(line => line.includes(token)))
})

test('only a guest gets a pass; a forged, changed or expired pass is refused', async () => {
  assert.equal((await ask('')).status, 401)
  const kp = nacl.sign.keyPair()
  const wallet = bs58.encode(kp.publicKey)
  const { nonce, message } = newChallenge(wallet, 'nacvik.test')
  const session = verifyChallenge(wallet, nonce, bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey)))
  ensureUser(wallet)
  assert.equal((await ask(`${COOKIE}=${session}`)).status, 403)

  const g = newGuest()
  const token = (await ask(g.cookie)).body.token!
  const [n, exp, sig] = token.split('.')
  for (const bad of [`${n}.${Number(exp) + 600}.${sig}`, `${n}x.${exp}.${sig}`, `${n}.${exp}.${sig.slice(0, -1)}A`, `${token}.more`, 'nonsense']) assert.equal((await take(bad)).status, 400, bad)
  // Ten minutes on, it has expired, unspent or not.
  const realNow = Date.now
  Date.now = () => realNow() + (CARRY_SEC + 1) * 1000
  try {
    assert.equal((await take(token)).status, 400)
  } finally {
    Date.now = realNow
  }
  // Still good inside its ten minutes.
  assert.equal((await take(token)).status, 200)
  assert.throws(() => newCarryToken(wallet), /Only a practice account/)
})

test('signed in with a wallet in the other browser: the practice moves into a wallet with no record yet', async () => {
  const g = newGuest()
  db()
    .prepare(
      `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo, context)
       VALUES (?, 'you', 'pac-SOL', 'SOL', 'perp', 'long', 3, 20, 50, 150, 2, 70, 49, 68.6, 72.8, 0.06, 0, 1, 'closed', 1, 2, 71, 0.06, 1.5, 'target', 71, 68, NULL)`,
    )
    .run(g.id)
  const kp = nacl.sign.keyPair()
  const wallet = bs58.encode(kp.publicKey)
  const { nonce, message } = newChallenge(wallet, 'nacvik.test')
  const session = verifyChallenge(wallet, nonce, bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey)))
  ensureUser(wallet)
  const r = await take((await ask(g.cookie)).body.token!, `${COOKIE}=${session}`)
  assert.deepEqual([r.status, r.body.wallet, r.body.guest, r.body.carried, r.session], [200, wallet, false, true, null])
  assert.equal((db().prepare('SELECT COUNT(*) AS n FROM positions WHERE wallet = ?').get(wallet) as { n: number }).n, 1)
})

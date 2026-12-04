import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import bs58 from 'bs58'
import nacl from 'tweetnacl'

/**
 * Your agent in public, only when you choose: a short name makes its page, which shows its calls beside
 * your real trades, both real records and orders (stop, take profit, fill, result), its Playbook with sources, its
 * steps with times and your deposits. No wallet address anywhere unless you choose to show it, deposit
 * transactions included (Solscan names the wallet). Nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-public-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.NEXT_PUBLIC_SITE_URL = 'https://nacvik.test'
after(() => fs.rmSync(dir, { recursive: true, force: true }))
globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`blocked ${String(input instanceof Request ? input.url : input)}`)
}) as typeof fetch

const { NextRequest } = await import('next/server')
const { db, now } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { newChallenge, verifyChallenge, newGuestToken, COOKIE } = await import('../lib/session')
const { ensure: ensureLive } = await import('../lib/live/store')
const { step } = await import('../lib/agent/steps')
const pub = await import('../lib/agent/public')
const route = await import('../app/api/agent/public/route')
const list = await import('../app/api/r/route')
const one = await import('../app/api/r/[slug]/route')

function signIn() {
  const kp = nacl.sign.keyPair()
  const wallet = bs58.encode(kp.publicKey)
  const { nonce, message } = newChallenge(wallet, 'nacvik.test')
  const token = verifyChallenge(wallet, nonce, bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey)))
  ensureUser(wallet)
  return { wallet, cookie: `${COOKIE}=${token}` }
}
const t = now()
function closed(wallet: string, who: 'you' | 'agent', pnl: number, at: number) {
  db()
    .prepare(
      `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo, context)
       VALUES (?, ?, 'pac-SOL', 'SOL', 'perp', 'long', 3, 20, 50, 150, 2, 70, 49, 68.6, 72.8, 0.06, 0, ?, 'closed', ?, ?, 71, 0.06, ?, 'target', 71, 68, NULL)`,
    )
    .run(wallet, who, at - 600, at - 600, at, pnl)
}
function realOrder(wallet: string, o: { who: 'you' | 'agent'; pnl: number | null; at: number; orderId?: number | null }) {
  ensureLive()
  db()
    .prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, why, order_id, reduce_only, state, fill, at, closed_at, exit, pnl, close_reason) VALUES (?, ?, 'SOL', 'long', '0.15', 10.65, 3, '69.42', '73.67', ?, ?, 0, 'sent', 70.9, ?, ?, ?, ?, ?)")
    .run(wallet, o.who, `With the trend, from ${wallet}.`, o.orderId === undefined ? 900 : o.orderId, o.at, o.pnl == null ? null : o.at + 60, o.pnl == null ? null : 73.67, o.pnl, o.pnl == null ? null : 'target')
}
const post = (who: { cookie: string }, body: unknown) =>
  route.POST(new NextRequest('http://localhost/api/agent/public', { method: 'POST', headers: { cookie: who.cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) }))

test('your choice: a wallet account names its agent; names are checked; off keeps the name; guests can’t', async () => {
  const you = signIn()
  assert.equal(pub.publicOf(you.wallet), null)
  for (const bad of ['ab', 'Has Space', '-dash', 'x'.repeat(25), 'emoji🙂']) assert.throws(() => pub.setPublic(you.wallet, { on: true, name: bad }), /3 to 24 letters/)
  assert.throws(() => pub.setPublic(you.wallet, { on: true, name: 'api' }), /kept for the app/)
  const first = pub.setPublic(you.wallet, { on: true })
  assert.match(first.name, /^agent-[0-9a-z]{1,5}$/)
  const named = pub.setPublic(you.wallet, { on: true, name: 'Shariq' })
  assert.deepEqual(named, { on: true, name: 'shariq', url: 'https://nacvik.test/r/shariq', showWallet: false })
  const other = signIn()
  assert.throws(() => pub.setPublic(other.wallet, { on: true, name: 'shariq' }), /That name is taken/)
  assert.deepEqual(pub.setPublic(you.wallet, { on: false }), { ...named, on: false })
  assert.equal(pub.publicAgent('shariq'), null)
  assert.throws(() => pub.setPublic(other.wallet, { on: true, name: 'shariq' }), /taken/)

  const guest = newGuestToken()
  ensureUser(guest.id)
  assert.throws(() => pub.setPublic(guest.id, { on: true, name: 'guesty' }), /Connect your Solana wallet/)

  // Through the route, with your session.
  const r = await post(you, { on: true, name: 'shariq' })
  assert.equal(r.status, 200)
  assert.deepEqual(((await r.json()) as { public: unknown }).public, { ...named, on: true })
  assert.equal((await post(you, { on: 'yes' })).status, 400)
  assert.equal((await post({ cookie: '' }, { on: true })).status, 401)
})

test('the page: its calls beside its trader’s real trades, real orders with stops and results, Playbook, steps; no wallet anywhere', async () => {
  const you = signIn()
  pub.setPublic(you.wallet, { on: true, name: 'trend-sol' })
  closed(you.wallet, 'you', -4, t - 5_000)
  closed(you.wallet, 'you', 2.5, t - 4_000)
  closed(you.wallet, 'agent', 1.2, t - 3_000)
  closed(you.wallet, 'agent', 0.8, t - 2_000)
  realOrder(you.wallet, { who: 'agent', pnl: 0.95, at: t - 1_500 })
  realOrder(you.wallet, { who: 'agent', pnl: null, at: t - 500 })
  realOrder(you.wallet, { who: 'you', pnl: -0.4, at: t - 1_000 })
  realOrder(you.wallet, { who: 'agent', pnl: null, at: t - 400, orderId: null })
  const otherAddress = bs58.encode(nacl.sign.keyPair().publicKey)
  step(you.wallet, 'practice', 'learn', `I wrote your strategy. Your wallet ${you.wallet} and ${otherAddress} and guest_0123456789abcdef and 0xdeadbeefcafe and ${'4'.repeat(87)}.`, { key: 'test:addr' })
  db().prepare("INSERT INTO live_activity (wallet, kind, amount, tx, status, at, updated_at) VALUES (?, 'deposit', 25, ?, 'done', ?, ?)").run(you.wallet, '5'.repeat(88), t - 9_000, t - 9_000)

  const page = pub.publicAgent('trend-sol')!
  assert.equal(page.wallet, null)
  // Its calls are its closed no-money trades; its trader's side is real orders only (old practice trades don't count).
  assert.deepEqual([page.calls.trades, page.calls.wins, page.calls.pnl, page.calls.best, page.calls.worst], [2, 2, 2, 1.2, 0.8])
  assert.deepEqual(page.calls.curve.map(c => c.pnl), [1.2, 2])
  assert.deepEqual([page.real.agent.trades, page.real.agent.wins, page.real.agent.pnl, page.real.agent.best, page.real.agent.worst], [1, 1, 0.95, 0.95, 0.95])
  assert.deepEqual([page.real.you.trades, page.real.you.wins, page.real.you.pnl], [1, 0, -0.4])
  assert.deepEqual(page.real.you.curve.map(c => c.pnl), [-0.4])
  assert.equal(page.agent.mode, 'off')
  assert.equal(page.orders.length, 3, 'only orders that went through')
  assert.deepEqual(
    { ...page.orders.find(o => o.pnl === 0.95)!, at: 0, closedAt: 0, why: null },
    { who: 'agent', symbol: 'SOL', side: 'long', marginUsd: 3.55, leverage: 3, stop: 69.42, target: 73.67, fill: 70.9, exit: 73.67, pnl: 0.95, how: 'target', why: null, at: 0, closedAt: 0 },
  )
  assert.ok(page.playbook.some(r => r.key === 'stop' || r.source === 'trades' || r.source === 'correction') || page.playbook.length === 0)
  const said = page.steps.find(s => s.text.startsWith('I wrote your strategy.'))!
  assert.equal(said.text, 'I wrote your strategy. Your wallet … and … and … and … and ….')
  assert.deepEqual(page.deposits, [{ amount: 25, at: t - 9_000, tx: null }])
  const everything = JSON.stringify(page)
  assert.ok(!everything.includes(you.wallet) && !everything.includes(otherAddress) && !everything.includes('5'.repeat(88)))

  // Showing your wallet is your choice: then the wallet and the deposit transactions show.
  pub.setPublic(you.wallet, { on: true, showWallet: true })
  const shown = pub.publicAgent('trend-sol')!
  assert.equal(shown.wallet, you.wallet)
  assert.equal(shown.deposits[0].tx, '5'.repeat(88))
  assert.equal(shown.steps.find(s => s.text.startsWith('I wrote'))!.text, 'I wrote your strategy. Your wallet … and … and … and … and ….')
  pub.setPublic(you.wallet, { on: true, showWallet: false })

  // The routes, for anyone.
  const get = async (slug: string) => {
    const r = await one.GET(new NextRequest(`http://localhost/api/r/${encodeURIComponent(slug)}`), { params: Promise.resolve({ slug }) })
    return { status: r.status, body: (await r.json()) as { name: string } | null }
  }
  assert.deepEqual([(await get('trend-sol')).status, (await get('trend-sol')).body?.name, (await get('Trend-SOL')).body?.name], [200, 'trend-sol', 'trend-sol'])
  // No such agent, one switched off, or a name that couldn't be one: a 200 with null, for a quiet console.
  assert.deepEqual(await get('nobody'), { status: 200, body: null })
  for (const odd of ['x', 'a'.repeat(80), '../../etc', 'emoji🙂', '']) assert.deepEqual(await get(odd), { status: 200, body: null }, odd)
  pub.setPublic(you.wallet, { on: false })
  assert.deepEqual(await get('trend-sol'), { status: 200, body: null })
  assert.equal(pub.publicAgent(undefined as unknown as string), null)
  pub.setPublic(you.wallet, { on: true })
})

test('the newest public agents: on ones only, newest first, no wallet', async () => {
  const a = signIn()
  const b = signIn()
  pub.setPublic(a.wallet, { on: true, name: 'first-agent' })
  db().prepare('UPDATE agent_public SET on_at = on_at - 100 WHERE wallet = ?').run(a.wallet)
  pub.setPublic(b.wallet, { on: true, name: 'second-agent' })
  const names = pub.publicAgents().map(x => x.name)
  assert.ok(names.indexOf('second-agent') < names.indexOf('first-agent'))
  assert.ok(!names.includes('shariq') || pub.publicAgent('shariq') != null)
  pub.setPublic(b.wallet, { on: false })
  assert.ok(!pub.publicAgents().some(x => x.name === 'second-agent'))
  const body = JSON.stringify(await (await list.GET()).json())
  assert.ok(body.includes('first-agent') && !body.includes(a.wallet))
})

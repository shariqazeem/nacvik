import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Web push and the real-money closes that feed it: which browsers may subscribe, the outbox (once per thing,
 * nothing for a wallet with no browser), the engine's sending (paced per wallet, gone browsers forgotten,
 * expired asks never sent), the practice agent's asks, fills and stops, and your agent's real trades followed
 * to their end through Pacifica's trade history. The push service and Pacifica are answered by the test;
 * fetch is replaced and nothing leaves this process. The push keys are made here, the way
 * scripts/vapid-keys.cjs makes them, and thrown away.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-push-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
delete process.env.COINGECKO_API_KEY
const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const pub = pair.publicKey.export({ format: 'jwk' })
const PUBLIC = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x!, 'base64url'), Buffer.from(pub.y!, 'base64url')]).toString('base64url')
process.env.VAPID_PUBLIC_KEY = PUBLIC
process.env.VAPID_PRIVATE_KEY = pair.privateKey.export({ format: 'jwk' }).d!
process.env.VAPID_SUBJECT = 'https://parallaxpay.xyz'
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const now = Date.now()
const MARK = 70.84
// SOL in a 1-hour uptrend, its last closed 15-minute candle dipping to the average and holding: the trend entry fires.
const h1 = Array.from({ length: 160 }, (_, i) => {
  const c = MARK - (159 - i) * 0.07
  return { t: now - (160 - i) * 3_600_000, o: c - 0.03, h: c + 0.05, l: c - 0.08, c, v: 1 }
})
const m15 = Array.from({ length: 120 }, (_, i) => {
  const line = MARK - (119 - i) * 0.002
  return { t: now - (120 - i) * 900_000, o: line, h: line + 0.2, l: line - 0.2, c: line + (i % 2 ? 0.15 : -0.15), v: 1 }
})
Object.assign(m15[118], { o: MARK - 0.052, l: MARK - 0.302, c: MARK + 0.048, h: MARK + 0.098 })
const kline = (rows: typeof h1) => rows.map(k => ({ t: k.t, o: String(k.o), h: String(k.h), l: String(k.l), c: String(k.c), v: String(k.v) }))

/** Pacifica, per account: open positions and the trade history. */
const positions = new Map<string, Record<string, unknown>[]>()
const trades = new Map<string, Record<string, unknown>[]>()
const reads: string[] = []
const reply = (data: unknown) => new Response(JSON.stringify({ success: true, data, error: null, code: null }), { headers: { 'content-type': 'application/json' } })
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if ((init?.method ?? 'GET').toUpperCase() !== 'GET') throw new Error(`blocked write ${url}`)
  const account = new URL(url).searchParams.get('account') ?? ''
  if (url.includes('/trades/history?')) {
    reads.push(url)
    const start = Number(new URL(url).searchParams.get('start_time') ?? 0)
    return reply((trades.get(account) ?? []).filter(t => Number(t.created_at) >= start))
  }
  if (url.includes('/positions?')) return reply(positions.get(account) ?? [])
  if (url.includes('/info/prices')) return reply([{ symbol: 'SOL', mark: String(MARK), mid: String(MARK), oracle: String(MARK), funding: '0.0000125', open_interest: '1', volume_24h: '1', yesterday_price: '70', timestamp: now }])
  if (/\/info(\?|$)/.test(url)) return reply([{ symbol: 'SOL', instrument_type: 'perpetual', max_leverage: 20, min_order_size: '10', tick_size: '0.01', lot_size: '0.01', funding_rate: '0' }])
  if (url.includes('/kline?')) return reply(kline(url.includes('interval=1h') ? h1 : m15))
  throw new Error(`blocked GET ${url}`)
}) as typeof fetch

const { db, now: nowSec } = await import('../lib/db')
const push = await import('../lib/push/notify')
const { pushDeps, drainPush, PACE } = await import('../lib/push/send')
const { ensureUser, positionsOf, tick, closePosition, openPosition } = await import('../lib/practice/book')
const { getMarket } = await import('../lib/markets/universe')
const { verdictDeps } = await import('../lib/agent/verdict')
const trader = await import('../lib/agent/trader')
const { stepsOf } = await import('../lib/agent/steps')
const { settle, watchReal } = await import('../lib/live/closes')
const { ensure: ensureLive } = await import('../lib/live/store')
const { adoptGuest } = await import('../lib/practice/guest')
const coach = await import('../lib/agent/coach')

verdictDeps.callTrade = async () => ({ take: true, why: 'Trend intact and RSI cool: a trade your plan takes.' })

/** A browser's subscription the way PushSubscription.toJSON() gives it. */
function browser(n: number) {
  const ecdh = crypto.createECDH('prime256v1')
  ecdh.generateKeys()
  return { endpoint: `https://fcm.googleapis.com/fcm/send/test-${n}`, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } }
}

type Delivery = { endpoint: string; payload: { title: string; body: string; url: string; tag: string | null; kind: string; at: number }; options: { vapidDetails: { subject: string; publicKey: string; privateKey: string }; TTL: number; urgency: string } }
const deliveries: Delivery[] = []
let answer: (endpoint: string) => Promise<unknown> = async () => ({ statusCode: 201 })
pushDeps.send = async (sub, payload, options) => {
  deliveries.push({ endpoint: sub.endpoint, payload: JSON.parse(payload), options: options as Delivery['options'] })
  return answer(sub.endpoint)
}
const failWith = (statusCode: number) => async () => {
  throw Object.assign(new Error('push service said no'), { statusCode })
}

type OutRow = { id: number; kind: string; key: string; title: string; body: string; url: string; tag: string | null; endpoint: string | null; status: string; tries: number; until: number }
const outbox = (wallet: string) => db().prepare('SELECT * FROM push_outbox WHERE wallet = ? ORDER BY id').all(wallet) as OutRow[]
const subsOf = (wallet: string) => (db().prepare('SELECT endpoint FROM push_subs WHERE wallet = ? ORDER BY endpoint').all(wallet) as { endpoint: string }[]).map(r => r.endpoint)
/** The pause between two notifications passes. */
const gapPasses = () => db().prepare('UPDATE push_outbox SET sent_at = sent_at - ? WHERE sent_at IS NOT NULL').run(PACE.gapSec + 1)
/** What earlier tests left waiting is put aside, so a test's sends are its own. */
const quiet = () => db().prepare("UPDATE push_outbox SET status = 'none' WHERE status = 'pending'").run()

test('a browser says yes: only the browsers’ own push services, with real keys; telling it again changes nothing; another wallet takes it over', () => {
  const w = 'PushWallet111111111111111111111111111111111'
  const b = browser(1)
  for (const endpoint of ['http://fcm.googleapis.com/fcm/send/x', 'https://169.254.169.254/latest/meta-data', 'https://fcm.googleapis.com:8443/x', 'https://evil.example/fcm.googleapis.com/x', 'https://user@fcm.googleapis.com/x', 'not a url']) {
    assert.throws(() => push.subscribe(w, { endpoint, keys: b.keys }), /aren’t supported here/, endpoint)
  }
  assert.throws(() => push.subscribe(w, { endpoint: b.endpoint, keys: { p256dh: 'abc', auth: b.keys.auth } }), /didn’t turn on/)
  assert.throws(() => push.subscribe(w, { endpoint: b.endpoint, keys: { p256dh: b.keys.p256dh, auth: 'short' } }), /didn’t turn on/)
  for (const endpoint of ['https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-par02p.notify.windows.com/w/?token=x', 'https://web.push.apple.com/QGx', 'https://fcm.googleapis.com/wp/x']) {
    assert.deepEqual(push.subscribe('Elsewhere1111111111111111111111111111111111', { endpoint, keys: b.keys }), { added: true }, endpoint)
  }

  assert.deepEqual(push.subscribe(w, b), { added: true })
  assert.deepEqual(push.subscribe(w, b), { added: false }, 'the screens tell it again on every visit')
  const hello = outbox(w)
  assert.equal(hello.length, 1)
  assert.deepEqual({ kind: hello[0].kind, endpoint: hello[0].endpoint, title: hello[0].title }, { kind: 'hello', endpoint: b.endpoint, title: 'Notifications are on' })
  assert.equal(hello[0].body, 'You’ll hear when your agent asks, when it opens a trade, when a stop or take profit fills, and if real trading stops for the day.')

  const other = 'OtherWallet11111111111111111111111111111111'
  assert.deepEqual(push.subscribe(other, b), { added: true })
  assert.equal(push.walletOfEndpoint(b.endpoint), other)
  assert.equal(push.pushCount(w), 0)

  // The browser swaps its subscription: the new one replaces the old, no hello.
  const b2 = browser(2)
  assert.deepEqual(push.subscribe(other, b2, b.endpoint), { added: false })
  assert.equal(push.walletOfEndpoint(b.endpoint), null)
  assert.deepEqual(subsOf(other), [b2.endpoint])

  // Ten browsers a wallet at most.
  for (let i = 10; i < 25; i++) push.subscribe(w, browser(i))
  assert.equal(push.pushCount(w), 10)
  push.unsubscribe(subsOf(w)[0])
  assert.equal(push.pushCount(w), 9)
})

test('notices wait in the outbox once each, and nothing is written for a wallet with no browser', () => {
  const w = 'NoticeWallet1111111111111111111111111111111'
  const expiresAt = nowSec() + 600
  const ask = push.askNotice({ account: 'real', id: 7, symbol: 'SOL', side: 'long', marginUsd: 12, leverage: 3, worstUsd: 0.85, expiresAt })
  push.notify(w, ask)
  assert.equal(outbox(w).length, 0)
  push.subscribe(w, browser(30))
  push.notify(w, ask)
  push.notify(w, ask)
  const asks = outbox(w).filter(n => n.kind === 'ask')
  assert.equal(asks.length, 1)
  assert.deepEqual({ title: asks[0].title, body: asks[0].body, url: asks[0].url, until: asks[0].until }, { title: 'Your agent asks: long SOL', body: 'Real money: $12 at 3×, at most −$0.85. It waits 10 minutes for your answer.', url: '/agent', until: expiresAt })

  // The words of the others.
  const fill = push.fillNotice({ account: 'real', id: 3, symbol: 'SOL', side: 'long', marginUsd: 3.55, leverage: 3, fill: 70.9, stop: 69.42 })
  assert.deepEqual([fill.title, fill.body], ['Your agent went long SOL', 'Real money: $3.55 at 3× on Pacifica, filled at $70.90, stop $69.42.'])
  const close = push.closeNotice({ account: 'practice', id: 4, symbol: 'ETH', side: 'short', reason: 'target', exit: 3012.5, pnl: 2.4 })
  assert.deepEqual([close.title, close.body], ['Your agent’s ETH short hit its take profit', 'Practice: closed at $3,012.5, +$2.40 after fees.'])
  const stop = push.stopNotice({ day: Math.floor(nowSec() / 86_400), lossUsd: 10.5, limitUsd: 10 })
  assert.deepEqual([stop.title, stop.body, stop.url], ['Real trading stopped for today', 'Down $10.50, past the −$10 daily stop. It opens again at 00:00 UTC.', '/account'])
})

test('the engine sends: this server’s keys, the words, the urgency; one at a time per wallet; a gone browser is forgotten; a failing one is tried three times', async () => {
  quiet()
  const w = 'SendWallet111111111111111111111111111111111'
  const a = browser(40)
  push.subscribe(w, a)
  deliveries.length = 0
  assert.deepEqual(await drainPush(), { sent: 1, dropped: 0 })
  assert.equal(deliveries.length, 1, 'the hello goes to the browser that just said yes, only')
  assert.equal(deliveries[0].endpoint, a.endpoint)
  assert.equal(deliveries[0].payload.title, 'Notifications are on')
  assert.deepEqual(deliveries[0].options.vapidDetails, { subject: 'https://parallaxpay.xyz', publicKey: PUBLIC, privateKey: process.env.VAPID_PRIVATE_KEY })

  const b = browser(41)
  push.subscribe(w, b)
  db().prepare("UPDATE push_outbox SET status = 'sent', sent_at = ? WHERE wallet = ? AND kind = 'hello' AND status = 'pending'").run(nowSec() - 60, w)
  gapPasses()
  push.notify(w, push.askNotice({ account: 'practice', id: 1, symbol: 'SOL', side: 'long', marginUsd: 100, leverage: 5, worstUsd: 10.4, expiresAt: nowSec() + 600 }))
  push.notify(w, push.fillNotice({ account: 'practice', id: 2, symbol: 'SOL', side: 'long', marginUsd: 100, leverage: 5, fill: 70.9, stop: 69.42 }))
  deliveries.length = 0
  assert.deepEqual(await drainPush(), { sent: 1, dropped: 0 })
  assert.deepEqual(deliveries.map(d => d.endpoint).sort(), [a.endpoint, b.endpoint].sort(), 'every browser of the wallet')
  const d = deliveries[0]
  assert.deepEqual({ title: d.payload.title, url: d.payload.url, kind: d.payload.kind, tag: d.payload.tag }, { title: 'Your agent asks: long SOL', url: '/agent', kind: 'ask', tag: 'ask-practice-1' })
  assert.equal(d.options.urgency, 'high')
  assert.ok(d.options.TTL <= 600 && d.options.TTL >= 590, 'an ask lives as long as the proposal')
  deliveries.length = 0
  assert.deepEqual(await drainPush(), { sent: 0, dropped: 0 }, 'the next waits its turn')
  gapPasses()
  assert.deepEqual(await drainPush(), { sent: 1, dropped: 0 })
  assert.deepEqual([deliveries[0].payload.kind, deliveries[0].options.urgency], ['fill', 'normal'])

  // One browser unsubscribed (410): forgotten; the other still gets it.
  answer = async endpoint => (endpoint === a.endpoint ? failWith(410)() : { statusCode: 201 })
  push.notify(w, push.fillNotice({ account: 'practice', id: 3, symbol: 'SOL', side: 'long', marginUsd: 100, leverage: 5, fill: 70.9, stop: 69.42 }))
  gapPasses()
  assert.deepEqual(await drainPush(), { sent: 1, dropped: 0 })
  assert.deepEqual(subsOf(w), [b.endpoint])

  // The push service's own trouble: three tries, then it's dropped.
  answer = failWith(503)
  push.notify(w, push.fillNotice({ account: 'practice', id: 4, symbol: 'SOL', side: 'long', marginUsd: 100, leverage: 5, fill: 70.9, stop: 69.42 }))
  gapPasses()
  assert.deepEqual(await drainPush(), { sent: 0, dropped: 0 })
  assert.deepEqual(await drainPush(), { sent: 0, dropped: 0 })
  assert.deepEqual(await drainPush(), { sent: 0, dropped: 1 })
  const last = outbox(w).at(-1)!
  assert.deepEqual([last.status, last.tries], ['failed', 3])
  assert.deepEqual(subsOf(w), [b.endpoint], 'a few failures don’t drop a browser')
  answer = async () => ({ statusCode: 201 })
})

test('pacing: past 8 an hour they’re dropped; an ask past its expiry is never sent; with no keys nothing is sent', async () => {
  quiet()
  const w = 'PaceWallet111111111111111111111111111111111'
  push.subscribe(w, browser(50))
  db().prepare("UPDATE push_outbox SET status = 'sent', sent_at = ? WHERE wallet = ?").run(nowSec() - 3_000, w)
  for (let i = 0; i < 7; i++) {
    db().prepare("INSERT INTO push_outbox (wallet, kind, key, title, body, url, status, at, until, sent_at) VALUES (?, 'fill', ?, 't', 'b', '/agent', 'sent', ?, ?, ?)").run(w, `old:${i}`, nowSec() - 3_000, nowSec(), nowSec() - 3_000 + i * 60)
  }
  push.notify(w, push.fillNotice({ account: 'practice', id: 9, symbol: 'SOL', side: 'long', marginUsd: 100, leverage: 5, fill: 70.9, stop: 69.42 }))
  assert.deepEqual(await drainPush(), { sent: 0, dropped: 1 })
  assert.equal(outbox(w).at(-1)!.status, 'limited')

  const late = 'LateWallet111111111111111111111111111111111'
  push.subscribe(late, browser(51))
  db().prepare("UPDATE push_outbox SET status = 'sent', sent_at = ? WHERE wallet = ?").run(nowSec() - 60, late)
  push.notify(late, push.askNotice({ account: 'practice', id: 5, symbol: 'SOL', side: 'long', marginUsd: 1, leverage: 1, worstUsd: 0.1, expiresAt: nowSec() - 1 }))
  deliveries.length = 0
  await drainPush()
  assert.equal(outbox(late).at(-1)!.status, 'stale')
  assert.equal(deliveries.length, 0)

  const key = process.env.VAPID_PRIVATE_KEY
  delete process.env.VAPID_PRIVATE_KEY
  push.notify(late, push.fillNotice({ account: 'practice', id: 6, symbol: 'SOL', side: 'long', marginUsd: 1, leverage: 1, fill: 70, stop: 69 }))
  assert.deepEqual(await drainPush(), { sent: 0, dropped: 0 })
  assert.equal(outbox(late).at(-1)!.status, 'pending')
  assert.equal(push.pushKey(), null, 'no pair, no key for browsers either')
  process.env.VAPID_PRIVATE_KEY = key
})

test('web-push signs with keys in the form scripts/vapid-keys.cjs writes them', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-vapid-'))
  try {
    const out = execFileSync(process.execPath, [path.join(process.cwd(), 'scripts', 'vapid-keys.cjs')], { cwd: tmp, encoding: 'utf8' })
    assert.equal(out.trim(), 'push keys: added to .env.local', 'it never prints a key')
    const env = Object.fromEntries(
      fs
        .readFileSync(path.join(tmp, '.env.local'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    )
    assert.equal(env.VAPID_PUBLIC_KEY, env.NEXT_PUBLIC_VAPID_PUBLIC_KEY)
    assert.equal(env.VAPID_SUBJECT, 'https://parallaxpay.xyz')
    const { generateRequestDetails } = (await import('web-push')) as unknown as { generateRequestDetails: (s: unknown, p: string, o: unknown) => { headers: Record<string, string>; body: Buffer } }
    const r = generateRequestDetails(browser(60), JSON.stringify({ title: 't' }), { vapidDetails: { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY }, TTL: 60 })
    assert.match(r.headers.Authorization, new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${env.VAPID_PUBLIC_KEY}$`))
    assert.equal(r.headers['Content-Encoding'], 'aes128gcm')
    assert.equal(execFileSync(process.execPath, [path.join(process.cwd(), 'scripts', 'vapid-keys.cjs')], { cwd: tmp, encoding: 'utf8' }).trim(), 'push keys: already there')
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.03, leverage: 5, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 30, maxPerDay: 3, rules: [], by: 'claude' }

test('practice: your agent’s ask, the trade it opens on its own, and its stop each send one notice; a close by you sends none', async () => {
  const w = 'PracticePush1111111111111111111111111111111'
  ensureUser(w)
  db().prepare("UPDATE agents SET status = 'ready', learned = ?, updated_at = ? WHERE wallet = ?").run(JSON.stringify({ trades: 5, wins: 3, pnl: 4, best: [], mistakes: [], strategy, needed: 0 }), nowSec(), w)
  push.subscribe(w, browser(70))

  trader.setAgentStatus(w, 'asking')
  assert.equal(await trader.agentTick(w), 1)
  const proposal = db().prepare('SELECT id, expires_at FROM agent_proposals WHERE wallet = ?').get(w) as { id: number; expires_at: number }
  const ask = outbox(w).find(n => n.kind === 'ask')!
  assert.deepEqual({ key: ask.key, title: ask.title, body: ask.body, until: ask.until }, { key: `ask:practice:${proposal.id}`, title: 'Your agent asks: long SOL', body: 'Practice: $100 at 5×, at most −$10.40. It waits 10 minutes for your answer.', until: proposal.expires_at })

  trader.setAgentStatus(w, 'trading')
  assert.equal(await trader.agentTick(w), 1)
  const [p] = positionsOf(w, 'agent', 'open')
  const fill = outbox(w).find(n => n.kind === 'fill')!
  assert.equal(fill.key, `fill:practice:${p.id}`)
  assert.equal(fill.title, 'Your agent went long SOL')
  assert.match(fill.body, /^Practice: \$100 at 5×, filled at \$70\.\d\d, stop \$69\.42\.$/)

  // The engine marks it below its stop.
  const closed = tick(p, 69, null)!
  assert.equal(closed.reason, 'stop')
  trader.afterClose(closed)
  const close = outbox(w).find(n => n.kind === 'close')!
  assert.equal(close.key, `close:practice:${p.id}`)
  assert.equal(close.title, 'Your agent’s SOL long hit its stop')
  assert.match(close.body, /^Practice: closed at \$6[89]\.\d\d, −\$\d+\.\d\d after fees\.$/)

  // You close one of its trades yourself: you know already.
  const market = (await getMarket('pac-SOL'))!
  const mine = await openPosition({ wallet: w, who: 'agent', market, side: 'long', margin: 10, leverage: 2, stop: 69, target: 75, mark: MARK, equity: 1000, context: () => null })
  trader.afterClose(closePosition(mine, MARK, 'manual'))
  assert.equal(outbox(w).filter(n => n.kind === 'close').length, 1)
})

// ---- real money: your agent's trades, followed to their end on Pacifica ----

const fill = (o: { order: number; side: string; amount: number; price: number; pnl: number; at: number; cause?: string }) => ({
  history_id: o.at,
  order_id: o.order,
  client_order_id: 'x',
  symbol: 'SOL',
  amount: String(o.amount),
  price: String(o.price),
  entry_price: '70.9',
  fee: '0.003',
  pnl: String(o.pnl),
  event_type: 'fulfill_taker',
  side: o.side,
  created_at: o.at,
  cause: o.cause ?? 'normal',
})

test('settle: how a real trade ended, from its fills (stop, take profit, liquidation, your close, still open, never filled)', () => {
  const at = 1_800_000_000
  const ms = at * 1000
  const long = { side: 'long' as const, orderId: 1, stop: 69.42, target: 73.67, at }
  const open = { orderId: 1, symbol: 'SOL', side: 'open_long' as const, amount: 0.15, price: 70.9, entry: 70.9, fee: 0.0034, pnl: -0.0034, cause: 'normal', at: ms + 500 }
  const closing = (price: number, pnl: number, o: Partial<typeof open> = {}) => ({ ...open, orderId: 2, side: 'close_long' as const, price, pnl, at: ms + 60_000, ...o })
  const none = new Set<number>()

  assert.deepEqual(settle(long, [open, closing(69.38, -0.2304)], none), { reason: 'stop', entry: 70.9, exit: 69.38, pnl: -0.23, closedAt: at + 60 })
  assert.equal((settle(long, [open, closing(73.7, 0.4136)], none) as { reason: string }).reason, 'target')
  assert.equal((settle(long, [open, closing(49.1, -3.27, { cause: 'market_liquidation' })], none) as { reason: string }).reason, 'liquidated')
  assert.equal((settle(long, [open, closing(71.5, 0.087)], new Set([2])) as { reason: string }).reason, 'you')
  assert.equal((settle(long, [open, closing(71.5, 0.087)], none) as { reason: string }).reason, 'closed', 'closed at no level of its own: on Pacifica, by someone')
  assert.equal(settle(long, [open, closing(69.38, -0.1, { amount: 0.05 })], none), 'open', 'a third closed is still open')
  assert.equal(settle(long, [], none), 'unfilled')
  // Two closing fills: the exit is their average, the PnL the sum with every fee.
  const two = settle(long, [open, closing(69.4, -0.12, { amount: 0.1 }), closing(69.3, -0.08, { amount: 0.05, at: ms + 61_000 })], none) as { exit: number; pnl: number; reason: string }
  assert.deepEqual([Number(two.exit.toFixed(4)), two.pnl, two.reason], [69.3667, -0.2, 'stop'])
  // A short's take profit is below.
  const short = { side: 'short' as const, orderId: 5, stop: 72.3, target: 68, at }
  const sOpen = { ...open, orderId: 5, side: 'open_short' as const }
  assert.equal((settle(short, [sOpen, { ...sOpen, orderId: 6, side: 'close_short' as const, price: 67.95, pnl: 0.44, at: ms + 9_000 }], none) as { reason: string }).reason, 'target')
})

test('watchReal: once Pacifica shows the position gone, the trade history says how; a step, and a notice for a stop', async () => {
  ensureLive()
  const w = 'RealPush1111111111111111111111111111111111'
  push.subscribe(w, browser(80))
  const t = nowSec()
  const order = (o: { orderId: number | null; at: number; who?: string; reduceOnly?: number }) =>
    Number(
      db()
        .prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, why, order_id, reduce_only, state, at) VALUES (?, ?, 'SOL', 'long', '0.15', 10.63, 3, '69.42', '73.67', 'With the trend.', ?, ?, 'sent', ?)")
        .run(w, o.who ?? 'agent', o.orderId, o.reduceOnly ?? 0, o.at).lastInsertRowid,
    )
  const stopped = order({ orderId: 777, at: t - 300 })
  positions.set(w, [{ symbol: 'SOL', side: 'bid', amount: '0.15', entry_price: '70.9', margin: '0', funding: '0', isolated: false, liquidation_price: '49.1', created_at: (t - 299) * 1000 }])
  trades.set(w, [fill({ order: 777, side: 'open_long', amount: 0.15, price: 70.9, pnl: -0.0034, at: (t - 299) * 1000 })])
  reads.length = 0
  assert.equal(await watchReal(), 0, 'still open on Pacifica')
  assert.equal(reads.length, 0, 'the history is only read once the position is gone')

  positions.set(w, [])
  trades.set(w, [...trades.get(w)!, fill({ order: 9001, side: 'close_long', amount: 0.15, price: 69.38, pnl: -0.2314, at: (t - 100) * 1000 })])
  assert.equal(await watchReal(), 1)
  const row = db().prepare('SELECT closed_at, exit, pnl, close_reason, fill FROM live_orders WHERE id = ?').get(stopped) as { closed_at: number; exit: number; pnl: number; close_reason: string; fill: number }
  assert.deepEqual(row, { closed_at: t - 100, exit: 69.38, pnl: -0.23, close_reason: 'stop', fill: 70.9 })
  const close = stepsOf(w).find(s => s.job === 'close')!
  assert.deepEqual([close.text, close.money, close.account, close.ref?.orderId], ['The stop on my SOL long filled at $69.38: −$0.23 after fees.', -0.23, 'real', stopped])
  const notice = outbox(w).find(n => n.kind === 'close')!
  assert.deepEqual([notice.key, notice.title, notice.body], [`close:real:${stopped}`, 'Your agent’s SOL long hit its stop', 'Real money: closed at $69.38, −$0.23 after fees.'])
  assert.equal(await watchReal(), 0, 'once')

  // Closed by you through the app: a step, no notice.
  const yours = order({ orderId: 778, at: t - 250 })
  order({ orderId: 779, at: t - 120, who: 'you', reduceOnly: 1 })
  trades.set(w, [fill({ order: 778, side: 'open_long', amount: 0.15, price: 70.9, pnl: -0.0034, at: (t - 249) * 1000 }), fill({ order: 779, side: 'close_long', amount: 0.15, price: 71.6, pnl: 0.1016, at: (t - 119) * 1000 })])
  assert.equal(await watchReal(), 1)
  assert.equal((db().prepare('SELECT close_reason FROM live_orders WHERE id = ?').get(yours) as { close_reason: string }).close_reason, 'you')
  assert.ok(stepsOf(w).find(s => s.text === 'You closed my SOL long at $71.60: +$0.10 after fees.'))
  assert.equal(outbox(w).filter(n => n.kind === 'close').length, 1)

  // An order whose fill never shows: after ten minutes it's put down as never filled, quietly.
  const ghost = order({ orderId: 780, at: t - 900 })
  trades.set(w, [])
  assert.equal(await watchReal(), 0)
  assert.equal((db().prepare('SELECT close_reason FROM live_orders WHERE id = ?').get(ghost) as { close_reason: string }).close_reason, 'unfilled')
  assert.equal(stepsOf(w).filter(s => s.job === 'close').length, 2)
})

test('a guest who signs in brings the agent’s log, your corrections and the browsers that get notifications', () => {
  const guest = 'guest_pushtest'
  const wallet = 'SignedIn11111111111111111111111111111111111'
  ensureUser(guest)
  db()
    .prepare(
      `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo)
       VALUES (?, 'you', 'pac-SOL', 'SOL', 'perp', 'long', 3, 20, 50, 150, 2, 70, 49, 68.6, 72.8, 0.06, 0, 1, 'closed', 1, 2, 71, 0.06, 1.9, 'target', 71, 70)`,
    )
    .run(guest)
  const b = browser(90)
  push.subscribe(guest, b)
  coach.correct(guest, 'size', 12, 'practice')
  trader.passed(guest, 'practice', 'SOL', 'No.')
  assert.equal(adoptGuest(guest, wallet), true)
  assert.equal(push.walletOfEndpoint(b.endpoint), wallet)
  assert.equal(coach.correctionValues(wallet).size, 12)
  assert.ok(stepsOf(wallet).some(s => s.text === 'I passed on SOL: No.'))
  assert.equal(stepsOf(guest).length, 0)
})

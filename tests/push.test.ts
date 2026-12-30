import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { klineReply, uptrend } from './uptrend'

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
process.env.VAPID_SUBJECT = 'https://nacvik.xyz'
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const now = Date.now()
const MARK = 70.84
// In a 1-hour uptrend, its last closed 15-minute candle dipping to the average and holding: the trend entry fires.
const candles = uptrend(MARK, now)

/** Pacifica, per account: open positions and the trade history. */
const positions = new Map<string, Record<string, unknown>[]>()
const trades = new Map<string, Record<string, unknown>[]>()
const reads: string[] = []
const reply = (data: unknown) => new Response(JSON.stringify({ success: true, data, error: null, code: null }), { headers: { 'content-type': 'application/json' } })
/** Pacifica accounts by wallet, for calls (sized like the real trade on the account: lib/live/callsize.ts). */
const accounts = new Map<string, Record<string, unknown>>()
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
  if (/\/kline(\/mark)?\?/.test(url)) return reply(klineReply(candles, url))
  if (url.includes('/account?') && accounts.has(account)) return reply(accounts.get(account))
  // Asked beside the list before a trade is over: it says how many are open.
  if (url.includes('/account?') && positions.has(account)) return reply({ balance: '100', account_equity: '100', available_to_spend: '100', positions_count: positions.get(account)!.length })
  throw new Error(`blocked GET ${url}`)
}) as typeof fetch

const { db, now: nowSec } = await import('../lib/db')
const push = await import('../lib/push/notify')
const { pushDeps, drainPush, pausesPass, PACE } = await import('../lib/push/send')
const { ensureUser, positionsOf, tick, closePosition, openPosition } = await import('../lib/practice/book')
const { getMarket } = await import('../lib/markets/universe')
const { verdictDeps } = await import('../lib/agent/verdict')
const trader = await import('../lib/agent/trader')
const { stepsOf } = await import('../lib/agent/steps')
const { settle, watchReal } = await import('../lib/live/closes')
const { soon } = await import('../lib/live/history')
const { ensure: ensureLive } = await import('../lib/live/store')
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
  assert.deepEqual({ title: asks[0].title, body: asks[0].body, url: asks[0].url, until: asks[0].until }, { title: 'Your agent asks: long SOL', body: 'Real money: $12 at 3×, −$0.85 at its stop. It waits 10 minutes for your answer.', url: '/agent', until: expiresAt })

  // The words of the others.
  const fill = push.fillNotice({ account: 'real', id: 3, symbol: 'SOL', side: 'long', marginUsd: 3.55, leverage: 3, fill: 70.9, stop: 69.42 })
  assert.deepEqual([fill.title, fill.body], ['Your agent went long SOL', 'Real money: $3.55 at 3×, filled at $70.90, stop $69.42.'])
  const close = push.closeNotice({ account: 'practice', id: 4, symbol: 'ETH', side: 'short', reason: 'target', exit: 3012.5, pnl: 2.4 })
  assert.deepEqual([close.title, close.body, close.url], ['Your agent’s ETH short hit its take profit', 'Practice money: closed at $3,012.5, +$2.40 after fees.', '/agent/trades'])
  const stop = push.stopNotice({ day: Math.floor(nowSec() / 86_400), lossUsd: 10.5, limitUsd: 10 })
  assert.deepEqual([stop.title, stop.body, stop.url], ['Real trading stopped for today', 'Down $10.50, past the −$10 daily stop. It opens again at 00:00 UTC.', '/account'])
})

test('the engine sends: this server’s keys, the words, the urgency; one at a time per wallet; a gone browser is forgotten; a failing one is tried again', async () => {
  quiet()
  const w = 'SendWallet111111111111111111111111111111111'
  const a = browser(40)
  push.subscribe(w, a)
  deliveries.length = 0
  assert.deepEqual(await drainPush(), { sent: 1, dropped: 0 })
  assert.equal(deliveries.length, 1, 'the hello goes to the browser that just said yes, only')
  assert.equal(deliveries[0].endpoint, a.endpoint)
  assert.equal(deliveries[0].payload.title, 'Notifications are on')
  assert.deepEqual(deliveries[0].options.vapidDetails, { subject: 'https://nacvik.xyz', publicKey: PUBLIC, privateKey: process.env.VAPID_PRIVATE_KEY })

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

  // The push service's own trouble: tried again after a pause, each time, for as long as it's worth sending.
  const fill = (id: number) => push.notify(w, push.fillNotice({ account: 'practice', id, symbol: 'SOL', side: 'long', marginUsd: 100, leverage: 5, fill: 70.9, stop: 69.42 }))
  const last = () => outbox(w).at(-1)!
  answer = failWith(503)
  fill(4)
  gapPasses()
  deliveries.length = 0
  for (let i = 0; i < 3; i++) assert.deepEqual(await drainPush(), { sent: 0, dropped: 0 })
  assert.deepEqual([deliveries.length, last().status], [1, 'pending'], 'not at once')
  for (let i = 0; i < 25; i++) {
    pausesPass()
    await drainPush()
  }
  assert.deepEqual([deliveries.length, last().status, last().tries], [26, 'pending', 26])
  assert.deepEqual(subsOf(w), [b.endpoint], 'one notice tried again and again says little about a browser')
  answer = async () => ({ statusCode: 201 })
  pausesPass()
  assert.deepEqual(await drainPush(), { sent: 1, dropped: 0 })

  // Said no to for good, it isn't tried again; and one that's no longer worth sending isn't either.
  answer = failWith(413)
  fill(5)
  gapPasses()
  assert.deepEqual(await drainPush(), { sent: 0, dropped: 1 })
  assert.equal(last().status, 'failed')
  answer = failWith(503)
  fill(6)
  await drainPush()
  db().prepare('UPDATE push_outbox SET until = ? WHERE id = ?').run(nowSec() - 1, last().id)
  pausesPass()
  deliveries.length = 0
  await drainPush()
  assert.deepEqual([deliveries.length, last().status], [0, 'stale'])

  // An outage, however long, says nothing about a browser.
  for (let i = 0; i < PACE.maxFails + 10; i++) {
    fill(100 + i)
    await drainPush()
  }
  assert.deepEqual(subsOf(w), [b.endpoint])
  // Refused notice after notice: nobody is there any more. One that arrives in between starts it over.
  quiet()
  const refusedThen = async (n: number, from: number) => {
    answer = failWith(400)
    for (let i = 0; i < n; i++) {
      fill(from + i)
      await drainPush()
    }
  }
  await refusedThen(PACE.maxFails - 2, 200)
  answer = async () => ({ statusCode: 201 })
  fill(250)
  gapPasses()
  assert.deepEqual(await drainPush(), { sent: 1, dropped: 0 })
  gapPasses()
  await refusedThen(PACE.maxFails - 1, 300)
  assert.deepEqual(subsOf(w), [b.endpoint])
  await refusedThen(1, 350)
  assert.deepEqual(subsOf(w), [])
  answer = async () => ({ statusCode: 201 })
})

/** A wallet whose browsers have had their hello. */
function heard(w: string, ...browsers: ReturnType<typeof browser>[]) {
  for (const b of browsers) push.subscribe(w, b)
  db().prepare("UPDATE push_outbox SET status = 'none' WHERE wallet = ?").run(w)
}
const alertAt = (id: number, price: number) => push.alertNotice({ id, symbol: 'SOL', kind: 'level', price, was: 60, asked: nowSec() - 60, met: nowSec(), told: nowSec() })

test('one of your browsers is out of reach for a while: it still gets the notice, and the other hears it once', async () => {
  quiet()
  const w = 'TwoWallet1111111111111111111111111111111111'
  const [a, b] = [browser(70), browser(71)]
  heard(w, a, b)
  const to = () => deliveries.splice(0).map(d => [d.endpoint === a.endpoint ? 'a' : 'b', d.payload.title])
  answer = async endpoint => (endpoint === b.endpoint ? failWith(503)() : { statusCode: 201 })
  push.notify(w, push.askNotice({ account: 'real', id: 70, symbol: 'SOL', side: 'long', marginUsd: 12, leverage: 3, worstUsd: 0.85, expiresAt: nowSec() + 600 }))
  deliveries.length = 0
  assert.deepEqual(await drainPush(), { sent: 1, dropped: 0 })
  assert.deepEqual(to(), [['a', 'Your agent asks: long SOL'], ['b', 'Your agent asks: long SOL']])
  pausesPass()
  assert.deepEqual(await drainPush(), { sent: 0, dropped: 0 })
  assert.deepEqual(to(), [['b', 'Your agent asks: long SOL']])
  // It takes no turn from what comes next, which waits for its own pause alone.
  push.notify(w, push.fillNotice({ account: 'real', id: 71, symbol: 'SOL', side: 'long', marginUsd: 12, leverage: 3, fill: 70.9, stop: 69.42 }))
  gapPasses()
  answer = async () => ({ statusCode: 201 })
  pausesPass()
  assert.deepEqual(await drainPush(), { sent: 2, dropped: 0 })
  assert.deepEqual(to().sort(), [['a', 'Your agent went long SOL'], ['b', 'Your agent asks: long SOL'], ['b', 'Your agent went long SOL']])
  assert.deepEqual([outbox(w).filter(n => n.status === 'pending').length, push.pushCount(w)], [0, 2])
})

test('many alerts at one moment, or a push service that takes its time, hold up nobody else’s notices', async () => {
  quiet()
  // Hundreds of alerts, and an ask right after them.
  const many = Array.from({ length: 300 }, (_, i) => `Many${i}Wallet`)
  many.forEach((w, i) => {
    heard(w, browser(1_000 + i))
    push.notify(w, alertAt(1_000 + i, 58))
  })
  const w = 'AskWallet1111111111111111111111111111111111'
  heard(w, browser(80))
  push.notify(w, push.askNotice({ account: 'real', id: 80, symbol: 'SOL', side: 'long', marginUsd: 12, leverage: 3, worstUsd: 0.85, expiresAt: nowSec() + 600 }))
  deliveries.length = 0
  answer = () => new Promise(r => setTimeout(r, 50, { statusCode: 201 }))
  const began = Date.now()
  assert.deepEqual(await drainPush(), { sent: 301, dropped: 0 })
  assert.ok(Date.now() - began < 4_000)
  assert.ok(deliveries.findIndex(d => d.payload.kind === 'ask') < 5, 'it doesn’t wait for the hundreds before it')
  answer = async () => ({ statusCode: 201 })
})

const fillAt = (id: number) => push.fillNotice({ account: 'real', id, symbol: 'SOL', side: 'long', marginUsd: 12, leverage: 3, fill: 70.9, stop: 69.42 })
/** Every promise that can go on has gone on. */
const moment = () => new Promise(r => setImmediate(r))

test('an address that takes its time holds up nobody’s next notice, and gets each of its own once', async () => {
  quiet()
  const [slow, other] = ['SlowWallet111111111111111111111111111111111', 'NextWallet111111111111111111111111111111111']
  heard(slow, browser(90))
  heard(other, browser(91))
  const waiting: (() => void)[] = []
  answer = endpoint => (endpoint.endsWith('-90') ? new Promise(r => waiting.push(() => r({ statusCode: 201 }))) : Promise.resolve({ statusCode: 201 }))
  push.notify(slow, fillAt(90))
  push.notify(slow, alertAt(90, 58))
  deliveries.length = 0
  const first = drainPush()
  await moment()
  // What comes meanwhile goes at once. What's on its way isn't sent again, and the next of the same owner waits for it.
  push.notify(slow, alertAt(91, 57))
  push.notify(other, fillAt(91))
  push.notify(other, alertAt(92, 58))
  assert.deepEqual(await drainPush(), { sent: 2, dropped: 0 })
  assert.deepEqual(deliveries.map(d => d.endpoint.slice(-2)), ['90', '90', '91', '91'])
  assert.deepEqual(outbox(slow).slice(-3).map(n => n.status), ['sending', 'sending', 'pending'])
  for (let i = 0; i < 6; i++) {
    waiting.splice(0).forEach(done => done())
    await moment()
  }
  assert.deepEqual(await first, { sent: 3, dropped: 0 }, 'its second alert went after the first')
  assert.equal(deliveries.length, 5)
  answer = async () => ({ statusCode: 201 })
})

test('a push service that never answers is given up after twelve seconds, and tried again', async t => {
  quiet()
  const w = 'NeverWallet11111111111111111111111111111111'
  heard(w, browser(95))
  push.notify(w, fillAt(95))
  answer = () => new Promise(() => {})
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const going = drainPush()
  await moment()
  t.mock.timers.tick(12_000)
  assert.deepEqual(await going, { sent: 0, dropped: 0 })
  t.mock.timers.reset()
  assert.deepEqual([outbox(w).at(-1)!.status, subsOf(w).length], ['pending', 1])
  answer = async () => ({ statusCode: 201 })
  pausesPass()
  assert.deepEqual(await drainPush(), { sent: 1, dropped: 0 })
})

test('a crowd of alerts to a silent push service leaves the places of real trades free', async () => {
  quiet()
  const waiting: (() => void)[] = []
  answer = endpoint => (/-3\d{3}$/.test(endpoint) ? new Promise(r => waiting.push(() => r({ statusCode: 201 }))) : Promise.resolve({ statusCode: 201 }))
  for (let i = 0; i < 40; i++) {
    heard(`Crowd${i}Wallet`, browser(3_000 + i))
    push.notify(`Crowd${i}Wallet`, alertAt(3_000 + i, 58))
  }
  deliveries.length = 0
  const all = drainPush()
  await moment()
  assert.equal(waiting.length, 12, 'and no more than that at once')
  heard('TradeWallet', browser(96))
  push.notify('TradeWallet', fillAt(96))
  assert.deepEqual(await drainPush(), { sent: 1, dropped: 0 })
  while (waiting.length) {
    waiting.splice(0).forEach(done => done())
    await moment()
  }
  assert.deepEqual(await all, { sent: 40, dropped: 0 })
  answer = async () => ({ statusCode: 201 })
})

test('stopped in the middle of a send, the engine sends it as soon as it’s back, unless it’s too late for it', async () => {
  quiet()
  const w = 'StopWallet111111111111111111111111111111111'
  heard(w, browser(97))
  push.notify(w, alertAt(97, 58))
  push.notify(w, push.askNotice({ account: 'real', id: 97, symbol: 'SOL', side: 'long', marginUsd: 12, leverage: 3, worstUsd: 0.85, expiresAt: nowSec() - 5 }))
  db().prepare("UPDATE push_outbox SET status = 'sending' WHERE wallet = ? AND status = 'pending'").run(w)
  deliveries.length = 0
  assert.deepEqual(await drainPush(), { sent: 1, dropped: 0 })
  assert.deepEqual([deliveries.map(d => d.payload.kind), outbox(w).at(-1)!.status], [['alert'], 'stale'])
})

test('what a notice said, and which browser it was for, is gone ten minutes after it went out; that there was one stays', async () => {
  quiet()
  const w = 'SaidWallet1111111111111111111111111111111111'
  const [one, two] = [browser(301), browser(302)]
  push.subscribe(w, one)
  push.subscribe(w, two)
  push.notify(w, alertAt(301, 58))
  push.notify(w, { ...alertAt(302, 59), until: nowSec() + 7_200 })
  const old = (id: number) => db().prepare('UPDATE push_outbox SET at = at - 601 WHERE id = ?').run(id)
  const [first, second, sent, waits] = outbox(w)
  assert.deepEqual([first, second].map(r => [r.kind, r.endpoint]), [['hello', one.endpoint], ['hello', two.endpoint]])
  for (const r of [first, sent]) {
    old(r.id)
    db().prepare("UPDATE push_outbox SET status = 'sent', sent_at = ? WHERE id = ?").run(nowSec(), r.id)
  }
  old(waits.id)
  db().prepare("UPDATE push_outbox SET status = 'sent', sent_at = ? WHERE id = ?").run(nowSec(), second.id)
  push.forgetSaid()
  const now = outbox(w)
  for (const [i, r] of [first, sent].entries()) {
    const is = now.find(x => x.id === r.id)!
    assert.deepEqual([is.title, is.body, is.url, is.endpoint], ['', '', '', null], `${i}`)
    assert.deepEqual([is.key, is.kind, is.status], [r.key, r.kind, 'sent'], 'and it’s still known that there was one')
  }
  assert.equal(now.find(x => x.id === second.id)!.body, second.body, 'one that has only just gone out keeps them for a moment')
  assert.equal(now.find(x => x.id === waits.id)!.body, waits.body, 'and one that still has to go out as long as it takes')
  push.notify(w, alertAt(301, 58))
  assert.equal(outbox(w).length, 4, 'the same thing isn’t said again')
  // The engine sees to it by itself, once a minute.
  db().prepare('UPDATE push_outbox SET at = at - 601 WHERE id = ?').run(second.id)
  const t = Date.now
  Date.now = () => t() + 120_000
  try {
    await drainPush()
  } finally {
    Date.now = t
  }
  assert.equal(outbox(w).find(x => x.id === second.id)!.title, '')
})

test('a browser that says no more leaves no address behind, not in what it was told either', async () => {
  quiet()
  const w = 'GoneWallet1111111111111111111111111111111111'
  const [one, two] = [browser(311), browser(312)]
  push.subscribe(w, one)
  push.subscribe(w, two)
  db().prepare("UPDATE push_outbox SET status = 'sent', sent_at = ? WHERE wallet = ? AND endpoint = ?").run(nowSec(), w, one.endpoint)
  push.notify(w, { ...alertAt(311, 58), key: 'only~x', endpoint: one.endpoint })
  push.notify(w, { ...alertAt(312, 58), key: 'flying~x', endpoint: one.endpoint })
  db().prepare("UPDATE push_outbox SET status = 'sending' WHERE wallet = ? AND key = 'flying~x'").run(w)
  push.unsubscribe(one.endpoint)
  const rows = outbox(w).map(r => [r.key.split(':')[0], r.status, r.endpoint])
  // One on its way right now keeps it until it's known what became of it: without, a second try would go to your other browsers.
  assert.deepEqual(rows, [['hello', 'sent', null], ['hello', 'pending', two.endpoint], ['only~x', 'none', null], ['flying~x', 'sending', one.endpoint]])
  assert.deepEqual(subsOf(w), [two.endpoint])
  deliveries.length = 0
  await drainPush()
  assert.ok(!deliveries.some(d => d.payload.title.includes('58')), 'what was for that browser alone goes to no other')
  assert.equal(outbox(w).at(-1)!.status, 'none')
})

test('what one of your browsers still has to get, and its first notice, come before a crowd of your own alerts', async () => {
  quiet()
  const w = 'OrderWallet11111111111111111111111111111111'
  const [a, b] = [browser(98), browser(99)]
  heard(w, a, b)
  push.notify(w, fillAt(98))
  answer = async endpoint => (endpoint === b.endpoint ? failWith(503)() : { statusCode: 201 })
  gapPasses()
  await drainPush()
  answer = async () => ({ statusCode: 201 })
  for (let i = 0; i < 5; i++) push.notify(w, alertAt(400 + i, 58 - i))
  // And a third browser says yes, with a first notice of its own.
  push.subscribe(w, browser(63))
  pausesPass()
  deliveries.length = 0
  assert.deepEqual(await drainPush(), { sent: 7, dropped: 0 })
  assert.deepEqual([...new Set(deliveries.map(d => d.payload.kind))].map(kind => (kind === 'alert' ? kind : 'before')), ['before', 'before', 'alert'])
})

test('one of your browsers is silent: what the others get doesn’t wait for it', async () => {
  quiet()
  const w = 'LaptopWallet1111111111111111111111111111111'
  const [phone, laptop] = [browser(4_001), browser(4_002)]
  heard(w, phone, laptop)
  answer = async endpoint => (endpoint === laptop.endpoint ? failWith(503)() : { statusCode: 201 })
  for (let i = 0; i < 3; i++) {
    push.notify(w, fillAt(500 + i))
    gapPasses()
    await drainPush()
  }
  assert.equal(outbox(w).filter(n => n.status === 'pending' && n.endpoint === laptop.endpoint).length, 3)
  // It takes its time with the first of them, and price gets to a line of yours.
  let done = () => {}
  answer = endpoint => (endpoint === laptop.endpoint ? new Promise(r => (done = () => r({ statusCode: 201 }))) : Promise.resolve({ statusCode: 201 }))
  pausesPass()
  push.notify(w, alertAt(510, 58))
  deliveries.length = 0
  const going = drainPush()
  await moment()
  assert.ok(deliveries.some(d => d.endpoint === phone.endpoint && d.payload.kind === 'alert'))
  assert.equal(deliveries.filter(d => d.endpoint === laptop.endpoint && d.payload.kind === 'fill').length, 1, 'and it gets them one after another')
  answer = async () => ({ statusCode: 201 })
  for (let i = 0; i < 5; i++) {
    done()
    await moment()
  }
  // The one the alert is still waiting for on the laptop's side ends with the test's last answer.
  await going
  answer = async () => ({ statusCode: 201 })
})

test('what never went out goes before what’s tried again, whoever it’s for', async () => {
  quiet()
  const [old, late] = ['OldWallet1111111111111111111111111111111111', 'NewWallet1111111111111111111111111111111111']
  heard(old, browser(4_003))
  heard(late, browser(4_004))
  answer = failWith(503)
  push.notify(old, fillAt(520))
  await drainPush()
  answer = async () => ({ statusCode: 201 })
  push.notify(late, fillAt(521))
  pausesPass()
  deliveries.length = 0
  assert.deepEqual(await drainPush(), { sent: 2, dropped: 0 })
  assert.deepEqual(deliveries.map(d => d.endpoint.slice(-4)), ['4004', '4003'])
})

test('a browser that connects a wallet while a crowd is being told still gets its own', async () => {
  quiet()
  const waiting: (() => void)[] = []
  answer = endpoint => (/-5\d{3}$/.test(endpoint) ? new Promise(r => waiting.push(() => r({ statusCode: 201 }))) : Promise.resolve({ statusCode: 201 }))
  for (let i = 0; i < 12; i++) {
    heard(`Before${i}Wallet`, browser(5_000 + i))
    push.notify(`Before${i}Wallet`, alertAt(5_000 + i, 58))
  }
  const b = browser(4_005)
  heard('here_last', b)
  push.notify('here_last', alertAt(5_100, 58))
  deliveries.length = 0
  const going = drainPush()
  await moment()
  assert.equal(waiting.length, 12, 'it’s in the list, and waits for a place')
  push.subscribe('ConnectedWallet', b)
  db().prepare("UPDATE push_outbox SET wallet = 'ConnectedWallet' WHERE wallet = 'here_last' AND kind = 'alert'").run()
  waiting.splice(0).forEach(done => done())
  await going
  assert.ok(deliveries.some(d => d.endpoint === b.endpoint && d.payload.kind === 'alert'))
  assert.equal(outbox('ConnectedWallet').find(n => n.kind === 'alert')!.status, 'sent')
  answer = async () => ({ statusCode: 201 })
})

test('what comes while a long list is worked through isn’t behind all of it', async t => {
  quiet()
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  for (let i = 0; i < 60; i++) {
    heard(`Long${i}Wallet`, browser(6_000 + i))
    push.notify(`Long${i}Wallet`, alertAt(6_000 + i, 58))
  }
  const [a, b] = [browser(4_006), browser(4_007)]
  heard('LongTwoWallet', a, b)
  // Each send takes a while, and after some of them a second browser of somebody's still has to get a trade's notice.
  let n = 0
  answer = async () => {
    if (++n === 13) db().prepare("INSERT INTO push_outbox (wallet, kind, key, title, body, url, endpoint, tries, at, until) VALUES ('LongTwoWallet', 'close', 'c~x', 't', 'b', '/', ?, 1, ?, ?)").run(b.endpoint, nowSec(), nowSec() + 600)
    t.mock.timers.tick(400)
    return { statusCode: 201 }
  }
  deliveries.length = 0
  await drainPush()
  const place = deliveries.findIndex(d => d.payload.kind === 'close')
  assert.ok(place > 0 && place < 40, `it was number ${place} of ${deliveries.length}`)
  answer = async () => ({ statusCode: 201 })
})

test('a browser that gets a new address also gets what was waiting for the old one', async () => {
  quiet()
  const w = 'RenewWallet11111111111111111111111111111111'
  const [a, b, c] = [browser(60), browser(61), browser(62)]
  heard(w, a, b)
  push.notify(w, fillAt(60))
  answer = async endpoint => (endpoint === b.endpoint ? failWith(503)() : { statusCode: 201 })
  gapPasses()
  await drainPush()
  answer = async () => ({ statusCode: 201 })
  push.subscribe(w, c, b.endpoint)
  pausesPass()
  deliveries.length = 0
  assert.deepEqual(await drainPush(), { sent: 1, dropped: 0 })
  assert.deepEqual(deliveries.map(d => d.endpoint), [c.endpoint])
})

test('pacing: past 8 an hour they’re dropped; an ask past its expiry is never sent; with no keys nothing is sent', async () => {
  quiet()
  const w = 'PaceWallet111111111111111111111111111111111'
  push.subscribe(w, browser(50))
  db().prepare("UPDATE push_outbox SET status = 'sent', sent_at = ? WHERE wallet = ?").run(nowSec() - 3_000, w)
  for (let i = 0; i < 8; i++) {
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
    assert.equal(env.VAPID_SUBJECT, 'https://nacvik.xyz')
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

test('its practice trades reach your phone only when you asked to hear of them: your setup came up, with all you need to take it too', async () => {
  const w = 'SetupPush11111111111111111111111111111111111'
  ensureUser(w)
  db().prepare("UPDATE agents SET status = 'trading', learned = ?, updated_at = ? WHERE wallet = ?").run(JSON.stringify({ trades: 5, wins: 3, pnl: 4, best: [], mistakes: [], strategy, needed: 0 }), nowSec(), w)
  accounts.set(w, { balance: '500', account_equity: '500', available_to_spend: '500', available_to_withdraw: '500', taker_fee: '0.0004', positions_count: 0 })
  // What it waits for right now, before its next look: the same rules on the same candles say this one fits.
  const { watchingNow } = await import('../lib/agent/watching')
  assert.deepEqual(await watchingNow(w), { near: { id: 'pac-SOL', symbol: 'SOL', side: 'long', words: 'SOL fits its rules right now.' }, held: null })

  assert.equal(push.tellsPractice(w), false)
  push.tellPractice(w, true)
  push.tellPractice(w, true)
  assert.equal(push.tellsPractice(w), true)
  push.subscribe(w, browser(71))
  assert.equal(outbox(w)[0].body, 'You’ll hear when your setup comes up, when your agent asks, and when a stop or take profit fills.')
  assert.equal(await trader.agentTick(w), 1)
  const [p] = positionsOf(w, 'agent', 'open')
  const [, n, ...more] = outbox(w)
  assert.equal(more.length, 0)
  assert.deepEqual({ kind: n.kind, key: n.key, title: n.title, url: n.url, tag: n.tag }, { kind: 'setup', key: `setup:${p.id}`, title: 'Your setup: long SOL at $70.85', url: '/trade?m=pac-SOL', tag: `trade-practice-${p.id}` })
  assert.match(n.body, /^The 1-hour trend is up, and price dipped to its recent average and held\. Stop \$69\.\d\d, target \$7\d\.\d\d\. Your agent is in with practice money\.$/)
  assert.ok(n.until - nowSec() <= 1_800, 'half an hour on, price is somewhere else')
  // How it ended is on the page. Nobody asked to be told.
  trader.afterClose(tick(p, 69, null)!)
  assert.equal(outbox(w).length, 2)
  push.tellPractice(w, false)
  assert.equal(push.tellsPractice(w), false)
})

test('what holds it back is said with its time: a loss it waits after, a day whose practice trades are used up', async () => {
  const { watchingNow } = await import('../lib/agent/watching')
  const make = (w: string, over: object = {}) => {
    ensureUser(w)
    db().prepare("UPDATE agents SET status = 'trading', learned = ?, updated_at = ? WHERE wallet = ?").run(JSON.stringify({ trades: 5, wins: 3, pnl: 4, best: [], mistakes: [], strategy: { ...strategy, ...over }, needed: 0 }), nowSec(), w)
    accounts.set(w, { balance: '500', account_equity: '500', available_to_spend: '500', available_to_withdraw: '500', taker_fee: '0.0004', positions_count: 0 })
    return w
  }
  const lost = (at: number) => `${new Date(at * 1000).toISOString().slice(11, 16)} UTC.`
  const a = make('SetupHeldA1111111111111111111111111111111111')
  assert.equal(await trader.agentTick(a), 1)
  trader.afterClose(tick(positionsOf(a, 'agent', 'open')[0], 69, null)!)
  const at = positionsOf(a, 'agent', 'closed')[0].closed_at!
  const its = await watchingNow(a)
  assert.equal(its.held, `It waits 30 minutes after a loss, until ${lost(at + 1_800)}`)
  assert.equal(its.near?.symbol, 'SOL', 'and what it would wait for besides')
  assert.equal(await trader.agentTick(a), 0, 'which is so')
  // A page asks every half a minute, and a second page of the same account gets the same answer.
  assert.equal(await watchingNow(a), its)

  // On the pairs you named its day is your own: one trade, and it won.
  const b = make('SetupHeldB1111111111111111111111111111111111', { only: true, maxPerDay: 1 })
  assert.equal(await trader.agentTick(b), 1)
  trader.afterClose(tick(positionsOf(b, 'agent', 'open')[0], 74, null)!)
  assert.equal((await watchingNow(b)).held, 'It has made its one practice trade for today. It goes on at 00:00 UTC.')
  assert.equal(await trader.agentTick(b), 0)
  // Before it has a strategy there's nothing to say.
  ensureUser('SetupHeldC1111111111111111111111111111111111')
  assert.deepEqual(await watchingNow('SetupHeldC1111111111111111111111111111111111'), { near: null, held: null })
})

test('the page asks what it waits for, and whether you hear of it: only for the wallet that’s signed in', async () => {
  const nacl = (await import('tweetnacl')).default
  const bs58 = (await import('bs58')).default
  const { NextRequest } = await import('next/server')
  const { COOKIE, newChallenge, verifyChallenge } = await import('../lib/session')
  const [watch, route] = [await import('../app/api/agent/watch/route'), await import('../app/api/push/route')]
  const kp = nacl.sign.keyPair()
  const w = bs58.encode(kp.publicKey)
  const { nonce, message } = newChallenge(w, 'nacvik.test')
  const cookie = `${COOKIE}=${verifyChallenge(w, nonce, bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey)))}`
  const ask = (url: string, body?: object, who: string | null = cookie) => new NextRequest(`http://localhost${url}`, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), headers: { 'content-type': 'application/json', ...(who ? { cookie: who } : {}) } })
  const post = async (body: object, who?: null) => {
    const r = await route.POST(ask('/api/push', body, who))
    return { status: r.status, ...((await r.json()) as { ok?: boolean; practice?: boolean; error?: string }) }
  }
  const get = async (who?: null) => (await (await route.GET(ask('/api/push', undefined, who))).json()) as { practice: boolean; browsers: number }

  assert.equal((await watch.GET(ask('/api/agent/watch', undefined, null))).status, 401)
  assert.deepEqual(await (await watch.GET(ask('/api/agent/watch'))).json(), { near: null, held: null })

  assert.equal((await post({ action: 'practice', on: true }, null)).status, 401)
  assert.equal((await post({ action: 'practice', on: 'yes' })).status, 400)
  assert.equal((await get()).practice, false)
  assert.deepEqual(await post({ action: 'practice', on: true }), { status: 200, ok: true, practice: true })
  assert.equal((await get()).practice, true)
  assert.equal((await get(null)).practice, false)
  await post({ action: 'practice', on: false })

  // With the subscription itself: the first notice already says what you'll hear of. One that's refused changes nothing.
  assert.equal((await post({ action: 'subscribe', subscription: { endpoint: 'https://example.com/push', keys: {} }, practice: true })).status, 400)
  assert.deepEqual(await get(), { ...(await get()), practice: false, browsers: 0 })
  assert.equal((await post({ action: 'subscribe', subscription: browser(72), practice: true })).status, 200)
  assert.deepEqual([(await get()).practice, (await get()).browsers], [true, 1])
  assert.match(outbox(w)[0].body, /^You’ll hear when your setup comes up/)
  // A browser that only wanted the rest never turned the rest of them on, and doesn't turn it off.
  assert.equal((await post({ action: 'subscribe', subscription: browser(73) })).status, 200)
  assert.equal((await get()).practice, true)
})

test('the notice names the setup it came with, and says only what’s so', () => {
  const o = { id: 9, name: 'Breakout', symbol: 'SOL', side: 'long', entry: 60.14, stop: 59.24, target: 62.55, why: 'Price closed above its 24-hour high, $60.10.' }
  const n = push.setupNotice(o)
  assert.deepEqual([n.title, n.body], ['Breakout: long SOL at $60.14', 'Price closed above its 24-hour high, $60.10. Stop $59.24, target $62.55. Your agent is in with practice money.'])
  // One that leaves by a rule of yours has no target.
  assert.equal(push.setupNotice({ ...o, target: null }).body, 'Price closed above its 24-hour high, $60.10. Stop $59.24. Your agent is in with practice money.')
})

test('calls send no notices: no money moves, so nothing reaches your phone; they are sized like its real trades', async () => {
  const w = 'PracticePush1111111111111111111111111111111'
  ensureUser(w)
  db().prepare("UPDATE agents SET status = 'ready', learned = ?, updated_at = ? WHERE wallet = ?").run(JSON.stringify({ trades: 5, wins: 3, pnl: 4, best: [], mistakes: [], strategy, needed: 0 }), nowSec(), w)
  push.subscribe(w, browser(70))
  accounts.set(w, { balance: '500', account_equity: '500', available_to_spend: '500', available_to_withdraw: '500', taker_fee: '0.0004', positions_count: 0 })

  trader.setAgentStatus(w, 'trading')
  assert.equal(await trader.agentTick(w), 1)
  const [p] = positionsOf(w, 'agent', 'open')
  // Its strategy says 5× and 10% of the account; on $500 its real trade would be its own $25 at 3×, and so is the call.
  assert.equal(p.margin, 25)
  assert.equal(p.leverage, 3)

  // The engine marks it below its stop.
  const closed = tick(p, 69, null)!
  assert.equal(closed.reason, 'stop')
  trader.afterClose(closed)
  // Only the hello from turning notifications on.
  assert.deepEqual(
    outbox(w).map(n => n.kind),
    ['hello'],
  )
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
  // You added nine times as much on the exchange's own app and closed it all at once: a tenth of that is its result.
  const more = settle(long, [open, closing(73.7, 4.1, { amount: 1.5 })], none) as { exit: number; pnl: number }
  assert.deepEqual([more.exit, more.pnl], [73.7, 0.41])
  // You added as much a dollar lower: the exchange counts the stop from the average of both, 70.4, and its own went in at 70.9.
  const lower = { ...open, orderId: 3, price: 69.9, entry: 70.4, at: ms + 30_000 }
  const both = settle(long, [open, lower, closing(69.38, -0.3143, { amount: 0.3, entry: 70.4 })], none) as { entry: number; exit: number; pnl: number; reason: string }
  assert.deepEqual([both.entry, both.exit, both.pnl, both.reason], [70.9, 69.38, -0.24, 'stop'])
  // A short's take profit is below.
  const short = { side: 'short' as const, orderId: 5, stop: 72.3, target: 68, at }
  const sOpen = { ...open, orderId: 5, side: 'open_short' as const }
  assert.equal((settle(short, [sOpen, { ...sOpen, orderId: 6, side: 'close_short' as const, price: 67.95, pnl: 0.44, at: ms + 9_000 }], none) as { reason: string }).reason, 'target')
  const higher = { ...sOpen, orderId: 7, price: 71.9, entry: 71.4, at: ms + 5_000 }
  assert.equal((settle(short, [sOpen, higher, { ...sOpen, orderId: 6, side: 'close_short' as const, price: 72.4, amount: 0.3, entry: 71.4, pnl: -0.3087, at: ms + 9_000 }], none) as { pnl: number }).pnl, -0.23)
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
  assert.equal(notice.url, `/agent/trades/r${(t - 299) * 1000}`, 'it opens the trade, which goes by the fill that opened it')
  assert.ok(soon.has(w), 'and the account it plays back from is read next, not in two minutes')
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

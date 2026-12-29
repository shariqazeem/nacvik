import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Alerts on an indicator's signal: said every time it comes up, once each, by the same closed candles your agent trades by.
 * Set and taken back through the API, with a wallet and without one, and along to the wallet that connects. The exchange's
 * candles and the push service are answered here.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-setupalerts-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.SESSION_SECRET = 'test-only-secret-for-setup-alerts'
const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const pub = pair.publicKey.export({ format: 'jwk' })
process.env.VAPID_PUBLIC_KEY = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x!, 'base64url'), Buffer.from(pub.y!, 'base64url')]).toString('base64url')
process.env.VAPID_PRIVATE_KEY = pair.privateKey.export({ format: 'jwk' }).d!
process.env.VAPID_SUBJECT = 'https://nacvik.xyz'
after(() => fs.rmSync(dir, { recursive: true, force: true }))
globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`blocked ${String(input instanceof Request ? input.url : input)}`)
}) as typeof fetch

const load = async () => ({
  ...(await import('../lib/setupalerts')),
  ...(await import('../lib/agent/chartsetup')),
  alerts: await import('../lib/alerts'),
  push: await import('../lib/push/notify'),
  history: await import('../lib/markets/history'),
  read: await import('../lib/agent/read'),
  readymade: await import('../lib/agent/readymade'),
  route: await import('../app/api/alerts/route'),
  pushRoute: await import('../app/api/push/route'),
  session: await import('../lib/session'),
  db: (await import('../lib/db')).db(),
  NextRequest: (await import('next/server')).NextRequest,
})
type Kit = Awaited<ReturnType<typeof load>>
let kit: Kit | null = null
const all = async () => (kit ??= await load())

const [M15, H1, DAY] = [900_000, 3_600_000, 86_400_000]
/** Midnight, a few days before now: everything below runs from here on. */
const T0 = Math.floor(Date.now() / DAY) * DAY - 4 * DAY
let seq = 0
const wallet = () => `Wallet${++seq}`
const browser = (name = `b${++seq}`) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: Buffer.concat([Buffer.from([4]), crypto.randomBytes(64)]).toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } })
const told = (k: Kit, owner: string) => k.db.prepare("SELECT title, body, url, at, until FROM push_outbox WHERE wallet = ? AND kind = 'alert' ORDER BY at, id").all(owner) as { title: string; body: string; url: string; at: number; until: number }[]

/** Where price is at a moment (ms): a slow wave, so averages cross again and again. */
const wave = (ts: number) => 60 + 3 * Math.sin((2 * Math.PI * (ts - T0)) / (40 * H1))
let price: (ts: number) => number = wave
const candle = (ts: number, ms = M15) => {
  const steps = Array.from({ length: 5 }, (_, i) => price(ts + (ms * i) / 4))
  return { ts, o: steps[0], h: Math.max(...steps), l: Math.min(...steps), c: steps[4], v: 100 }
}
const from = (start: number, end: number, ms: number) => Array.from({ length: Math.ceil((end - start) / ms) }, (_, i) => candle(Math.ceil(start / ms) * ms + i * ms, ms)).filter(c => c.ts < end)
let asked: string[] = []
/** Pairs whose candles don't come. */
let down = new Set<string>()
/** Pairs whose newest candle isn't shown yet. */
let slow = new Set<string>()
/** Whether pages from further back come. */
let far = true
beforeEach(async () => {
  const k = await all()
  k.forgetSetupWatch()
  k.history.forgetHistory()
  for (const t of ['pac_m15', 'pac_m15_upto', 'pac_older', 'pac_older_upto']) if (k.db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(t)) k.db.exec(`DELETE FROM ${t}`)
  k.setupTable()
  k.db.exec('DELETE FROM setup_alerts')
  price = wave
  asked = []
  down = new Set()
  slow = new Set()
  far = true
  k.history.historyDeps.candles = async (symbol, start, end) => {
    asked.push(symbol)
    if (down.has(symbol)) throw new Error('no answer')
    return from(start, slow.has(symbol) ? end - M15 : end, M15)
  }
  k.history.historyDeps.older = async (_, tf, start, end) => {
    if (!far) throw new Error('no answer')
    return from(start, end, { '1h': H1, '4h': 4 * H1, '1d': DAY }[tf])
  }
  k.alerts.alertDeps.prices = async () => new Map(['SOL', 'kBONK', 'BTC', 'ETH'].map(s => [s, { price: 60, at: Date.now() }]))
})
const ready = (k: Kit, owner = wallet()) => (k.push.subscribe(owner, browser()), owner)
const by = (k: Kit, key: string) => k.chartBy(key)!
/** The engine's look, twenty seconds after each candle from one moment to another. */
async function run(k: Kit, start: number, end: number) {
  let n = 0
  for (let t = start; t <= end; t += M15) n += await k.watchSetups(t + 20_000)
  return n
}

test('every indicator that can be traded has words for an alert, both ways, and conditions behind them', async () => {
  const k = await all()
  const lengths: Partial<Record<string, string[]>> = { ema: ['21', '9x21', '9x21x200'], sma: ['50', '20x50', '20x50x200'], bollinger: ['20x2', '50x2.5'], supertrend: ['10x3', '7x2'], range: ['20', '55'], rsi: ['14', '7'], stochastic: ['14', '5'], 'stoch-rsi': ['14', '21'], mfi: ['14', '7'] }
  let n = 0
  for (const kind of k.CHART_KINDS)
    for (const at of lengths[kind] ?? [''])
      for (const tf of ['15m', '1h', '4h', '1d'] as const) {
        const s = k.chartBy(`${kind}${at}-${tf}-SOL`)
        if (kind === 'vwap' && tf === '1d') continue
        assert.ok(s, `${kind}${at}-${tf}`)
        const p = k.chartParts(s)
        for (const c of p.came) {
          const title = `SOL${c}`
          assert.match(title, /^SOL(: | closed )/)
          assert.ok(title.length <= 56, `${title} is ${title.length} long`)
          assert.doesNotMatch(`${title} ${p.hears}`, /undefined|NaN|buy|short|long\b/i)
        }
        assert.notEqual(p.came[0], p.came[1])
        const own = k.readymade.readySetup(k.chartKey(s), [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 10 }]).read.strategy.own
        assert.ok(own?.long?.length && own.short?.length, `${kind}${at}-${tf} waits for something each way`)
        n++
      }
  assert.ok(n > 80)
})

test('it’s said each time it comes up, once, at the close of its candle and at the price of that', async () => {
  const k = await all()
  const me = ready(k)
  k.askSetup(me, by(k, 'ema9x21-1h-SOL'), T0 / 1000)
  await run(k, T0 + H1, T0 + 80 * H1)
  // The same crossings, worked out here from hourly closes and nothing else.
  const closes = Array.from({ length: 1_000 }, (_, i) => T0 - 900 * H1 + i * H1).map(ts => ({ end: ts + H1, c: price(ts + H1) }))
  const ema = (n: number) => closes.reduce<number[]>((l, { c }) => [...l, l.length ? l[l.length - 1] + (c - l[l.length - 1]) * (2 / (n + 1)) : c], [])
  const [fast, slow] = [ema(9), ema(21)]
  const crossed = closes.flatMap(({ end }, i) => (i && end > T0 && end <= T0 + 80 * H1 && fast[i] > slow[i] !== fast[i - 1] > slow[i - 1] ? [{ end, up: fast[i] > slow[i] }] : []))
  assert.equal(crossed.length, 4, 'the wave turns every twenty hours')
  const got = told(k, me)
  assert.deepEqual(got.map(n => [n.at * 1000, n.title]), crossed.map(({ end, up }) => [end, `SOL: the 9 EMA crossed ${up ? 'above' : 'below'} the 21`]))
  assert.equal(got[0].body, `On the 1-hour chart, at $${price(crossed[0].end).toFixed(2)}.`)
  assert.equal(got[0].url, '/trade?m=pac-SOL&study=ema9x21-1h-SOL')
  assert.equal(got[0].until, got[0].at + 3_600, 'worth sending until the next candle')
  assert.deepEqual(k.setupsOf(me).map(a => [a.told! * 1000, a.side]), [[crossed[3].end, crossed[3].up ? 'long' : 'short']])
})

test('it says what your agent would have seen, on every candle, whatever the indicator', async () => {
  const k = await all()
  const seen: Record<string, number> = {}
  for (const key of ['ema21-15m-SOL', 'bollinger20x2-15m-SOL', 'rsi14-1h-SOL', 'macd-1h-SOL', 'range20-15m-SOL', 'stochastic14-15m-SOL', 'supertrend10x3-1h-SOL', 'vwap-15m-SOL', 'vwap-1h-SOL', 'vwap-4h-SOL', 'yesterday-1h-SOL']) {
    const me = ready(k)
    k.askSetup(me, by(k, key), T0 / 1000)
    const own = k.readymade.readySetup(key as never, [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 10 }]).read.strategy.own!
    const agent: [number, string][] = []
    for (let t = T0 + M15; t <= T0 + 45 * H1; t += M15) {
      await k.watchSetups(t + 20_000)
      const now = await k.read.ownOn('pac-SOL', own, t + 20_000)
      for (const side of ['long', 'short'] as const) if (now![side]!.began) agent.push([t / 1000, `SOL${k.chartParts(by(k, key)).came[side === 'long' ? 0 : 1]}`])
    }
    assert.deepEqual(told(k, me).map(n => [n.at, n.title]), agent, key)
    seen[key] = agent.length
    k.dropSetup(me, key)
  }
  assert.ok(Object.values(seen).filter(n => n > 0).length >= 7, `most of them came up: ${JSON.stringify(seen)}`)
})

/** The first time the 9/21 cross comes up after T0. */
const first = async (k: Kit) => {
  const me = ready(k)
  k.askSetup(me, by(k, 'ema9x21-1h-SOL'), T0 / 1000)
  await run(k, T0 + H1, T0 + 30 * H1)
  const [one] = told(k, me)
  k.dropSetup(me, 'ema9x21-1h-SOL')
  k.forgetSetupWatch()
  return one.at * 1000
}

test('stopped and started again, it says what came up meanwhile, and nothing twice', async () => {
  const k = await all()
  const C = await first(k)
  const [told1, away, later] = [ready(k), ready(k), ready(k)]
  k.askSetup(told1, by(k, 'ema9x21-1h-SOL'), C / 1000 - 7_200)
  await k.watchSetups(C + 20_000)
  assert.equal(told(k, told1).length, 1)
  // Forty minutes without the engine, and one who only asked after that candle had closed.
  k.askSetup(away, by(k, 'ema9x21-1h-SOL'), C / 1000 - 600)
  k.askSetup(later, by(k, 'ema9x21-1h-SOL'), C / 1000 + 300)
  k.forgetSetupWatch()
  assert.equal(await k.watchSetups(C + 40 * 60_000), 1)
  assert.deepEqual([told1, away, later].map(o => told(k, o).length), [1, 1, 0])
  assert.equal(told(k, away)[0].at * 1000, C, 'and it says when that was')
  assert.notEqual(price(C).toFixed(2), price(C + 30 * 60_000).toFixed(2))
  assert.equal(told(k, away)[0].body, `On the 1-hour chart, at $${price(C).toFixed(2)}.`, 'and the price it had then')
  // Longer than its candle: that isn't news any more.
  const old = ready(k)
  k.askSetup(old, by(k, 'ema9x21-1h-SOL'), C / 1000 - 600)
  k.forgetSetupWatch()
  await k.watchSetups(C + 3 * H1)
  assert.equal(told(k, old).length, 0)
  // From one look to the next: a candle belongs to one of them.
  const own = k.readymade.readySetup('ema9x21-1h-SOL', [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 10 }]).read.strategy.own!
  const between = async (after: number, upto: number) => (await k.read.cameUp('SOL', own, after, upto + 20_000))!.came.map(c => c.at)
  assert.deepEqual([await between(C - 2 * M15, C - M15), await between(C - M15, C), await between(C, C + M15)], [[], [C], []])
})

test('a daily one is still news hours later, and waits for the candles it reads from further back', async () => {
  const k = await all()
  // Down for weeks, then up: the daily average is crossed once.
  price = ts => (ts < T0 + 6 * H1 ? 80 - (ts - (T0 - 60 * DAY)) / DAY / 4 : 90)
  const me = ready(k)
  k.askSetup(me, by(k, 'ema21-1d-SOL'), (T0 + 12 * H1) / 1000)
  far = false
  await k.watchSetups(T0 + DAY + 20_000)
  await new Promise(r => setTimeout(r, 30))
  assert.equal(told(k, me).length, 0, 'not without knowing')
  far = true
  await k.watchSetups(T0 + DAY + 5 * H1)
  await new Promise(r => setTimeout(r, 30))
  await k.watchSetups(T0 + DAY + 5 * H1 + 3_000)
  assert.deepEqual(told(k, me).map(n => [n.title, n.at * 1000, n.body]), [['SOL closed above the 21 EMA', T0 + DAY, 'On the daily chart, at $90.00.']])
})

test('one that waits for candles from further back holds up none of the others on its pair, and misses nothing itself', async () => {
  const k = await all()
  const w = ready(k)
  k.askSetup(w, by(k, 'ema5x200-4h-SOL'), T0 / 1000)
  k.askSetup(w, by(k, 'rsi14-1h-SOL'), T0 / 1000)
  // The page never comes, and nobody says so: it's still on its way.
  let bring: () => void = () => {}
  const wait = new Promise<void>(done => (bring = done))
  k.history.historyDeps.older = async (_, tf, start, end) => (await wait, from(start, end, { '1h': H1, '4h': 4 * H1, '1d': DAY }[tf]))
  const rsi = () => told(k, w).filter(n => /RSI/.test(n.title)).length
  await run(k, T0 + M15, T0 + 2 * DAY)
  const [heard, alone] = [rsi(), ready(k)]
  assert.ok(heard > 1, `${heard} of the RSI's`)
  assert.equal(told(k, w).length, heard, 'and none of the other yet')
  // As many as with nothing else beside it.
  k.askSetup(alone, by(k, 'rsi14-1h-SOL'), T0 / 1000)
  k.forgetSetupWatch()
  k.db.exec("UPDATE setup_alerts SET told = NULL WHERE owner = '" + alone + "'")
  await run(k, T0 + M15, T0 + 2 * DAY)
  assert.equal(told(k, alone).length, heard)
  // Once it's here, everything since it was first looked at.
  bring()
  await new Promise(done => setImmediate(done))
  await run(k, T0 + 2 * DAY + M15, T0 + 2 * DAY + M15)
  const own = k.readymade.readySetup('ema5x200-4h-SOL', [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 10 }]).read.strategy.own!
  const came = (await k.read.cameUp('SOL', own, T0, T0 + 2 * DAY + M15 + 20_000))!.came
  assert.deepEqual(told(k, w).filter(n => /EMA/.test(n.title)).map(n => n.at), came.map(c => c.at / 1000))
})

test('a pair whose candles can’t be had is asked for every half minute, once for all that wait there, and holds up none of the others', async () => {
  const k = await all()
  const C = await first(k)
  const me = ready(k)
  for (const key of ['ema9x21-1h-BTC', 'macd-1h-BTC', 'rsi14-1h-BTC', 'ema9x21-1h-SOL']) k.askSetup(me, by(k, key), C / 1000 - 600)
  down = new Set(['BTC'])
  asked = []
  await k.watchSetups(C + 20_000)
  assert.deepEqual(asked.filter(s => s === 'BTC'), ['BTC'])
  assert.deepEqual(told(k, me).map(n => n.title), ['SOL: the 9 EMA crossed below the 21'])
  // Not again at every look: what fails costs as much as what comes.
  for (let s = 23; s < 50; s += 3) await k.watchSetups(C + s * 1000)
  assert.equal(asked.filter(s => s === 'BTC').length, 1)
  await k.watchSetups(C + 50_000)
  assert.equal(asked.filter(s => s === 'BTC').length, 2)
  // They come after all: it's said then.
  down = new Set()
  await k.watchSetups(C + 80_000)
  assert.ok(told(k, me).some(n => n.title === 'BTC: the 9 EMA crossed below the 21'))
  // Nothing new is asked for, nor read, until the next candle has closed. (One that reads further back had its page on its way.)
  await k.watchSetups(C + 83_000)
  asked = []
  let reads = 0
  const { cameUp } = k.setupDeps
  k.setupDeps.cameUp = (...a) => (reads++, cameUp(...a))
  for (let s = 86; s < 600; s += 60) await k.watchSetups(C + s * 1000)
  assert.deepEqual([asked, reads], [[], 0])
  await k.watchSetups(C + M15 + 20_000)
  k.setupDeps.cameUp = cameUp
  assert.equal(reads, 4, 'and then each is read once')
})

test('while the exchange doesn’t show the newest candle yet nothing is said, and then it is', async () => {
  const k = await all()
  const C = await first(k)
  const me = ready(k)
  // A pair nobody has read yet, on the same wave.
  k.askSetup(me, by(k, 'ema9x21-1h-BTC'), C / 1000 - 600)
  await k.watchSetups(C - M15 + 20_000)
  slow = new Set(['BTC'])
  await k.watchSetups(C + 9_000)
  await k.watchSetups(C + 30_000)
  assert.equal(told(k, me).length, 0)
  slow = new Set()
  assert.equal(await k.watchSetups(C + 55_000), 1)
  assert.equal(told(k, me)[0].at * 1000, C)
})

test('what couldn’t be written down is said at the next look, and holds up none of the others', async () => {
  const k = await all()
  const C = await first(k)
  const [me, other] = [ready(k), ready(k)]
  k.askSetup(me, by(k, 'ema9x21-1h-BTC'), C / 1000 - 600)
  k.askSetup(other, by(k, 'ema9x21-1h-SOL'), C / 1000 - 600)
  k.db.exec("CREATE TRIGGER no BEFORE UPDATE OF told ON setup_alerts WHEN new.key LIKE '%BTC' BEGIN SELECT RAISE(ABORT, 'locked'); END")
  await assert.rejects(k.watchSetups(C + 20_000), /locked/)
  k.db.exec('DROP TRIGGER no')
  const heard = () => [me, other].map(o => told(k, o).length)
  assert.deepEqual(heard(), [0, 1])
  assert.equal(await k.watchSetups(C + 23_000), 1)
  assert.deepEqual(heard(), [1, 1])
  assert.equal(await k.watchSetups(C + 26_000), 0)
})

test('taken back, what it still had to say goes out no more', async () => {
  const k = await all()
  const C = await first(k)
  const me = ready(k)
  for (const key of ['ema9x21-1h-SOL', 'ema9x21-1h-BTC']) k.askSetup(me, by(k, key), C / 1000 - 600)
  assert.equal(await k.watchSetups(C + 20_000), 2)
  const { id } = k.db.prepare("SELECT id FROM setup_alerts WHERE owner = ? AND key LIKE '%SOL'").get(me) as { id: number }
  const row = (key: string, status: string) => k.db.prepare("INSERT INTO push_outbox (wallet, kind, key, title, body, url, status, at, until) SELECT wallet, kind, ?, title, body, url, ?, at, until FROM push_outbox WHERE wallet = ? AND kind = 'alert' LIMIT 1").run(key, status, me)
  row(`study:${id}:${C / 1000}~one`, 'pending')
  row(`study:${id}:7`, 'sent')
  row(`study:${id}0:7`, 'pending')
  assert.equal(k.dropSetup(me, 'ema9x21-1h-SOL'), true)
  const its = Object.fromEntries((k.db.prepare("SELECT key, status FROM push_outbox WHERE wallet = ? AND kind = 'alert'").all(me) as { key: string; status: string }[]).map(r => [r.key.replace(`study:${id}:`, 'its ').replace(/^study:.*/, 'other'), r.status]))
  // Also to the one browser of yours that missed it. What went out has gone out, and the others still have theirs to say.
  assert.deepEqual(its, { [`its ${C / 1000}`]: 'stale', [`its ${C / 1000}~one`]: 'stale', 'its 7': 'sent', other: 'pending' })
  assert.equal(k.db.prepare("SELECT 1 FROM push_outbox WHERE wallet = ? AND status = 'pending' AND key LIKE 'study:%'").all(me).length, 2)
})

test('a look that takes its time isn’t joined by the next one', async () => {
  const k = await all()
  const C = await first(k)
  const me = ready(k)
  k.askSetup(me, by(k, 'ema9x21-1h-SOL'), C / 1000 - 600)
  let reads = 0
  const { cameUp } = k.setupDeps
  k.setupDeps.cameUp = async (...a) => {
    reads++
    await new Promise(done => setTimeout(done, 20))
    return cameUp(...a)
  }
  const both = await Promise.all([k.watchSetups(C + 20_000), k.watchSetups(C + 23_000)])
  k.setupDeps.cameUp = cameUp
  assert.deepEqual([both, reads], [[1, 0], 1])
  assert.equal(told(k, me).length, 1)
})

test('a crowd on one setup is told once each, and the pair is read once for all of them', async () => {
  const k = await all()
  const C = await first(k)
  const crowd = Array.from({ length: 450 }, () => ready(k))
  for (const o of crowd) k.askSetup(o, by(k, 'ema9x21-1h-SOL'), C / 1000 - 600)
  asked = []
  assert.equal(await k.watchSetups(C + 20_000), 450)
  assert.ok(crowd.every(o => told(k, o).length === 1))
  assert.ok(asked.length <= 1, `asked ${asked.length} times`)
  assert.equal(await k.watchSetups(C + 23_000), 0)
})

test('ten at once, one of each, for thirty days from when you were last here', async () => {
  const k = await all()
  const me = ready(k)
  const keys = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map(n => `rsi${n}-1h-SOL`)
  for (const key of keys) k.askSetup(me, by(k, key))
  assert.throws(() => k.askSetup(me, by(k, 'rsi15-1h-SOL')), /That’s 10 indicators you wait for\. Cancel one to add another\./)
  k.askSetup(me, by(k, keys[0]))
  assert.deepEqual(k.setupsOf(me).map(a => a.key), keys, 'asked for twice it’s still one')
  assert.equal(k.dropSetup(me, keys[0]), true)
  assert.equal(k.dropSetup(me, keys[0]), false)
  k.askSetup(me, by(k, 'rsi15-1h-SOL'))
  assert.equal(k.setupsOf(me).length, 10)
  // Here again after twenty days: another thirty from then.
  const t = Math.floor(Date.now() / 1000)
  k.db.prepare('UPDATE setup_alerts SET until = ? WHERE owner = ? AND done IS NULL').run(t + 10 * 86_400, me)
  k.keepSetups(me, t)
  const till = () => k.setupsOf(me).map(a => a.until)
  assert.deepEqual([...new Set(till())], [t + 30 * 86_400])
  // Written down once a day, however often you look.
  k.keepSetups(me, t + 86_000)
  assert.deepEqual([...new Set(till())], [t + 30 * 86_400])
  k.keepSetups(me, t + 86_500)
  assert.deepEqual([...new Set(till())], [t + 86_500 + 30 * 86_400])
  // Never here again: over, and one of the same can be asked for anew.
  k.db.prepare('UPDATE setup_alerts SET until = ? WHERE owner = ? AND done IS NULL').run(t - 5, me)
  k.keepSetups(me)
  assert.deepEqual(k.setupsOf(me), [], 'one that has run out isn’t kept by a visit')
  k.askSetup(me, by(k, 'rsi15-1h-SOL'))
  assert.equal(k.setupsOf(me).length, 1)
  await k.watchSetups()
  assert.equal((k.db.prepare('SELECT COUNT(*) AS n FROM setup_alerts WHERE owner = ? AND done IS NULL').get(me) as { n: number }).n, 1)
})

test('one that ran out a moment ago stays silent, before the tidying comes round as well', async () => {
  const k = await all()
  const C = await first(k)
  const [over, on] = [ready(k), ready(k)]
  for (const o of [over, on]) k.askSetup(o, by(k, 'ema9x21-1h-SOL'), C / 1000 - 900)
  await k.watchSetups(C - 100_000)
  // The tidying was a moment ago: the next one is minutes away.
  k.db.prepare('UPDATE setup_alerts SET until = ? WHERE owner = ?').run(C / 1000 - 10, over)
  await k.watchSetups(C + 20_000)
  assert.deepEqual([over, on].map(o => told(k, o).length), [0, 1])
})

test('there’s an end to how many there may be altogether, without a wallet and with one', async () => {
  const k = await all()
  const t = Math.floor(Date.now() / 1000)
  const fill = (name: string, n: number) => k.db.transaction(() => {
    const one = k.db.prepare("INSERT INTO setup_alerts (owner, key, at, until) VALUES (?, 'rsi14-1h-SOL', ?, ?)")
    for (let i = 0; i < n; i++) one.run(`${name}${i}`, t, t + 86_400)
  })()
  const s = by(k, 'rsi14-1h-SOL')
  fill('here_', k.MAX_TOGETHER - 1)
  assert.equal(k.askSetup('here_last', s).key, 'rsi14-1h-SOL')
  assert.throws(() => k.askSetup('here_late', s), /no room for more alerts without a wallet right now/)
  // The ones without a wallet take no room from the others.
  const you = ready(k)
  fill('Many', k.MAX_TOGETHER - 1)
  assert.equal(k.askSetup(you, s).key, 'rsi14-1h-SOL')
  assert.throws(() => k.askSetup(ready(k), s), /no room for more alerts right now/)
  // The one you have already isn't one more.
  assert.equal(k.askSetup(you, s).key, 'rsi14-1h-SOL')
})

type Got = { status: number; error?: string; alerts?: unknown[]; setups?: { key: string; told: number | null; side: string | null }[] }
const post = async (k: Kit, body: unknown, who?: string, route: { POST: (r: never) => Promise<Response> } = k.route as never): Promise<Got> => {
  const r = await route.POST(new k.NextRequest('http://localhost/api/alerts', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${++seq % 250}`, ...(who ? { cookie: `${k.session.COOKIE}=${k.session.sessionTokenFor(who)}` } : {}) } }) as never)
  return { status: r.status, ...((await r.json()) as object) }
}
const hello = (k: Kit, owner: string) => k.db.prepare("SELECT title, body, url FROM push_outbox WHERE wallet = ? AND kind = 'hello' ORDER BY id DESC").get(owner) as { title: string; body: string; url: string }

test('without a wallet: set, seen in the list, told, taken back, and the browser is forgotten a day later', async () => {
  const k = await all()
  const C = await first(k)
  const b = browser()
  const r = await post(k, { action: 'set', setup: 'ema9x21-1h-SOL', subscription: b })
  assert.deepEqual([r.status, r.setups?.map(s => s.key), r.alerts], [200, ['ema9x21-1h-SOL'], []])
  const me = k.push.walletOfEndpoint(b.endpoint)!
  assert.ok(k.alerts.isHere(me))
  assert.deepEqual({ ...hello(k, me) }, { title: 'Your alert is set', body: 'SOL, 9/21 EMA cross, the 1-hour chart. You’ll hear every time it comes up.', url: '/trade?m=pac-SOL&study=ema9x21-1h-SOL' })
  k.db.prepare('UPDATE setup_alerts SET at = ? WHERE owner = ?').run(C / 1000 - 600, me)
  await k.watchSetups(C + 20_000)
  assert.equal(told(k, me).length, 1)
  assert.deepEqual((await post(k, { action: 'list', endpoint: b.endpoint })).setups?.map(s => [s.key, s.told! * 1000, s.side]), [['ema9x21-1h-SOL', C, 'short']])
  assert.deepEqual((await post(k, { action: 'off', setup: 'ema9x21-1h-SOL', endpoint: b.endpoint })).setups, [])
  // Its address is kept for its alerts alone.
  const t = Math.floor(Date.now() / 1000)
  k.db.prepare('UPDATE push_subs SET at = ? WHERE wallet = ?').run(t - 90_000, me)
  k.alerts.forgetWatch()
  await k.alerts.watchAlerts(t)
  assert.ok(k.push.walletOfEndpoint(b.endpoint), 'an alert that ended a moment ago')
  k.db.prepare('UPDATE setup_alerts SET done = ? WHERE owner = ?').run(t - 90_000, me)
  k.alerts.forgetWatch()
  await k.alerts.watchAlerts(t)
  assert.equal(k.push.walletOfEndpoint(b.endpoint), null)
})

test('without a wallet a cancel comes among what became of your lines, and holds in that order', async () => {
  const k = await all()
  const b = browser()
  const { endpoint } = b
  const level = (price: number) => ({ kind: 'level', price })
  for (const setup of ['rsi14-1h-SOL', 'macd-4h-SOL']) await post(k, { action: 'set', setup, subscription: b })
  await post(k, { action: 'set', symbol: 'SOL', mark: level(58), subscription: b })
  const says = async (changes: unknown, who?: string) => {
    const r = await post(k, { action: 'drawn', changes, endpoint }, who)
    assert.equal(r.status, 200)
    const now = await post(k, { action: 'list', endpoint })
    return [(now.alerts as { price: number }[]).map(a => a.price), now.setups?.map(s => s.key)]
  }
  const word = [{ symbol: 'SOL', was: level(58), is: level(57) }, { setup: 'rsi14-1h-SOL' }, { setup: 'volume-1h-SOL' }, { symbol: 'SOL', was: level(57), is: level(56) }]
  assert.deepEqual(await says(word), [[56], ['macd-4h-SOL']])
  // Said once more as the page closes: it does no harm.
  assert.deepEqual(await says(word), [[56], ['macd-4h-SOL']])
  // A wallet has connected in another tab, and this page doesn't know it yet: what it takes back is the account's.
  const me = ready(k)
  k.askSetup(me, by(k, 'macd-4h-SOL'))
  assert.deepEqual(await says([{ setup: 'macd-4h-SOL' }], me), [[56], ['macd-4h-SOL']])
  assert.deepEqual(k.setupsOf(me), [])
  k.askSetup(me, by(k, 'macd-4h-SOL'))
  assert.deepEqual((await post(k, { action: 'off', setup: 'macd-4h-SOL' }, me)).setups, [])
})

test('one that stands keeps its browser, and without a browser it’s over', async () => {
  const k = await all()
  const b = browser()
  await post(k, { action: 'set', setup: 'rsi14-1h-SOL', subscription: b })
  const me = k.push.walletOfEndpoint(b.endpoint)!
  const t = Math.floor(Date.now() / 1000)
  k.db.prepare('UPDATE push_subs SET at = ? WHERE wallet = ?').run(t - 5 * 86_400, me)
  k.alerts.forgetWatch()
  await k.alerts.watchAlerts(t)
  assert.equal(k.push.walletOfEndpoint(b.endpoint), me)
  k.push.unsubscribe(b.endpoint)
  assert.deepEqual(k.setupsOn(me), [], 'nothing is shown as on that can’t reach you')
  await k.watchSetups()
  assert.deepEqual(k.setupsOf(me), [])
})

test('with a wallet: on all its devices, and what a browser asked for before goes along, once', async () => {
  const k = await all()
  const me = wallet()
  const [here, phone] = [browser(), browser()]
  await post(k, { action: 'set', setup: 'macd-4h-SOL', subscription: here })
  await post(k, { action: 'set', setup: 'rsi14-1h-SOL', subscription: here })
  const r = await post(k, { action: 'set', setup: 'macd-4h-SOL', subscription: phone }, me)
  assert.deepEqual([r.status, r.setups?.map(s => s.key)], [200, ['macd-4h-SOL']])
  assert.deepEqual({ ...hello(k, me) }, { title: 'Notifications are on', body: 'SOL, MACD cross, the 4-hour chart. You’ll hear every time it comes up, when your agent asks or opens a trade, and when a stop or take profit fills.', url: '/trade?m=pac-SOL&study=macd-4h-SOL' })
  k.db.prepare("UPDATE setup_alerts SET told = 5, side = 'long' WHERE owner = ?").run(me)
  // It connects in that browser, on any page. What the wallet had already goes on as it was.
  assert.equal((await post(k, { action: 'subscribe', subscription: here }, me, k.pushRoute as never)).status, 200)
  assert.deepEqual(k.setupsOf(me).map(a => [a.key, a.told]).sort(), [['macd-4h-SOL', 5], ['rsi14-1h-SOL', null]])
  assert.equal(k.push.walletOfEndpoint(here.endpoint), me)
  const got = await k.route.GET(new k.NextRequest('http://localhost/api/alerts', { headers: { cookie: `${k.session.COOKIE}=${k.session.sessionTokenFor(me)}` } }))
  assert.deepEqual(((await got.json()) as Got).setups?.map(s => s.key).sort(), ['macd-4h-SOL', 'rsi14-1h-SOL'])
  // Another wallet in the same browser gets none of them.
  const other = wallet()
  k.takeSetups(me, other)
  assert.equal((await post(k, { action: 'subscribe', subscription: here }, other, k.pushRoute as never)).status, 200)
  assert.deepEqual([me, other].map(o => k.setupsOf(o).length), [2, 0])
})

test('the wallet’s own has run out and isn’t tidied yet: the browser’s takes its place', async () => {
  const k = await all()
  const [b, me] = [browser(), ready(k)]
  k.askSetup(me, by(k, 'macd-4h-SOL'))
  k.db.prepare('UPDATE setup_alerts SET until = ? WHERE owner = ?').run(Math.floor(Date.now() / 1000) - 5, me)
  await post(k, { action: 'set', setup: 'macd-4h-SOL', subscription: b })
  assert.equal((await post(k, { action: 'subscribe', subscription: b }, me, k.pushRoute as never)).status, 200)
  assert.deepEqual([k.setupsOf(me).map(a => a.key), k.push.walletOfEndpoint(b.endpoint)], [['macd-4h-SOL'], me])
})

test('each time you open the chart they go on for another thirty days, with a wallet and without', async () => {
  const k = await all()
  const [b, me] = [browser(), ready(k)]
  await post(k, { action: 'set', setup: 'macd-4h-SOL', subscription: b })
  const here = k.push.walletOfEndpoint(b.endpoint)!
  k.askSetup(me, by(k, 'macd-4h-SOL'))
  const t = Math.floor(Date.now() / 1000)
  k.db.prepare('UPDATE setup_alerts SET until = ?').run(t + 10 * 86_400)
  const days = () => [here, me].map(o => Math.round((k.setupsOf(o)[0].until - t) / 86_400))
  await post(k, { action: 'off', setup: 'rsi14-1h-SOL', endpoint: b.endpoint })
  assert.deepEqual(days(), [10, 10])
  await post(k, { action: 'list', endpoint: b.endpoint })
  assert.deepEqual(days(), [30, 10])
  await k.route.GET(new k.NextRequest('http://localhost/api/alerts', { headers: { cookie: k.session.COOKIE + '=' + k.session.sessionTokenFor(me) } }))
  assert.deepEqual(days(), [30, 30])
})

test('what it turns away', async () => {
  const k = await all()
  const b = browser()
  // An alert is on one chart anyway: the key of a setup traded on that pair alone would only be a second name for it.
  for (const setup of ['volume-1h-SOL', 'rsi14-1h-SOL-only']) assert.deepEqual(await post(k, { action: 'set', setup, subscription: b }), { status: 400, error: 'That indicator has no signal to wait for.' })
  assert.deepEqual(await post(k, { action: 'set', setup: 'rsi14-1h-SOL' }), { status: 400, error: 'Turn notifications on first, so it can reach you.' })
  assert.deepEqual(await post(k, { action: 'set', setup: 'rsi14-1h-NOPE', subscription: b }), { status: 503, error: 'No price for NOPE right now. Try again in a moment.' })
  assert.equal(k.push.walletOfEndpoint(b.endpoint), null, 'and nothing is left of it')
  // As the exchange spells it, however it was asked for.
  assert.deepEqual((await post(k, { action: 'set', setup: 'rsi14-1h-KBONK', subscription: b })).setups?.map(s => s.key), ['rsi14-1h-kBONK'])
  // A session that ran out: these notices are the wallet's.
  const mine = browser()
  const me = wallet()
  k.push.subscribe(me, mine)
  assert.equal((await post(k, { action: 'set', setup: 'rsi14-1h-SOL', subscription: mine })).status, 401)
  assert.deepEqual(k.setupsOf(me), [])
})

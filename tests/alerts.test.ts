import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'

/**
 * Price alerts on what you drew: set, moved, taken back, and told once when price gets there, by the mark every few
 * seconds, by each minute's high and low, and by the minutes after a pause. With a wallet, and without one, when they
 * belong to a browser and go along once a wallet connects in it. The exchange and the push service are answered here.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-alerts-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.SESSION_SECRET = 'test-only-secret-for-alerts'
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
  ...(await import('../lib/alerts')),
  ...(await import('../lib/push/notify')),
  send: await import('../lib/push/send'),
  page: await import('../lib/alertplace'),
  drawing: await import('../lib/agent/marks'),
  route: await import('../app/api/alerts/route'),
  push: await import('../app/api/push/route'),
  marks: await import('../app/api/marks/route'),
  session: await import('../lib/session'),
  db: (await import('../lib/db')).db(),
  NextRequest: (await import('next/server')).NextRequest,
})
type Kit = Awaited<ReturnType<typeof load>>
let kit: Kit | null = null
const all = async () => (kit ??= await load())

const T = Math.floor(Date.now() / 1000 / 60) * 60
let seq = 0
const wallet = () => `Wallet${++seq}`
const browser = (name = `b${++seq}`) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: Buffer.concat([Buffer.from([4]), crypto.randomBytes(64)]).toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } })
const level = (price: number) => ({ kind: 'level' as const, price })
const told = (k: Kit, owner: string) => k.db.prepare("SELECT title, body, url, until, at FROM push_outbox WHERE wallet = ? AND kind = 'alert' ORDER BY id").all(owner) as { title: string; body: string; url: string; until: number; at: number }[]
const how = (k: Kit, owner: string) => (k.db.prepare('SELECT how FROM price_alerts WHERE owner = ? ORDER BY id').all(owner) as { how: string | null }[]).map(r => r.how)

/** The market the watch sees, when that was (ms), and the minutes it can read. */
let mark = new Map<string, number>()
let pricedAt = Infinity
let minutes: { ts: number; h: number; l: number }[] = []
let asked: [string, number, number][] = []
let down = false
/** Nobody answers when asked for prices. */
let silent = false
/** What the engine does beside its look is done. */
const beside = () => new Promise(r => setTimeout(r, 20))
beforeEach(async () => {
  const k = await all()
  k.forgetWatch()
  mark = new Map([['SOL', 60]])
  pricedAt = Infinity
  minutes = []
  asked = []
  down = silent = false
  k.alertDeps.prices = async () => {
    if (silent) throw new Error('no answer')
    return new Map([...mark].map(([symbol, price]) => [symbol, { price, at: pricedAt }]))
  }
  k.alertDeps.follow = () => undefined
  k.alertDeps.minutes = async (symbol, from, to) => {
    asked.push([symbol, from, to])
    if (down) throw new Error('no answer')
    return minutes
  }
  k.ensurePush()
  // Nothing of one test rings in the next.
  if (k.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'price_alerts'").get()) k.db.exec("UPDATE price_alerts SET done = 1, how = 'off' WHERE done IS NULL; DELETE FROM price_alerts_seen")
})

test('it waits for the side price has to come from, and a second tap on the same line is the same alert', async () => {
  const k = await all()
  const me = wallet()
  const below = k.setAlert(me, 'SOL', level(58.9), 60)
  assert.deepEqual([below.symbol, below.side, below.was, below.price], ['SOL', 'down', 60, 58.9])
  assert.equal(below.until - below.at, 30 * 86_400)
  assert.equal(k.setAlert(me, 'SOL', level(61), 60).side, 'up')
  assert.equal(k.setAlert(me, 'sol', level(58.9), 60.4).id, below.id)
  assert.deepEqual(k.alertsOf(me, 'SOL').map(a => a.price), [58.9, 61])
  assert.deepEqual(k.alertsOf(me, 'BTC'), [])
  assert.deepEqual(k.alertsOf(wallet()), [])
})

test('there’s nothing to wait for where price is, and nothing without a place on the chart', async () => {
  const k = await all()
  const me = wallet()
  assert.throws(() => k.setAlert(me, 'SOL', level(60.001), 60), /SOL is there right now/)
  for (const bad of [level(0), level(-3), level(NaN), { kind: 'fib', price: 50 }, { kind: 'trend', price: 50 }, { kind: 'trend', price: 50, price2: 51, t1: T, t2: T }, { kind: 'trend', price: 50, price2: 51, t1: 5, t2: T }] as never[]) assert.throws(() => k.setAlert(me, 'SOL', bad, 60))
  const back = k.setAlert(wallet(), 'SOL', { kind: 'trend', price: 50, price2: 52, t1: T, t2: T - 3_600 }, 60, T)
  assert.deepEqual([back.price, back.price2, back.t1, back.t2], [52, 50, T - 3_600, T])
  // A line that fell to nothing long ago.
  assert.throws(() => k.setAlert(me, 'SOL', { kind: 'trend', price: 50, price2: 10, t1: T - 7_200, t2: T - 3_600 }, 60, T), /run out of the chart/)
  assert.deepEqual(k.alertsOf(me), [])
})

test('fifty stand at once, and one taken back makes room', async () => {
  const k = await all()
  const me = wallet()
  for (let i = 0; i < k.MAX_ALERTS; i++) k.setAlert(me, 'SOL', level(10 + i / 10), 60)
  assert.throws(() => k.setAlert(me, 'SOL', level(9), 60), /That’s 50 alerts/)
  assert.equal(k.dropAlert(me, 'SOL', level(10)), true)
  assert.equal(k.dropAlert(me, 'SOL', level(10)), false)
  assert.equal(k.setAlert(me, 'SOL', level(9), 60).price, 9)
})

test('price gets there: told once, with what happened and the way to the line', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', level(58.9), 60.13, T)
  assert.equal(await k.watchAlerts(T + 3), 0)
  mark.set('SOL', 58.95)
  assert.equal(await k.watchAlerts(T + 6), 0)
  mark.set('SOL', 58.88)
  assert.equal(await k.watchAlerts(T + 3 * 3_600), 1)
  mark.set('SOL', 58)
  assert.equal(await k.watchAlerts(T + 3 * 3_600 + 3), 0)
  const [n, ...more] = told(k, me)
  assert.equal(more.length, 0)
  assert.equal(n.title, 'SOL got to your level at $58.90')
  assert.equal(n.body, 'It was at $60.13 when you asked, 3 hours before.')
  assert.equal(n.url, '/trade?m=pac-SOL&line=58.9')
  assert.deepEqual(k.alertsOf(me), [])
  assert.deepEqual(how(k, me), ['told'])
})

test('a zone at its near edge, a line where it is by then', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', { kind: 'zone', price: 62 }, 60, T)
  // Up a dollar an hour: 57 now, 59 in two hours.
  k.setAlert(me, 'SOL', { kind: 'trend', price: 55, price2: 56, t1: T - 7_200, t2: T - 3_600 }, 60, T)
  mark.set('SOL', 58.5)
  assert.equal(await k.watchAlerts(T + 3), 0)
  assert.equal(await k.watchAlerts(T + 7_200), 1)
  mark.set('SOL', 62.2)
  assert.equal(await k.watchAlerts(T + 7_203), 1)
  assert.deepEqual(told(k, me).map(n => n.title), ['SOL got to your line at $59.00', 'SOL got to your zone at $62.00'])
})

test('a price from before you asked is none, however late it comes', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', level(58.9), 60, T)
  k.setAlert(me, 'SOL', level(50), 60, T)
  k.drawn(me, 'SOL', level(50), level(51), null, [], T)
  // The web app had a newer one when you pressed: price has come up from there since.
  mark.set('SOL', 58.8)
  pricedAt = T * 1000 + 900
  assert.equal(await k.watchAlerts(T + 2), 0)
  assert.deepEqual(k.alertsOf(me).map(a => a.side), ['down', '?'])
  pricedAt = (T + 1) * 1000
  assert.equal(await k.watchAlerts(T + 5), 1)
  assert.deepEqual(k.alertsOf(me).map(a => [a.side, a.was]), [['down', 58.8]])
})

test('a spike between two looks counts, and in the minute you asked in what goes further than it had gone by then', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', level(58.9), 60, T + 20)
  k.setAlert(me, 'SOL', level(60.5), 60, T + 20)
  await k.watchAlerts(T + 21)
  const minute = (ts: number, h: number, l: number, t: number) => k.onMinute('SOL', { ts: ts * 1000, h, l }, t)
  const titles = () => told(k, me).map(n => n.title)
  // It had been lower and higher before you asked, and stays there for the rest of the minute.
  minute(T, 60.6, 58.5, T + 22)
  minute(T, 60.6, 58.5, T + 30)
  minute(T - 60, 99, 1, T + 31)
  k.onMinute('BTC', { ts: (T + 60) * 1000, h: 60.2, l: 1 }, T + 32)
  assert.deepEqual(titles(), [])
  minute(T, 60.6, 58.4, T + 40)
  assert.deepEqual(titles(), ['SOL got to your level at $58.90'])
  // The next one began after you asked: all of it counts.
  minute(T + 60, 60.49, 59, T + 70)
  minute(T + 60, 60.55, 59, T + 71)
  minute(T + 60, 60.58, 59, T + 72)
  assert.deepEqual(titles(), ['SOL got to your level at $58.90', 'SOL got to your level at $60.50'])
  assert.equal(await k.watchAlerts(T + 73), 2)
})

test('moved in the middle of a minute, it counts from there', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', level(58), 60, T + 5)
  await k.watchAlerts(T + 6)
  const minute = (l: number, t: number) => k.onMinute('SOL', { ts: T * 1000, h: 60.2, l }, t)
  minute(59.5, T + 7)
  minute(58.7, T + 20)
  k.drawn(me, 'SOL', level(58), level(58.9), 60, [], T + 30)
  await k.watchAlerts(T + 31)
  minute(58.7, T + 32)
  minute(58.7, T + 40)
  assert.deepEqual(told(k, me), [])
  minute(58.6, T + 41)
  assert.equal(told(k, me).length, 1)
})

test('taken back or moved a moment ago, the old place says nothing', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', level(58.9), 60, T)
  k.setAlert(me, 'SOL', level(58), 60, T)
  await k.watchAlerts(T + 1)
  k.dropAlert(me, 'SOL', level(58.9), T + 2)
  k.drawn(me, 'SOL', level(58), level(57), 60, [], T + 2)
  k.onMinute('SOL', { ts: (T + 60) * 1000, h: 60, l: 57.5 }, T + 61)
  assert.deepEqual(told(k, me), [])
  await k.watchAlerts(T + 62)
  k.onMinute('SOL', { ts: (T + 120) * 1000, h: 60, l: 56.9 }, T + 121)
  assert.deepEqual(told(k, me).map(n => n.title), ['SOL got to your level at $57.00'])
})

test('moved to the other side of price it waits from there, and onto price it’s over', async () => {
  const k = await all()
  const me = wallet()
  const { id } = k.setAlert(me, 'SOL', level(58), 60, T)
  assert.equal(k.drawn(me, 'SOL', level(58), level(63), 61, [], T + 9), null)
  const [up, ...more] = k.alertsOf(me)
  assert.deepEqual([up.id, up.side, up.was, up.at, up.price, more], [id, 'up', 61, T + 9, 63, []])
  // Nothing stands there any more.
  assert.equal(k.drawn(me, 'SOL', level(58), level(50), 61), null)
  assert.deepEqual(k.alertsOf(me).map(a => a.price), [63])
  assert.equal(k.drawn(me, 'SOL', level(63), level(61), 61), 'SOL is there right now. Its alert is off.')
  assert.deepEqual([k.alertsOf(me), how(k, me)], [[], ['off']])
})

test('a zone goes along with the edge price comes to first, and is over with price inside it', async () => {
  const k = await all()
  const me = wallet()
  const zone = (price: number, price2: number) => ({ kind: 'zone', price, price2 })
  k.setAlert(me, 'SOL', { kind: 'zone', price: 58 }, 60, T)
  k.drawn(me, 'SOL', zone(57, 58), zone(62, 63), 60)
  assert.deepEqual(k.alertsOf(me).map(a => [a.price, a.side]), [[62, 'up']])
  // With nobody to say where price is, it keeps its edge.
  k.drawn(me, 'SOL', zone(62, 63), zone(64, 66), null)
  assert.deepEqual(k.alertsOf(me).map(a => [a.price, a.side]), [[64, '?']])
  assert.equal(k.drawn(me, 'SOL', zone(64, 66), zone(59, 61), 60), 'SOL is in that zone right now. Its alert is off.')
  assert.deepEqual(k.alertsOf(me), [])
})

test('moved while no price can be read, it waits from the next one', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', level(58), 60, T)
  k.drawn(me, 'SOL', level(58), level(59.5), null, [], T + 5)
  assert.deepEqual(k.alertsOf(me).map(a => a.side), ['?'])
  // Until then nothing says which way it waits, whatever a minute did.
  mark.delete('SOL')
  await k.watchAlerts(T + 6)
  k.onMinute('SOL', { ts: (T + 60) * 1000, h: 61, l: 58 }, T + 61)
  mark.set('SOL', 59)
  assert.equal(await k.watchAlerts(T + 62), 0)
  assert.deepEqual([k.alertsOf(me).map(a => [a.side, a.was, a.at]), told(k, me).length], [[['up', 59, T + 62]], 0])
  mark.set('SOL', 59.6)
  assert.equal(await k.watchAlerts(T + 65), 1)
  assert.deepEqual(told(k, me).map(n => [n.title, n.body]), [['SOL got to your level at $59.50', 'It was at $59.00 when you asked, less than a minute before.']])
})

test('one that rang the moment its line was moved has rung', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', level(58), 60, T)
  mark.set('SOL', 57.9)
  await k.watchAlerts(T + 3)
  assert.equal(k.drawn(me, 'SOL', level(58), level(56), 57.9, [], T + 4), null)
  k.drawn(me, 'SOL', level(58), null, null, [], T + 5)
  k.drawn(me, 'SOL', null, level(58), 60, [], T + 6)
  assert.deepEqual([k.alertsOf(me), how(k, me), told(k, me).length], [[], ['told'], 1])
})

test('two at one place are one, and an alert another line holds too stays', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', level(58), 60, T)
  k.setAlert(me, 'SOL', level(57), 60, T)
  k.drawn(me, 'SOL', level(57), level(58), 60, [], T + 5)
  assert.deepEqual(k.alertsOf(me).map(a => a.price), [58])
  mark.set('SOL', 57.9)
  assert.equal(await k.watchAlerts(T + 9), 1)
  assert.equal(told(k, me).length, 1)
  mark.set('SOL', 60)
  k.setAlert(me, 'SOL', level(56), 60, T)
  k.drawn(me, 'SOL', level(56), null, null, [level(56), level(50)])
  assert.deepEqual(k.alertsOf(me).map(a => a.price), [56])
  k.drawn(me, 'SOL', level(56), null, null, [level(50)])
  assert.deepEqual(k.alertsOf(me), [])
  // A level and a zone's edge at the same price are two drawings, each with its own.
  k.setAlert(me, 'SOL', level(55), 60, T)
  k.setAlert(me, 'SOL', { kind: 'zone', price: 55 }, 60, T)
  assert.equal(k.alertsOf(me).length, 2)
})

test('an undo brings a line back with its alert, and one drawn anew at that place has none', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', level(58), 60, T)
  assert.equal(k.concerns(me, 'SOL', level(58), null), true)
  k.drawn(me, 'SOL', level(58), null, null, [], T + 10)
  assert.deepEqual([k.alertsOf(me), how(k, me)], [[], ['gone']])
  // Price has gone through meanwhile: it waits for the way back.
  assert.equal(k.concerns(me, 'SOL', null, level(58), T + 20), true)
  k.drawn(me, 'SOL', null, level(58), 57, [], T + 20)
  assert.deepEqual(k.alertsOf(me).map(a => [a.price, a.side, a.was, a.at]), [[58, 'up', 57, T + 20]])
  // One you took back yourself stays off.
  k.dropAlert(me, 'SOL', level(58), T + 30)
  assert.equal(k.concerns(me, 'SOL', null, level(58), T + 40), false)
  k.drawn(me, 'SOL', null, level(58), 57, [], T + 40)
  assert.deepEqual(k.alertsOf(me), [])
})

test('after a pause the minutes in between are read once, from where the last look was', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', level(58.9), 60, T)
  await k.watchAlerts(T + 2)
  await k.watchAlerts(T + 25)
  // The engine stops at T + 25 and is back twenty minutes later, with price where it was.
  asked = []
  k.forgetWatch()
  minutes = [{ ts: (T + 300) * 1000, h: 60, l: 59.4 }, { ts: (T + 360) * 1000, h: 60, l: 58.6 }]
  await k.watchAlerts(T + 1_225)
  await beside()
  assert.deepEqual(asked, [['SOL', T, T + 1_225]])
  assert.equal(told(k, me).length, 1)
  await k.watchAlerts(T + 1_228)
  await beside()
  assert.equal(asked.length, 1)
})

test('stopped again before those minutes could be read, it still reads them', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', level(58.9), 60, T)
  k.setAlert(me, 'SOL', level(50), 60, T)
  await k.watchAlerts(T + 2)
  await k.watchAlerts(T + 25)
  k.forgetWatch()
  down = true
  minutes = [{ ts: (T + 360) * 1000, h: 60, l: 58.6 }]
  await k.watchAlerts(T + 1_225)
  await beside()
  await k.watchAlerts(T + 1_250)
  k.forgetWatch()
  down = false
  asked = []
  await k.watchAlerts(T + 1_300)
  await beside()
  assert.deepEqual([asked, told(k, me).length], [[['SOL', T, T + 1_300]], 1])
  // All of it is read now: the next pause begins where the last look was.
  for (const t of [1_309, 1_318, 1_327]) await k.watchAlerts(T + t)
  k.forgetWatch()
  asked = []
  await k.watchAlerts(T + 1_400)
  await beside()
  assert.deepEqual(asked, [['SOL', T + 1_320, T + 1_400]])
})

test('a market whose minutes can’t be read holds up none of the others', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  mark.set('ODD', 5)
  k.alertDeps.minutes = async (symbol, from, to) => {
    asked.push([symbol, from, to])
    if (symbol === 'ODD') throw new Error('no such market')
    return [{ ts: (T + 360) * 1000, h: 60, l: 58.6 }]
  }
  k.setAlert(me, 'ODD', level(4), 5, T)
  k.setAlert(me, 'SOL', level(58.9), 60, T)
  k.setAlert(me, 'SOL', level(50), 60, T)
  await k.watchAlerts(T + 2)
  await k.watchAlerts(T + 25)
  k.forgetWatch()
  asked = []
  for (const t of [1_225, 1_228, 1_256, 1_259]) {
    await k.watchAlerts(T + t)
    await beside()
  }
  assert.deepEqual([asked.map(([symbol]) => symbol), told(k, me).length], [['ODD', 'SOL', 'ODD'], 1])
  // Taken off the exchange: half a day later it's asked for once more, and never again.
  mark.delete('ODD')
  const looks = async (from: number) => {
    asked = []
    for (const t of [0, 31, 62, 93]) {
      await k.watchAlerts(T + from + t)
      await beside()
    }
    return asked.filter(([symbol]) => symbol === 'ODD').length
  }
  assert.equal(await looks(1_259 + 43_200), 1)
  // And one you took back needs none of its minutes.
  mark.set('ODD', 5)
  assert.equal(await looks(50_000), 4)
  k.dropAlert(me, 'ODD', level(4))
  assert.equal(await looks(50_200), 0)
})

test('minutes that can’t be read are asked for again half a minute later, and what was asked after the pause needs none', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', level(58.9), 60, T)
  await k.watchAlerts(T + 2)
  await k.watchAlerts(T + 25)
  k.forgetWatch()
  asked = []
  down = true
  minutes = [{ ts: (T + 360) * 1000, h: 60, l: 58.6 }]
  await k.watchAlerts(T + 1_225)
  await beside()
  assert.deepEqual([asked.length, told(k, me).length], [1, 0])
  down = false
  await k.watchAlerts(T + 1_228)
  await beside()
  assert.equal(asked.length, 1)
  await k.watchAlerts(T + 1_256)
  await beside()
  assert.deepEqual([asked.length, told(k, me).length], [2, 1])
  // Nobody waited while it was away.
  k.forgetWatch()
  asked = []
  const later = wallet()
  k.setAlert(later, 'SOL', level(50), 60, T + 9_000)
  await k.watchAlerts(T + 9_002)
  await beside()
  assert.deepEqual(asked, [])
})

test('a phone that was off still gets it, and hears how long ago that was', async () => {
  const k = await all()
  const n = k.alertNotice({ id: 1, symbol: 'SOL', kind: 'level', price: 58.9, was: 60.13, asked: T, met: T + 7_200, told: T + 9_000 })
  assert.equal(n.body, 'It was at $60.13 when you asked, 2 hours before.')
  assert.deepEqual([n.at, n.until], [T + 7_200, T + 9_000 + 86_400])
  assert.match(k.alertNotice({ id: 1, symbol: 'SOL', kind: 'level', price: 58.9, was: 60.13, asked: T, met: T + 20, told: T + 20 }).body, /less than a minute before/)
  // The service worker, as the browser runs it.
  const on: Record<string, (e: unknown) => void> = {}
  const shown: { title: string; body: string; timestamp: number }[] = []
  const self = { addEventListener: (what: string, f: (e: unknown) => void) => (on[what] = f), registration: { showNotification: async (title: string, o: { body: string; timestamp: number }) => void shown.push({ title, body: o.body, timestamp: o.timestamp }) } }
  vm.runInNewContext(fs.readFileSync('public/sw.js', 'utf8'), { self, Date, URL, atob })
  const comes = (kind: string, ago: number, tag?: string) => on.push({ data: { json: () => ({ title: 'x', body: 'It was at $60.13.', url: '/', kind, tag, at: Date.now() / 1000 - ago }) }, waitUntil: () => null })
  comes('alert', 4)
  comes('alert', 9 * 60)
  comes('alert', 25 * 60)
  comes('alert', 4 * 3_600)
  comes('close', 4 * 3_600)
  // Not for one about what's still to come.
  comes('alert', 4 * 3_600, k.endingNotice({ n: 1, until: T, at: T }).tag)
  assert.deepEqual(shown.map(n => n.body), ['It was at $60.13.', 'It was at $60.13.', 'That was 25 minutes ago. It was at $60.13.', 'That was 4 hours ago. It was at $60.13.', 'It was at $60.13.', 'It was at $60.13.'])
  assert.ok(Math.abs(shown[3].timestamp - (Date.now() - 4 * 3_600_000)) < 5_000)
})

test('after thirty days it’s over without a word', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', level(58.9), 60, T - 30 * 86_400)
  mark.set('SOL', 50)
  assert.equal(await k.watchAlerts(T), 0)
  assert.deepEqual([told(k, me).length, how(k, me)], [0, ['late']])
})

test('a market without a price keeps waiting, and the others go on', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'GONE', level(5), 6, T)
  k.setAlert(me, 'SOL', level(58.9), 60, T)
  mark.set('SOL', 58)
  assert.equal(await k.watchAlerts(T + 3), 1)
  assert.deepEqual(k.alertsOf(me).map(a => a.symbol), ['GONE'])
})

// ---- the page's part ----

test('on the page an alert is found by where its mark stands', async () => {
  const { page } = await all()
  const mk = (kind: string, price: number, price2: number | null = null, t1: number | null = null, t2: number | null = null) => ({ kind, price, price2, t1, t2 }) as never
  assert.deepEqual(page.placeOf(mk('level', 58.9), null), { kind: 'level', price: 58.9 })
  assert.deepEqual(page.placeOf(mk('zone', 57, 58), 60), { kind: 'zone', price: 58 })
  assert.deepEqual(page.placeOf(mk('zone', 58, 57), 50), { kind: 'zone', price: 57 })
  assert.equal(page.placeOf(mk('zone', 57, 58), 57.5), null)
  assert.equal(page.placeOf(mk('zone', 57, 58), null), null)
  assert.equal(page.placeOf(mk('fib', 57, 58, 1, 2), 60), null)
  // A line whose second point was pulled past the first is kept in time order.
  assert.deepEqual(page.placeOf(mk('trend', 50, 51, 300, 200), 60), { kind: 'trend', price: 51, price2: 50, t1: 200, t2: 300 })
  assert.equal(page.placeOf(mk('note', 57), 60), null)
  const at = (kind: string, price: number, price2: number | null = null, t1: number | null = null, t2: number | null = null) => ({ id: 1, symbol: 'SOL', kind, price, price2, t1, t2, side: 'up', was: 1, at: 1, until: 2 }) as never
  const list = [at('level', 58.9), at('zone', 58), at('trend', 50, 51, 100, 200)]
  assert.ok(page.alertOn(list, mk('level', 58.9)))
  assert.equal(page.alertOn(list, mk('level', 58.91)), null)
  assert.equal(page.alertOn(list, mk('level', 58)), null)
  assert.ok(page.alertOn(list, mk('zone', 57, 58)))
  assert.ok(page.alertOn(list, mk('trend', 50, 51, 100, 200)))
  assert.equal(page.alertOn(list, mk('trend', 50, 51, 100, 260)), null)
  // Without a wallet the browser holds them against its own lines: those on none of them, on whatever market.
  const on = (symbol: string, m: object) => ({ symbol, ...m }) as never
  assert.deepEqual(page.strays(list, [on('SOL', mk('level', 58.9)), on('SOL', mk('zone', 57, 58)), on('BTC', mk('trend', 50, 51, 100, 200))]), [list[2]])
  const odd = { ...(list[0] as object), symbol: 'kBONK' } as never
  assert.deepEqual(page.strays([odd], [on('KBONK', mk('level', 58.9))]), [])
  assert.deepEqual(page.strays([odd], []), [odd])
})

// ---- the API ----

const call = async (k: Kit, api: { POST: Kit['route']['POST'] }, body: unknown, who: string | null = null, ip = '9.9.9.9') => {
  const headers = { 'content-type': 'application/json', 'x-forwarded-for': ip, ...(who ? { cookie: `${k.session.COOKIE}=${k.session.sessionTokenFor(who)}` } : {}) }
  const r = await api.POST(new k.NextRequest('http://localhost/api/x', { method: 'POST', headers, body: JSON.stringify(body) }))
  return { status: r.status, ...((await r.json()) as { error?: string; said?: string; alerts?: { price: number; symbol: string; side: string }[]; setups?: unknown[]; mark?: { id: number; price: number }; marks?: { id: number }[] }) }
}
const ask = async (k: Kit, body: unknown, who: string | null = null, ip?: string) => call(k, k.route, body, who, ip)
const draw = async (k: Kit, body: unknown, who: string) => call(k, k.marks, body, who)
const prices = (r: { alerts?: { price: number }[] }) => r.alerts?.map(a => a.price)
/** Levels on an account's chart, each with an alert if there's a browser for it. */
const levels = async (k: Kit, who: string, at: number[], subscription?: unknown) => {
  for (const price of at) {
    await draw(k, { symbol: 'SOL', price }, who)
    if (subscription) await ask(k, { action: 'set', symbol: 'SOL', mark: level(price), subscription }, who)
  }
}

test('without a wallet a browser sets one for itself, and the first notice says what it’s for', async () => {
  const k = await all()
  const b = browser()
  const { endpoint } = b
  assert.deepEqual((await ask(k, { action: 'list', endpoint })).alerts, [])
  assert.match((await ask(k, { action: 'set', symbol: 'SOL', mark: level(58.9) })).error!, /Turn notifications on first/)
  const r = await ask(k, { action: 'set', symbol: 'SOL', mark: level(58.9), subscription: b })
  assert.deepEqual([r.status, prices(r)], [200, [58.9]])
  const owner = k.walletOfEndpoint(endpoint)!
  assert.ok(k.isHere(owner))
  const hello = () => k.db.prepare("SELECT title, body, url FROM push_outbox WHERE wallet = ? AND kind = 'hello'").all(owner)
  assert.deepEqual(hello(), [{ title: 'Your alert is set', body: 'You’ll hear when SOL gets to $58.90.', url: '/trade?m=pac-SOL&line=58.9' }])
  // The next one is quiet, and belongs to the same browser. A zone waits at the edge that's nearer from here.
  assert.deepEqual(prices(await ask(k, { action: 'set', symbol: 'SOL', mark: { kind: 'zone', price: 56, price2: 57 }, subscription: b })), [58.9, 57])
  assert.equal(hello().length, 1)
  assert.match((await ask(k, { action: 'set', symbol: 'SOL', mark: { kind: 'zone', price: 59, price2: 61 }, subscription: b })).error!, /SOL is in that zone right now/)
  assert.match((await ask(k, { action: 'set', symbol: 'SOL', mark: { kind: 'fib', price: 50, price2: 55, t1: T - 60, t2: T }, subscription: b })).error!, /a level, a zone or a line/)
  assert.deepEqual(prices(await ask(k, { action: 'off', symbol: 'SOL', mark: { kind: 'zone', price: 56, price2: 57 }, endpoint })), [58.9])
  // It answers with all of them, on every market. Another browser sees nothing of it.
  mark.set('BTC', 90_000)
  assert.deepEqual(prices(await ask(k, { action: 'set', symbol: 'BTC', mark: level(80_000), subscription: b })), [58.9, 80_000])
  assert.deepEqual((await ask(k, { action: 'list', endpoint })).alerts?.map(a => [a.symbol, a.price]), [['SOL', 58.9], ['BTC', 80_000]])
  assert.deepEqual((await ask(k, { action: 'list', endpoint: browser().endpoint })).alerts, [])
})

test('without a wallet the browser says what became of a line, and its alert follows', async () => {
  const k = await all()
  const b = browser()
  const { endpoint } = b
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(58), subscription: b })
  const drawn = (was: unknown, is: unknown) => ask(k, { action: 'drawn', symbol: 'SOL', changes: [{ symbol: 'SOL', was, is }], endpoint })
  assert.deepEqual(prices(await drawn(level(58), level(57))), [57])
  // Said again, because the answer got lost: nothing changes by it.
  assert.deepEqual(prices(await drawn(level(58), level(57))), [57])
  assert.deepEqual(prices(await drawn(level(57), null)), [])
  assert.deepEqual(prices(await drawn(level(57), null)), [])
  assert.deepEqual(prices(await drawn(null, level(57))), [57])
  const there = await drawn(level(57), level(60))
  assert.deepEqual([there.said, there.alerts], ['SOL is there right now. Its alert is off.', []])
  // Nobody can say where price is: the line goes all the same.
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(58), subscription: b })
  silent = true
  assert.deepEqual((await drawn(level(58), level(56))).alerts?.map(a => [a.price, a.side]), [[56, '?']])
  assert.equal((await ask(k, { action: 'set', symbol: 'SOL', mark: level(50), subscription: b })).status, 503)
})

test('everything that became of a browser’s lines comes in one word, and holds in the order it happened', async () => {
  const k = await all()
  mark.set('BTC', 90_000)
  const b = browser()
  const { endpoint } = b
  for (const price of [58, 57, 56, 55]) await ask(k, { action: 'set', symbol: 'SOL', mark: level(price), subscription: b })
  await ask(k, { action: 'set', symbol: 'BTC', mark: level(80_000), subscription: b })
  const says = (...changes: { symbol?: string; was: unknown; is: unknown }[]) => ask(k, { action: 'drawn', symbol: 'SOL', changes: changes.map(c => ({ symbol: 'SOL', ...c })), endpoint })
  const stands = async () => (await ask(k, { action: 'list', endpoint })).alerts?.map(a => a.price).sort((x, y) => y - x)
  // Moved twice, taken away, taken away and brought back, and one on another market.
  const word = [
    { was: level(58), is: level(57.5) },
    { was: level(57.5), is: level(54) },
    { was: level(57), is: null },
    { was: level(56), is: null },
    { was: null, is: level(56) },
    { symbol: 'BTC', was: level(80_000), is: level(79_000) },
  ]
  assert.deepEqual(prices(await says(...word)), [54, 56, 55, 79_000])
  assert.deepEqual(k.alertsOf(k.walletOfEndpoint(endpoint)!).map(a => a.side), ['down', 'down', 'down', 'down'], 'each by the price of its own market')
  assert.deepEqual(await stands(), [79_000, 56, 55, 54])
  // Said once more as the page closes: it does no harm.
  await says(...word)
  assert.deepEqual(await stands(), [79_000, 56, 55, 54])
  // Taken back in between, for the place the line has by then. Another step back brings the line, and not what you took back.
  await says({ was: level(55), is: level(53) }, { was: level(53), is: null, ...{ off: true } }, { was: level(53), is: null }, { was: null, is: level(53) })
  assert.deepEqual(await stands(), [79_000, 56, 54])
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(55), subscription: b })
  // Nonsense among it is left out, and the rest holds.
  await says({ was: 'x', is: 7 }, { symbol: '../', was: level(55), is: null }, { was: level(54), is: null })
  assert.deepEqual(await stands(), [79_000, 56, 55])
  assert.equal((await ask(k, { action: 'drawn', symbol: 'SOL', changes: 'all of it', endpoint })).status, 200)
})

test('taken back without a session it doesn’t say it’s done', async () => {
  const k = await all()
  const me = wallet()
  await levels(k, me, [57], browser())
  const off = { action: 'off', symbol: 'SOL', mark: level(57) }
  assert.deepEqual(await ask(k, off).then(r => [r.status, r.error]), [401, 'Your wallet isn’t connected any more. Connect it again, then cancel the alert.'])
  assert.deepEqual(k.alertsOf(me).map(a => a.price), [57])
  // A browser that nobody knows has none: that's an answer.
  assert.deepEqual(await ask(k, { ...off, endpoint: browser().endpoint }).then(r => [r.status, r.alerts]), [200, []])
})

test('a wallet that connects while an alert is being set keeps its browser', async () => {
  const k = await all()
  const [me, b] = [wallet(), browser()]
  const real = k.alertDeps.prices
  k.alertDeps.prices = async () => (k.subscribe(me, b), real())
  const r = await ask(k, { action: 'set', symbol: 'SOL', mark: level(58), subscription: b })
  assert.deepEqual([r.status, r.error], [400, 'A wallet has just connected here. Set the alert once more.'])
  assert.deepEqual([k.walletOfEndpoint(b.endpoint), k.alertsOf(me)], [me, []])
  // Another tab of it asked first: both alerts are this browser's.
  const c = browser()
  const first = k.newHere()
  k.alertDeps.prices = async () => (k.subscribe(first, c), k.setAlert(first, 'SOL', level(57), 60), real())
  assert.deepEqual(prices(await ask(k, { action: 'set', symbol: 'SOL', mark: level(58), subscription: c })), [57, 58])
  assert.equal(k.walletOfEndpoint(c.endpoint), first)
  k.alertDeps.prices = real
})

test('when a wallet connects, only alerts that still stand on a line go along', async () => {
  const k = await all()
  const [me, b] = [wallet(), browser()]
  for (const price of [58, 57, 56]) await ask(k, { action: 'set', symbol: 'SOL', mark: level(price), subscription: b })
  // The one at 57 was moved to 55 without the server hearing of it. The one at 56 is in the account already.
  await draw(k, { symbol: 'SOL', price: 56, along: true }, me)
  const lines = [{ ...level(58), symbol: 'SOL' }, { ...level(55), symbol: 'SOL' }, { ...level(57), symbol: 'BTC' }]
  assert.equal((await call(k, k.push, { action: 'subscribe', subscription: b, lines }, me)).status, 200)
  assert.deepEqual(k.alertsOf(me).map(a => a.price), [58, 56])
  // A page that doesn't say what's drawn there: all of them come, and have a day (the next test).
  const [other, c] = [wallet(), browser()]
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(57), subscription: c })
  await call(k, k.push, { action: 'subscribe', subscription: c }, other)
  assert.deepEqual(k.alertsOf(other).map(a => a.price), [57])
  // The same when it's an alert that you set right after connecting which brings them.
  const [third, d] = [wallet(), browser()]
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(57), subscription: d })
  await draw(k, { symbol: 'SOL', price: 58 }, third)
  assert.deepEqual(prices(await ask(k, { action: 'set', symbol: 'SOL', mark: level(58), subscription: d, lines: [] }, third)), [58])
})

test('one that rang a moment before you connect still reaches you', async () => {
  const k = await all()
  const [me, b] = [wallet(), browser()]
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(58), subscription: b })
  const here = k.walletOfEndpoint(b.endpoint)!
  mark.set('SOL', 57.9)
  pricedAt = Date.now() + 5_000
  assert.equal(await k.watchAlerts(Math.floor(Date.now() / 1000) + 5), 1)
  await call(k, k.push, { action: 'subscribe', subscription: b, lines: [] }, me)
  assert.deepEqual([told(k, here).length, told(k, me).map(n => n.title)], [0, ['SOL got to your level at $58.00']])
  const sent: string[] = []
  k.send.pushDeps.send = async (sub, payload) => void sent.push(`${sub.endpoint === b.endpoint} ${(JSON.parse(payload) as { title: string }).title}`)
  await k.send.drainPush()
  assert.ok(sent.includes('true SOL got to your level at $58.00'), sent.join())
})

test('an account’s alerts are its lines’ alone: nothing a browser says of its own drawings moves them', async () => {
  const k = await all()
  const me = wallet()
  const b = browser()
  await levels(k, me, [57], b)
  const { endpoint } = b
  const says = async (who: string | null) => {
    for (const is of [null, level(56)]) await ask(k, { action: 'drawn', symbol: 'SOL', changes: [{ symbol: 'SOL', was: level(57), is }], endpoint }, who)
    return k.alertsOf(me).map(a => a.price)
  }
  assert.deepEqual(await says(me), [57])
  // What it takes back does: its page may not know yet that you've connected in another tab. The line stays, so an alert can stand on it again.
  const back = { action: 'drawn', changes: [{ symbol: 'SOL', was: level(57), is: null, off: true }], endpoint }
  await ask(k, back, me)
  assert.deepEqual(k.alertsOf(me), [])
  assert.deepEqual(prices(await ask(k, { action: 'set', symbol: 'SOL', mark: level(57), subscription: b }, me)), [57])
  // Your session has run out, and your agent's notices still come to this browser: what it asks for now would be your wallet's.
  assert.deepEqual(await says(null), [57])
  await ask(k, back)
  assert.deepEqual(k.alertsOf(me).map(a => a.price), [57])
  assert.deepEqual((await ask(k, { action: 'list', endpoint })).alerts, [])
  await ask(k, { action: 'off', symbol: 'SOL', mark: level(57), endpoint })
  const r = await ask(k, { action: 'set', symbol: 'SOL', mark: level(58), subscription: b })
  assert.deepEqual([r.status, r.error], [401, 'This browser’s notifications belong to your wallet. Connect it again, then set the alert.'])
  assert.deepEqual(k.alertsOf(me).map(a => a.price), [57])
  assert.equal(k.walletOfEndpoint(endpoint), me)
})

test('alerts whose lines never came along to the account have a day, and then they’re over', async () => {
  const k = await all()
  const me = wallet()
  const b = browser()
  for (const price of [58.9, 57, 56]) await ask(k, { action: 'set', symbol: 'SOL', mark: level(price), subscription: b })
  const beside = browser()
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(55), subscription: beside })
  const t = Math.floor(Date.now() / 1000)
  assert.equal((await call(k, k.push, { action: 'subscribe', subscription: b }, me)).status, 200)
  await draw(k, { symbol: 'SOL', price: 58.9, along: true }, me)
  await k.watchAlerts(t + 1)
  // The next one comes hours later, from a page opened again. The last never does.
  await k.watchAlerts(t + 50_000)
  await draw(k, { symbol: 'SOL', price: 57, along: true }, me)
  await k.watchAlerts(t + 50_400)
  await k.watchAlerts(t + 86_000)
  assert.deepEqual(k.alertsOf(me).map(a => a.price), [58.9, 57, 56])
  await k.watchAlerts(t + 86_402)
  assert.deepEqual([k.alertsOf(me).map(a => a.price), how(k, me)], [[58.9, 57], [null, null, 'gone']])
  // Those stay for good, and so does one without a wallet: only its own browser knows its lines.
  await k.watchAlerts(t + 200_000)
  await k.watchAlerts(t + 300_000)
  assert.deepEqual([k.alertsOf(me).length, k.alertsOf(k.walletOfEndpoint(beside.endpoint)!).length], [2, 1])
})

test('a line that comes along is there once, also when that’s said twice', async () => {
  const k = await all()
  const me = wallet()
  const marks = () => k.drawing.marksOf(me, 'SOL').map(m => [m.kind, m.price])
  const zone = { symbol: 'SOL', kind: 'zone', price: 59, price2: 58, along: true }
  const note = { symbol: 'SOL', kind: 'note', price: 58, t1: T, text: 'watch this', along: true }
  for (const m of [zone, zone, note, note, { symbol: 'SOL', price: 58, along: true }, { symbol: 'SOL', price: 58, along: true }]) assert.equal((await draw(k, m, me)).status, 200)
  assert.deepEqual(marks(), [['zone', 58], ['note', 58], ['level', 58]])
  // Drawn by hand, two of them are two.
  await draw(k, { symbol: 'SOL', price: 58 }, me)
  assert.equal(marks().length, 4)
  assert.match((await draw(k, { symbol: 'SOL', kind: 'zone', price: 50, price2: 70, along: true }, me)).error!, /most of the chart/)
})

test('with a wallet a line and its alert change in one step, whichever device it was', async () => {
  const k = await all()
  const me = wallet()
  const b = browser()
  const { mark } = await draw(k, { symbol: 'SOL', price: 58 }, me)
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(58), subscription: b }, me)
  // Another device moves the line, and knows nothing of the alert.
  const moved = await draw(k, { id: mark!.id, symbol: 'SOL', price: 57 }, me)
  assert.deepEqual([moved.mark!.price, prices(moved), moved.said], [57, [57], undefined])
  // Two steps back, pressed quickly: the line it was, and then none.
  const back = await draw(k, { id: moved.mark!.id, symbol: 'SOL', price: 58 }, me)
  assert.deepEqual(prices(await draw(k, { id: back.mark!.id, remove: true, symbol: 'SOL' }, me)), [])
  assert.deepEqual(k.alertsOf(me), [])
  // Drawn anew there, it has none. Brought back by an undo, it has.
  const anew = await draw(k, { symbol: 'SOL', price: 58 }, me)
  assert.deepEqual(prices(anew), [])
  await draw(k, { id: anew.mark!.id, remove: true, symbol: 'SOL' }, me)
  const undone = await draw(k, { symbol: 'SOL', price: 58, back: true }, me)
  assert.deepEqual(prices(undone), [58])
  // Onto price: over, and it says so.
  const onto = await draw(k, { id: undone.mark!.id, symbol: 'SOL', price: 60 }, me)
  assert.deepEqual([onto.said, onto.alerts], ['SOL is there right now. Its alert is off.', []])
  // Somebody else's line is nobody's to move, and its alert stays.
  const theirs = wallet()
  const their = await draw(k, { symbol: 'SOL', price: 55 }, theirs)
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(55), subscription: browser() }, theirs)
  assert.equal((await draw(k, { id: their.mark!.id, symbol: 'SOL', price: 50 }, me)).status, 400)
  await draw(k, { id: their.mark!.id, remove: true, symbol: 'SOL' }, me)
  assert.deepEqual([k.alertsOf(theirs).map(a => a.price), k.drawing.marksOf(theirs, 'SOL').length], [[55], 1])
})

test('no alert goes on a line that another device has moved meanwhile', async () => {
  const k = await all()
  const me = wallet()
  const b = browser()
  const { mark } = await draw(k, { symbol: 'SOL', price: 58 }, me)
  await draw(k, { id: mark!.id, symbol: 'SOL', price: 57 }, me)
  assert.match((await ask(k, { action: 'set', symbol: 'SOL', mark: level(58), subscription: b }, me)).error!, /has been moved or removed meanwhile/)
  assert.deepEqual([k.alertsOf(me), k.walletOfEndpoint(b.endpoint)], [[], null])
  const zone = { kind: 'zone', price: 55, price2: 56 }
  const line = { kind: 'trend', price: 50, t1: T - 7_200, price2: 52, t2: T - 3_600 }
  for (const m of [zone, line]) {
    await draw(k, { symbol: 'SOL', ...m }, me)
    assert.equal((await ask(k, { action: 'set', symbol: 'SOL', mark: m, subscription: b }, me)).status, 200)
  }
  assert.deepEqual(k.alertsOf(me).map(a => [a.kind, a.price]), [['zone', 56], ['trend', 50]])
  // A line pulled so that its points change places is kept in time order, and its alert with it.
  const kept = k.drawing.marksOf(me, 'SOL').find(m => m.kind === 'trend')!
  const r = await draw(k, { id: kept.id, symbol: 'SOL', price: 53, price2: 51, t1: T - 1_800, t2: T - 5_400 }, me)
  assert.deepEqual(k.alertsOf(me).filter(a => a.kind === 'trend').map(a => [a.price, a.t1, a.price2, a.t2]), [[51, T - 5_400, 53, T - 1_800]])
  assert.ok(k.page.alertOn(k.alertsOf(me), r.mark as unknown as Parameters<Kit['page']['alertOn']>[1]))
})

test('after a silence of the stream its minutes are read, and in between nothing is', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  k.setAlert(me, 'SOL', level(58), 60, T - 600)
  const candle = (ts: number) => ({ ts: ts * 1000, h: 60.1, l: 59.9 })
  await k.watchAlerts(T)
  await beside()
  asked = []
  // About once a second, for a minute: nothing is owed.
  for (let s = 0; s < 60; s++) k.onStream('SOL', candle(T + Math.floor(s / 60) * 60), T + s)
  for (let s = 0; s <= 60; s += 3) await k.watchAlerts(T + s)
  await beside()
  assert.deepEqual(asked, [])
  // Forty seconds of nothing while prices kept coming, and a spike in them that no price showed.
  minutes = [{ ts: (T + 60) * 1000, h: 60.1, l: 57.5 }]
  for (let s = 63; s <= 99; s += 3) await k.watchAlerts(T + s)
  k.onStream('SOL', candle(T + 60), T + 100)
  k.onStream('BTC', candle(T + 60), T + 100)
  await k.watchAlerts(T + 102)
  await beside()
  assert.deepEqual(asked, [['SOL', T, T + 100]])
  assert.deepEqual(told(k, me).map(n => n.title), ['SOL got to your level at $58.00'])
  // Hours later, with an alert there again: the time without one isn't a silence.
  await k.watchAlerts(T + 105)
  k.setAlert(me, 'SOL', level(57), 60, T + 7_200)
  await k.watchAlerts(T + 7_203)
  asked = []
  k.onStream('SOL', candle(T + 7_200), T + 7_204)
  await k.watchAlerts(T + 7_206)
  await beside()
  assert.deepEqual(asked, [])
})

test('a market that has no price yet when the engine is back is still read back to where it stopped', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  mark.set('BTC', 90_000)
  k.setAlert(me, 'SOL', level(58), 60, T - 600)
  k.setAlert(me, 'BTC', level(80_000), 90_000, T - 600)
  await k.watchAlerts(T)
  k.forgetWatch()
  // Five minutes away, and the first list of prices has only one of them.
  mark.delete('SOL')
  asked = []
  for (let s = 300; s <= 360; s += 3) await k.watchAlerts(T + s)
  await beside()
  assert.deepEqual(asked.map(a => a[0]), ['BTC'])
  mark.set('SOL', 60)
  minutes = [{ ts: (T + 120) * 1000, h: 60.1, l: 57.5 }]
  await k.watchAlerts(T + 363)
  await beside()
  assert.deepEqual(asked.at(-1), ['SOL', T, T + 363], 'from where it stopped, not from the last look at the others')
  assert.deepEqual(told(k, me).map(n => n.title), ['SOL got to your level at $58.00'])
})

test('an undo never goes past fifty', async () => {
  const k = await all()
  const me = wallet()
  k.setAlert(me, 'SOL', level(58), 60)
  k.drawn(me, 'SOL', level(58), null, null)
  for (let i = 0; i < k.MAX_ALERTS; i++) k.setAlert(me, 'SOL', level(10 + i / 10), 60)
  k.drawn(me, 'SOL', null, level(58), 60)
  assert.equal(k.alertsOf(me).length, k.MAX_ALERTS)
  k.dropAlert(me, 'SOL', level(10))
  k.drawn(me, 'SOL', null, level(58), 60)
  assert.deepEqual([k.alertsOf(me).length, k.alertsOf(me).some(a => a.price === 58)], [k.MAX_ALERTS, true])
})

test('with notifications off everywhere an alert still goes where its line goes', async () => {
  const k = await all()
  const me = wallet()
  const b = browser()
  const { mark } = await draw(k, { symbol: 'SOL', price: 58 }, me)
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(58), subscription: b }, me)
  k.unsubscribe(b.endpoint)
  silent = true
  assert.deepEqual((await draw(k, { id: mark!.id, symbol: 'SOL', price: 57 }, me)).alerts, [])
  assert.deepEqual(k.alertsOf(me).map(a => [a.price, a.side]), [[57, '?']])
})

test('a market the exchange writes with a small letter has alerts too', async () => {
  const k = await all()
  const me = wallet()
  mark.set('kBONK', 0.02)
  const { mark: line } = await draw(k, { symbol: 'kBONK', price: 0.019 }, me)
  const r = await ask(k, { action: 'set', symbol: 'kBONK', mark: level(0.019), subscription: browser() }, me)
  assert.deepEqual([r.status, r.alerts?.map(a => a.symbol)], [200, ['kBONK']])
  assert.deepEqual(prices(await draw(k, { id: line!.id, symbol: 'kBONK', price: 0.018 }, me)), [0.018])
  mark.set('kBONK', 0.0179)
  assert.equal(await k.watchAlerts(), 1)
  assert.deepEqual(told(k, me).map(n => [n.title, n.url]), [['kBONK got to your level at $0.018', '/trade?m=pac-kBONK&line=0.018']])
})

test('a wallet connects in that browser: its alerts go along, once', async () => {
  const k = await all()
  const b = browser()
  const me = wallet()
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(58.9), subscription: b })
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(57), subscription: b })
  const here = k.walletOfEndpoint(b.endpoint)!
  await k.watchAlerts()
  k.setAlert(me, 'SOL', level(57), 60)
  const r = await k.push.POST(new k.NextRequest('http://localhost/api/push', { method: 'POST', headers: { 'content-type': 'application/json', cookie: `${k.session.COOKIE}=${k.session.sessionTokenFor(me)}` }, body: JSON.stringify({ action: 'subscribe', subscription: b }) }))
  assert.equal(r.status, 200)
  assert.deepEqual(k.alertsOf(me).map(a => a.price).sort(), [57, 58.9])
  assert.deepEqual(k.alertsOf(here), [])
  // Price gets there before the engine has looked again: it's told to the wallet.
  k.onMinute('SOL', { ts: Date.now() + 1_000, h: 60, l: 58.8 })
  assert.deepEqual([told(k, here).length, told(k, me).length], [0, 1])
  // The same when the first tap after connecting is another alert.
  const c = browser()
  const you = wallet()
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(58), subscription: c })
  await levels(k, you, [56])
  assert.deepEqual((await ask(k, { action: 'set', symbol: 'SOL', mark: level(56), subscription: c }, you)).alerts?.map(a => a.price).sort(), [56, 58])
  // From one wallet to another nothing goes along.
  const other = wallet()
  k.takeAlerts(me, other)
  assert.deepEqual(k.alertsOf(other), [])
})

test('with a wallet: this browser rings from now on, or the ones that already do', async () => {
  const k = await all()
  const me = wallet()
  await levels(k, me, [58.9, 57])
  assert.match((await ask(k, { action: 'set', symbol: 'SOL', mark: level(58.9) }, me)).error!, /Turn notifications on first/)
  const b = browser()
  assert.equal((await ask(k, { action: 'set', symbol: 'SOL', mark: level(58.9), subscription: b }, me)).status, 200)
  assert.equal(k.walletOfEndpoint(b.endpoint), me)
  const [hello] = k.db.prepare("SELECT title, body FROM push_outbox WHERE wallet = ? AND kind = 'hello'").all(me) as { title: string; body: string }[]
  assert.equal(hello.title, 'Notifications are on')
  assert.equal(hello.body, 'You’ll hear when SOL gets to $58.90, when your agent asks or opens a trade, and when a stop or take profit fills.')
  assert.equal((await ask(k, { action: 'set', symbol: 'SOL', mark: level(57) }, me)).alerts?.length, 2)
  const got = await k.route.GET(new k.NextRequest('http://localhost/api/alerts?symbol=SOL', { headers: { cookie: `${k.session.COOKIE}=${k.session.sessionTokenFor(me)}` } }))
  assert.equal(((await got.json()) as { alerts: unknown[] }).alerts.length, 2)
  // Notifications off on the only browser: nothing says it would ring. With the next one set, all of them stand again.
  k.unsubscribe(b.endpoint)
  assert.deepEqual((await ask(k, { action: 'list' }, me)).alerts, [])
  assert.equal((await ask(k, { action: 'set', symbol: 'SOL', mark: level(57), subscription: browser() }, me)).alerts?.length, 2)
})

test('what the API turns away, and nothing is left standing by it', async () => {
  const k = await all()
  const b = browser()
  assert.match((await ask(k, { action: 'set', symbol: 'SO L', mark: level(1), subscription: b })).error!, /Which market/)
  assert.equal((await ask(k, { action: 'set', symbol: 'NOPE', mark: level(1), subscription: b })).status, 503)
  assert.match((await ask(k, { action: 'fly', symbol: 'SOL' })).error!, /Set an alert/)
  assert.match((await ask(k, { action: 'set', symbol: 'SOL', mark: { kind: 'level' }, subscription: b })).error!, /needs a price/)
  const standing = () => (k.db.prepare('SELECT COUNT(*) AS n FROM price_alerts WHERE done IS NULL').get() as { n: number }).n
  const before = standing()
  const r = await ask(k, { action: 'set', symbol: 'SOL', mark: level(58.9), subscription: { endpoint: 'https://example.com/x', keys: b.keys } })
  assert.equal(r.status, 400)
  assert.equal(standing(), before)
  let last = 200
  for (let i = 0; i < 121; i++) last = (await ask(k, { action: 'set', symbol: 'SOL', mark: level(1) }, null, '7.7.7.7')).status
  assert.equal(last, 429)
  // Moving lines about uses up none of that.
  assert.equal((await ask(k, { action: 'drawn', symbol: 'SOL', changes: [{ symbol: 'SOL', was: level(1), is: level(2) }], endpoint: b.endpoint }, null, '7.7.7.7')).status, 200)
  // A new wallet every time is still the same address.
  const wallets = [wallet(), wallet(), wallet()]
  const codes = new Set<number>()
  for (let i = 0; i < 600; i++) codes.add((await ask(k, { action: 'set', symbol: 'SOL', mark: {} }, wallets[i % 3], '7.7.7.8')).status)
  assert.deepEqual([...codes], [400])
  assert.equal((await ask(k, { action: 'set', symbol: 'SOL', mark: {} }, wallet(), '7.7.7.8')).status, 429)
  assert.equal((await ask(k, { action: 'set', symbol: 'SOL', mark: {} }, wallets[0], '7.7.7.9')).status, 400)
})

test('alerts nobody can hear end, and there’s a limit to all of them together', async () => {
  const k = await all()
  const b = browser()
  const t = Math.floor(Date.now() / 1000)
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(58), subscription: b })
  const owner = k.walletOfEndpoint(b.endpoint)!
  await k.watchAlerts(t)
  assert.equal(k.alertsOf(owner).length, 1)
  // Its push service says it's gone, or it was never there.
  k.unsubscribe(b.endpoint)
  await k.watchAlerts(t + 200)
  assert.equal(k.alertsOf(owner).length, 1)
  await k.watchAlerts(t + 301)
  assert.deepEqual([k.alertsOf(owner), how(k, owner)], [[], ['off']])
  const me = wallet()
  await levels(k, me, [58])
  const one = k.db.prepare("INSERT INTO price_alerts (owner, symbol, kind, price, side, was, at, until) VALUES (?, 'SOL', 'level', 10, 'down', 60, ?, ?)")
  k.db.transaction(() => {
    for (let i = 0; i < k.MAX_TOGETHER; i++) one.run(`here_${i}`, t, t + 86_400)
  })()
  const sets = async (who: string | null) => (await ask(k, { action: 'set', symbol: 'SOL', mark: level(58), subscription: browser() }, who)).error
  assert.match((await sets(null))!, /Connect one to set yours/)
  assert.equal(await sets(me), undefined)
  // The engine gets through all of them in one look, and lets go of what has no browser.
  const looks = async (at: number) => {
    // The work it takes, not the time that passes: the tests beside this one take their share of that.
    const began = process.cpuUsage()
    await k.watchAlerts(at)
    const { user, system } = process.cpuUsage(began)
    assert.ok(user + system < 2_000_000, `${Math.round((user + system) / 1_000)} ms`)
  }
  const standing = () => (k.db.prepare('SELECT COUNT(*) AS n FROM price_alerts WHERE done IS NULL').get() as { n: number }).n
  await looks(t + 700)
  assert.equal(standing(), 1)
  // As many with a wallet: those without one still have room, and the engine has time to look for all their lines.
  k.db.transaction(() => {
    for (let i = 1; i < k.MAX_TOGETHER; i++) one.run(`Many${i}`, t, t + 86_400)
  })()
  const you = wallet()
  await levels(k, you, [58])
  assert.match((await sets(you))!, /no room for more alerts right now/)
  assert.equal(await sets(null), undefined)
  await looks(t + 1_100)
  assert.equal(standing(), k.MAX_TOGETHER + 1)
})

// ---- the sending ----

test('an alert goes out at once: before the others, past what they may send in an hour, and without holding them up', async () => {
  const k = await all()
  const me = wallet()
  k.subscribe(me, browser())
  const sent: string[] = []
  k.send.pushDeps.send = async (_, payload) => void sent.push((JSON.parse(payload) as { title: string }).title)
  const t = Math.floor(Date.now() / 1000)
  k.db.prepare('DELETE FROM push_outbox').run()
  const reached = (price: number) => k.notify(me, k.alertNotice({ id: 1_000 + price, symbol: 'SOL', kind: 'level', price, was: 60, asked: t - 900, met: t, told: t }))
  // Two of them, and your agent asks right after: it waits for neither.
  reached(59)
  reached(58)
  k.notify(me, { kind: 'ask', key: 'a1', title: 'Your agent asks', body: 'x', url: '/', until: t + 600 })
  await k.send.drainPush()
  assert.deepEqual(sent.splice(0), ['Your agent asks', 'SOL got to your level at $59.00', 'SOL got to your level at $58.00'])
  // Its hour is used up.
  for (let i = 0; i < k.send.PACE.perHour; i++) k.db.prepare("INSERT INTO push_outbox (wallet, kind, key, title, body, url, status, at, until, sent_at) VALUES (?, 'fill', ?, 'old', '', '/', 'sent', ?, ?, ?)").run(me, `old:${i}`, t, t, t)
  k.notify(me, { kind: 'close', key: 'c1', title: 'A close', body: 'x', url: '/', until: t + 600 })
  reached(57)
  await k.send.drainPush()
  assert.deepEqual(sent.splice(0), ['SOL got to your level at $57.00'])
  // Somebody heard of as many alerts in this hour, the last one just now: the close comes at once all the same.
  const other = wallet()
  k.subscribe(other, browser())
  k.db.prepare('DELETE FROM push_outbox').run()
  for (let i = 0; i < k.send.PACE.perHour; i++) k.db.prepare("INSERT INTO push_outbox (wallet, kind, key, title, body, url, status, at, until, sent_at) VALUES (?, 'alert', ?, 'old', '', '/', 'sent', ?, ?, ?)").run(other, `old:${i}`, t, t, Math.floor(Date.now() / 1000))
  k.notify(other, { kind: 'close', key: 'c2', title: 'A close', body: 'x', url: '/', until: t + 600 })
  await k.send.drainPush()
  assert.deepEqual(sent, ['A close'])
})

test('alerts stay on for thirty days from each visit, and a day before they end your phone says so, once', async () => {
  const k = await all()
  const DAY = 86_400
  const me = wallet()
  const b = browser()
  await call(k, k.push, { action: 'subscribe', subscription: b }, me)
  const here = browser()
  const t = Math.floor(Date.now() / 1000)
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(50), subscription: here })
  const { askSetup } = await import('../lib/setupalerts')
  const { chartBy } = await import('../lib/agent/chartsetup')
  await draw(k, { symbol: 'SOL', price: 50 }, me)
  k.setAlert(me, 'SOL', level(50), 60, t)
  askSetup(me, chartBy('rsi14-1h-SOL')!, t)
  const visitor = k.walletOfEndpoint(here.endpoint)!
  const until = (o: string) => k.alertsOf(o).map(a => a.until)
  assert.deepEqual([until(me), until(visitor)].map(u => Math.round((u[0] - t) / DAY)), [30, 30])
  // Three weeks later you open Trade: everything goes on from there, whichever way you wait for it.
  k.db.prepare('UPDATE price_alerts SET until = until - ? WHERE owner IN (?, ?)').run(21 * DAY, me, visitor)
  k.db.prepare('UPDATE setup_alerts SET until = until - ? WHERE owner = ?').run(21 * DAY, me)
  assert.equal((await ask(k, { action: 'list', endpoint: here.endpoint })).alerts?.length, 1)
  const { NextRequest } = k
  const get = await k.route.GET(new NextRequest('http://localhost/api/alerts', { headers: { cookie: `${k.session.COOKIE}=${k.session.sessionTokenFor(me)}` } }))
  assert.equal(get.status, 200)
  const setups = () => (k.db.prepare('SELECT until FROM setup_alerts WHERE owner = ? AND done IS NULL').all(me) as { until: number }[]).map(r => r.until)
  assert.deepEqual([until(me), until(visitor), setups()].map(u => Math.round((u[0] - t) / DAY)), [30, 30, 30])
  // Nobody came for 29 days. Then once, to each, with how many there are.
  const ends = until(me)[0]
  const said = (o: string) => (k.db.prepare("SELECT title, body, url, until FROM push_outbox WHERE wallet = ? AND key LIKE 'ends:%' ORDER BY id").all(o) as { title: string; body: string; url: string; until: number }[])
  mark = new Map([['SOL', 60]])
  await k.watchAlerts(ends - DAY - 700)
  assert.deepEqual([said(me), said(visitor)], [[], []])
  await k.watchAlerts(ends - DAY + 5)
  await k.watchAlerts(ends - DAY + 400)
  await k.watchAlerts(ends - DAY + 800)
  assert.deepEqual(said(me), [{ title: 'Your alerts end within a day', body: 'You haven’t been here for a while. Open Nacvik, and they stay on for another 30 days.', url: '/trade', until: Math.min(ends, setups()[0]) }])
  assert.deepEqual(said(visitor).map(n => [n.title, n.body]), [['Your alert ends within a day', 'You haven’t been here for a while. Open Nacvik, and it stays on for another 30 days.']])
  // The one who comes has thirty more days; the other's are over.
  k.keepAlerts(me, ends - 3_600)
  await k.watchAlerts(ends + 700)
  assert.deepEqual([until(me).length, setups().length, k.alertsOf(visitor).length], [1, 1, 0])
  assert.deepEqual([until(me)[0], said(me).length], [ends - 3_600 + 30 * DAY, 1])
  // Away for as long once more: said once more.
  await k.watchAlerts(until(me)[0] - DAY + 100)
  assert.equal(said(me).length, 2)
  // What has run out isn't brought back by a visit, tidied up yet or not.
  k.keepAlerts(me, until(me)[0] + 5)
  assert.deepEqual([until(me)[0], setups()[0]], [ends - 3_600 + 30 * DAY, ends - 3_600 + 30 * DAY])
})

test('what you set over an evening ends over an evening: you’re told once, also when one of them rings before that', async () => {
  const k = await all()
  const DAY = 86_400
  const me = wallet()
  k.subscribe(me, browser())
  const t = Math.floor(Date.now() / 1000)
  for (const [i, p] of [50, 51, 52, 70].entries()) {
    await draw(k, { symbol: 'SOL', price: p }, me)
    k.setAlert(me, 'SOL', level(p), 60, t + i * 1_200)
  }
  const said = () => k.db.prepare("SELECT title FROM push_outbox WHERE wallet = ? AND key LIKE 'ends:%' ORDER BY id").pluck().all(me)
  mark = new Map([['SOL', 60]])
  const end = t + 30 * DAY
  for (let s = end - DAY - 900; s < end - 600; s += 1_200) {
    // The one that would have been the last to end rings hours before that.
    if (s > end - DAY / 2) mark = new Map([['SOL', 71]])
    await k.watchAlerts(s)
  }
  assert.deepEqual([said(), k.alertsOf(me).length], [['Your alerts end within a day'], 3])
  for (let s = end - 300; s < end + 5_000; s += 400) await k.watchAlerts(s)
  assert.equal(said().length, 1)
  assert.equal((k.db.prepare('SELECT COUNT(*) AS n FROM price_alerts WHERE owner = ? AND done IS NULL').get(me) as { n: number }).n, 0)
})

test('your sign-in has run out: opening Nacvik where your notices come keeps all of it on, and shows none of it', async () => {
  const k = await all()
  const DAY = 86_400
  const me = wallet()
  const b = browser()
  k.subscribe(me, b)
  await draw(k, { symbol: 'SOL', price: 50 }, me)
  k.setAlert(me, 'SOL', level(50), 60)
  k.db.prepare('UPDATE price_alerts SET until = until - ? WHERE owner = ?').run(29 * DAY, me)
  const left = () => Math.round((k.alertsOf(me)[0].until - Date.now() / 1000) / DAY)
  // Somebody else's browser changes nothing about it.
  await ask(k, { action: 'list', endpoint: browser().endpoint })
  assert.equal(left(), 1)
  const r = await ask(k, { action: 'list', endpoint: b.endpoint })
  assert.deepEqual([r.alerts, r.setups, left()], [[], [], 30])
})

test('without a wallet, the browser’s address goes a day after its last alert', async () => {
  const k = await all()
  const b = browser()
  const signed = browser()
  const me = wallet()
  k.subscribe(me, signed)
  await ask(k, { action: 'set', symbol: 'SOL', mark: level(58.9), subscription: b })
  const t = Math.floor(Date.now() / 1000)
  await k.watchAlerts(t + 2 * 86_400)
  assert.ok(k.walletOfEndpoint(b.endpoint))
  await ask(k, { action: 'off', symbol: 'SOL', mark: level(58.9), endpoint: b.endpoint })
  await k.watchAlerts(t + 2 * 86_400 + 4_000)
  assert.equal(k.walletOfEndpoint(b.endpoint), null)
  assert.equal(k.walletOfEndpoint(signed.endpoint), me)
})

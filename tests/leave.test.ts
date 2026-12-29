import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, test } from 'node:test'
import { ADDRESS, forgetYou, stopHere, YOURS } from '../lib/client/leave'
import { surely } from '../lib/client/hooks'
import { bringLines, looksAt, quietFor } from '../lib/client/marks'
import { knows, settleHere, tellHere } from '../lib/client/push'

/** Signing out of a browser somebody else may use next. */

const g = globalThis as unknown as Record<string, unknown>
const store = () => {
  const kept = new Map<string, string>()
  return { kept, getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) }
}
let here = { localStorage: store(), sessionStorage: store() }
beforeEach(() => {
  here = { localStorage: store(), sessionStorage: store() }
  g.window = here
})

/**
 * Every file that keeps something in the browser, and whose that is. What's yours is let go of as you sign out; what may
 * stay says why. One that isn't here yet has to be sorted first.
 */
const KEEPS: Record<string, 'yours' | string> = {
  'lib/client/start.ts': 'yours',
  'lib/client/kept.ts': 'yours',
  'lib/client/marks.ts': 'yours',
  'components/screens/words/useWords.ts': 'yours',
  'lib/client/news.ts': 'under your own address: nobody else gets to see it',
  'components/venue/lib.ts': 'under your own address',
  'components/venue/store.tsx': 'under your own address; when this browser was last here; the list of markets',
  'components/screens/after/useRule.ts': 'the numbers of trades, and no two accounts have the same',
  'components/wallet/seen.ts': 'the name of the wallet used last, not its address',
  'components/app/state.tsx': 'night or day',
  'lib/client/candletone.ts': 'the candles’ colour',
  'components/screens/trade/shown.ts': 'what the chart shows',
  'components/screens/trade/useStudies.ts': 'its indicators',
  'lib/client/candles.ts': 'prices',
  'lib/client/samples.ts': 'prices',
  'lib/client/late.ts': 'when this page opened itself afresh',
  'lib/client/push.ts': 'the address of its own notifications, to say so once they’re blocked; it goes with them (stopHere)',
  'components/live/PhoenixLab.tsx': 'a lab for us alone, closed unless the server says otherwise',
}

test('everything the browser keeps is sorted into yours, which goes as you sign out, and the rest', () => {
  const root = process.cwd()
  const files = ['app', 'components', 'lib/client'].flatMap(d => fs.readdirSync(path.join(root, d), { recursive: true, encoding: 'utf8' }).map(f => `${d}/${f}`)).filter(f => /\.tsx?$/.test(f))
  let yours = ''
  const keeping = new Set<string>()
  for (const f of files) {
    const text = fs.readFileSync(path.join(root, f), 'utf8')
    const at = (['localStorage', 'sessionStorage'] as const).filter(s => text.includes(`${s}.setItem(`))
    if (!at.length) continue
    keeping.add(f)
    assert.ok(KEEPS[f], `${f} keeps something in the browser: is it the person’s? Then lib/client/leave.ts lets go of it.`)
    if (KEEPS[f] !== 'yours') continue
    yours += text
    assert.ok(at.some(s => YOURS[s].some(key => text.includes(`'${key}'`))), `${f}: its key isn’t in YOURS`)
  }
  assert.deepEqual(Object.values(YOURS).flat().filter(key => !yours.includes(`'${key}'`)), [], 'nobody keeps these any more')
  assert.deepEqual(Object.keys(KEEPS).filter(f => !keeping.has(f)), [], 'these keep nothing any more')
})

test('what’s yours goes, and what’s the browser’s stays', () => {
  for (const s of ['localStorage', 'sessionStorage'] as const) for (const key of [...YOURS[s], 'nv-night']) here[s].setItem(key, '1')
  forgetYou()
  assert.deepEqual([[...here.localStorage.kept.keys()], [...here.sessionStorage.kept.keys()]], [['nv-night'], ['nv-night']])
  // A private window can refuse even to be asked.
  g.window = new Proxy({}, { get: () => assert.fail('storage is off') })
  assert.doesNotThrow(forgetYou)
})

test('no more notifications here, whatever the server says', async () => {
  const asked: string[] = []
  let gone = 0
  const browser = (sub: object | null) => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }) } } })
  const sub = { endpoint: 'https://push.example/1', unsubscribe: async () => (gone++, true) }
  browser(sub)
  g.fetch = async (url: string, init: RequestInit) => (asked.push(`${url} ${init.body}`), Response.json({ ok: true }))
  await stopHere()
  assert.deepEqual([asked, gone], [['/api/push {"action":"unsubscribe","endpoint":"https://push.example/1"}'], 1])
  g.fetch = async () => Promise.reject(new Error('no connection'))
  await stopHere()
  assert.equal(gone, 2)
  // They were never on: nobody is asked anything.
  browser(null)
  g.fetch = () => assert.fail('asked the server')
  await stopHere()
})

/** A browser that has notifications: whether they're allowed, and the address it gets them by. */
function notified(permission: string, endpoint: string | null) {
  g.localStorage = here.localStorage
  g.PushManager = class {}
  g.Notification = { permission }
  Object.assign(here, { isSecureContext: true, PushManager: g.PushManager, Notification: {} })
  const sub = endpoint && { endpoint, toJSON: () => ({ endpoint }) }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: '', serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => sub } }) } } })
}

test('two who ask at once both wait until the account has this browser, and it’s said once', async () => {
  let asked = 0
  let answer = (_: Response) => {}
  g.fetch = () => (asked++, new Promise<Response>(done => (answer = done)))
  notified('granted', 'https://push.example/9')
  let there = 0
  const both = [tellHere('W'), tellHere('W')].map(p => p.then(() => there++))
  await new Promise(r => setTimeout(r, 20))
  assert.deepEqual([asked, there], [1, 0])
  answer(Response.json({ ok: true }))
  await Promise.all(both)
  await tellHere('W')
  assert.deepEqual([asked, there, here.localStorage.getItem(ADDRESS)], [1, 2, 'https://push.example/9'])
  // Another account in the same browser says so too, and again when it didn't get through.
  g.fetch = () => (asked++, Promise.reject(new Error('no connection')))
  assert.deepEqual([await tellHere('V'), await tellHere('V'), await tellHere('W')], [false, false, true])
  assert.equal(asked, 3)
})

test('what you drew goes along to your account, and a line leaves the browser once it’s there', async () => {
  g.localStorage = here.localStorage
  const line = (id: number, symbol: string, price: number) => ({ id, symbol, kind: 'level', price, price2: null, t1: null, t2: null, text: null, at: id })
  here.localStorage.setItem('nacvik:marks', JSON.stringify([line(1, 'SOL', 58), line(2, 'SOL', 57), line(3, 'BTC', 90_000)]))
  assert.ok(quietFor() > 1e12)
  const left = () => (JSON.parse(here.localStorage.getItem('nacvik:marks')!) as { id: number }[]).map(m => m.id)
  const said: [number, boolean, number[]][] = []
  const answers = [() => Promise.reject(new Error('no connection')), () => Response.json({}, { status: 502 }), () => Response.json({ marks: [] }), () => Response.json({ error: '50 marks on one market at most.' }, { status: 400 }), () => Response.json({ marks: [] })]
  g.fetch = async (_: string, init: RequestInit) => {
    const b = JSON.parse(String(init.body)) as { price: number; along: boolean }
    said.push([b.price, b.along, left()])
    return answers[said.length - 1]()
  }
  const [there, waits]: [string[], number[]] = [[], []]
  const rest = async (ms: number) => void waits.push(ms)
  await bringLines(() => true, symbol => there.push(symbol), rest)
  // Until it's heard it stays, and it's said again. What the account says no to stays too, and isn't asked again on this page.
  assert.deepEqual(said, [[58, true, [1, 2, 3]], [58, true, [1, 2, 3]], [58, true, [1, 2, 3]], [57, true, [2, 3]], [90_000, true, [2, 3]]])
  assert.deepEqual([left(), there, waits], [[2], ['SOL', 'BTC'], [2_000, 4_000]])
  assert.ok(quietFor() < 5_000)
  await bringLines(() => true, () => assert.fail('asked again'), rest)
  // Signed out in the middle of it: no more goes.
  here.localStorage.setItem('nacvik:marks', JSON.stringify([line(7, 'SOL', 50), line(8, 'SOL', 51)]))
  let on = true
  said.length = 0
  answers.unshift(() => ((on = false), Response.json({ marks: [] })))
  await bringLines(() => on, () => null, rest)
  assert.deepEqual([said.length, left()], [1, [8]])
  // The market on the page goes first.
  here.localStorage.setItem('nacvik:marks', JSON.stringify([line(11, 'SOL', 50), line(12, 'BTC', 90_000), line(13, 'BTC', 91_000)]))
  g.fetch = async () => Response.json({ marks: [] })
  looksAt('BTC')
  there.length = 0
  await bringLines(() => true, symbol => there.push(symbol), rest)
  assert.deepEqual([there, left()], [['BTC', 'BTC', 'SOL'], []])
})

test('what isn’t heard is said three times, and a no is a no', async () => {
  const say = async (...answers: (number | null)[]) => {
    let tries = 0
    const work = async () => {
      const status = answers[tries++]
      if (status !== 200) throw Object.assign(new Error('no'), status ? { status } : {})
    }
    return [await surely(work, [0, 0]).then(() => true, () => false), tries]
  }
  assert.deepEqual(await say(200), [true, 1])
  assert.deepEqual(await say(null, 502, 200), [true, 3])
  assert.deepEqual(await say(null, 502, null, 200), [false, 3])
  assert.deepEqual(await say(429, 200), [false, 1])
})

test('blocked or renewed since the server last heard: it’s told once, and what was asked for here goes along', async () => {
  const asked: { action: string; endpoint?: string; replaces?: string; subscription?: { endpoint: string } }[] = []
  let answers = true
  g.fetch = async (_: string, init: RequestInit) => {
    if (!answers) throw new Error('no connection')
    return asked.push(JSON.parse(String(init.body))), Response.json({ ok: true })
  }
  const now = notified
  const address = () => here.localStorage.getItem(ADDRESS)
  // Never on, or still the one the server has: nothing is asked.
  now('default', null)
  await settleHere()
  knows('https://push.example/1')
  now('granted', 'https://push.example/1')
  await settleHere()
  assert.deepEqual(asked, [])
  // The browser renewed it by itself.
  now('granted', 'https://push.example/2')
  await settleHere()
  assert.deepEqual(asked.splice(0), [
    { action: 'subscribe', subscription: { endpoint: 'https://push.example/2' }, replaces: 'https://push.example/1' },
    { action: 'unsubscribe', endpoint: 'https://push.example/1' },
  ])
  assert.equal(address(), 'https://push.example/2')
  // Renewed again, and the new one doesn't get through: nothing is said of the old one, or the server would let go of it all.
  now('granted', 'https://push.example/3')
  const heard = g.fetch
  const said: string[] = []
  let status = 502
  g.fetch = async (_: string, init: RequestInit) => {
    const { action } = JSON.parse(String(init.body)) as { action: string }
    said.push(action)
    return Response.json({}, { status: action === 'subscribe' ? status : 200 })
  }
  await assert.rejects(settleHere())
  assert.deepEqual([said.splice(0), address()], [['subscribe'], 'https://push.example/2'])
  // It got through that time, only the answer didn't: the server knows nobody by the old one now, and that's the end of it.
  status = 401
  await settleHere()
  assert.deepEqual([said, address()], [['subscribe', 'unsubscribe'], 'https://push.example/3'])
  g.fetch = heard
  now('granted', 'https://push.example/2')
  knows('https://push.example/2')
  // Blocked while there's no connection: it's said on the next visit, and then never again.
  now('denied', null)
  answers = false
  await assert.rejects(settleHere())
  assert.equal(address(), 'https://push.example/2')
  answers = true
  await settleHere()
  await settleHere()
  assert.deepEqual([asked, address()], [[{ action: 'unsubscribe', endpoint: 'https://push.example/2' }], null])
})

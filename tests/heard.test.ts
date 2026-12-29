import assert from 'node:assert/strict'
import { beforeEach, test, type TestContext } from 'node:test'

/**
 * A browser without a wallet keeps its lines itself and says what became of them (lib/client/alerts.ts): in one word, in
 * order, again until it's heard, and once more as the page closes. The page and its server are stood in for here.
 */

const g = globalThis as unknown as Record<string, unknown>
const kept = new Map<string, string>()
const localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) }
const on = new Map<string, () => void>()
g.window = { localStorage, isSecureContext: true, addEventListener: (what: string, f: () => void) => void on.set(what, f), removeEventListener() {} }
g.localStorage = localStorage
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/heard'
let subscribed = true
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: '', serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => (subscribed ? { endpoint: ENDPOINT } : null) } }) } } })

type Word = { body: { action: string; endpoint: string; changes: { was: { price: number } | null; is: { price: number } | null; off?: boolean; setup?: string }[] }; keepalive: boolean }
let words: Word[] = []
let server: (n: number) => Promise<Response> = async () => Response.json({ alerts: [] })
globalThis.fetch = (async (_: string, init: RequestInit) => {
  words.push({ body: JSON.parse(String(init.body)), keepalive: init.keepalive === true })
  return server(words.length)
}) as typeof fetch
const { sayDrawn, sayMissed } = await import('../lib/client/alerts')

const at = (price: number) => ({ kind: 'level', price })
const move = (from: number, to: number | null) => sayDrawn({ symbol: 'SOL', was: at(from), is: to == null ? null : at(to) })
const cancel = (price: number) => sayDrawn({ symbol: 'SOL', was: at(price), is: null, off: true })
const said = (w: Word) => w.body.changes.map(c => (c.setup ? `${c.setup} off` : c.off ? `${c.was!.price} off` : `${c.was?.price ?? ''}>${c.is?.price ?? ''}`)).join(' ')
/** Everything that can go on without a pause has. */
const moment = async () => {
  for (let i = 0; i < 12; i++) await new Promise(r => setImmediate(r))
}
beforeEach(() => {
  words = []
  subscribed = true
  kept.set('nacvik:push', ENDPOINT)
  server = async () => Response.json({ alerts: [] })
})

test('what happens while a word is on its way goes out in the next one, in order, and each hears its answer', async () => {
  let answer = () => {}
  server = n => (n === 1 ? new Promise(r => (answer = () => r(Response.json({ alerts: [], said: 'one' })))) : Promise.resolve(Response.json({ alerts: [], said: 'two' })))
  const all = [move(1, 2)]
  await moment()
  all.push(move(2, 3), move(3, 4), cancel(4), move(4, 5))
  await moment()
  assert.deepEqual(words.map(said), ['1>2'])
  answer()
  const heard = await Promise.all(all.map(x => x.told))
  assert.deepEqual(words.map(said), ['1>2', '2>3 3>4 4 off 4>5'])
  assert.deepEqual(heard.map(a => a?.said), ['one', 'two', 'two', 'two', 'two'])
  assert.deepEqual(all.map(x => x.first), [true, true, false, false, false], 'and one of each says it')
  assert.ok(words.every(w => w.body.action === 'drawn' && w.body.endpoint === ENDPOINT && w.keepalive))
})

/** The server can't be reached for as long as this one is tried. */
async function unanswered(t: TestContext, change: () => ReturnType<typeof sayDrawn>) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  server = async () => Promise.reject(new TypeError('Failed to fetch'))
  const lost = change().told.then(() => 'heard', () => 'not heard')
  for (let i = 0; i < 4; i++) {
    await moment()
    t.mock.timers.tick(10_000)
  }
  await moment()
  assert.equal(await lost, 'not heard')
}

test('what nobody heard after three times goes first in the next word, and as the page closes', async t => {
  await unanswered(t, () => move(7, null))
  assert.deepEqual(words.map(said), ['7>', '7>', '7>'])
  // The page closes: said a last time, by the address the server knows.
  words = []
  server = async () => Response.json({ alerts: [] })
  on.get('pagehide')!()
  assert.deepEqual(words.map(w => [said(w), w.keepalive, w.body.endpoint]), [['7>', true, ENDPOINT]])
  // It stays open instead: with the next change.
  words = []
  await move(8, 9).told
  assert.deepEqual(words.map(said), ['7> 8>9'])
  // All of it has been heard now.
  words = []
  on.get('pagehide')!()
  assert.deepEqual(words, [])
  await move(9, 10).told
  assert.deepEqual(words.map(said), ['9>10'])
})

test('a line you took away, and nobody heard, is said before a new alert is asked for, and never after it', async t => {
  await unanswered(t, () => move(7, null))
  words = []
  // Still no answer: the new alert isn't asked for either, and this stays the first thing to be said.
  await assert.rejects(sayMissed(ENDPOINT))
  server = async () => Response.json({ alerts: [], setups: [] })
  await sayMissed(ENDPOINT)
  assert.deepEqual(words.map(said), ['7>', '7>'])
  // Heard now: the alert that's set next stands, whatever is said after it.
  words = []
  await sayMissed(ENDPOINT)
  await move(8, 9).told
  on.get('pagehide')!()
  assert.deepEqual(words.map(said), ['8>9'])
})

test('an alert you took back without an answer is still on, as you’re told: nothing takes it back later', async t => {
  await unanswered(t, () => (move(1, 2), cancel(2), sayDrawn({ setup: 'rsi14-4h-BTC' })))
  assert.deepEqual(words.map(said), Array(3).fill('1>2 2 off rsi14-4h-BTC off'))
  words = []
  server = async () => Response.json({ alerts: [] })
  // By then you may have set it anew. Only what became of the line goes on being said.
  on.get('pagehide')!()
  await move(8, 9).told
  assert.deepEqual(words.map(said), ['1>2', '1>2 8>9'])
})

test('a no to it is an answer too', async t => {
  await unanswered(t, () => move(7, null))
  words = []
  server = async () => Response.json({ error: 'no' }, { status: 429 })
  await sayMissed(ENDPOINT)
  await sayMissed(ENDPOINT)
  assert.deepEqual(words.map(said), ['7>'])
})

test('closed with a word on its way and more behind it, all of it goes out at once', async () => {
  let answer = () => {}
  server = n => (n === 1 ? new Promise(r => (answer = () => r(Response.json({ alerts: [] })))) : Promise.resolve(Response.json({ alerts: [] })))
  const all = [move(1, null)]
  await moment()
  all.push(move(2, null), cancel(3), sayDrawn({ setup: 'rsi14-4h-BTC' }))
  on.get('pagehide')!()
  assert.deepEqual(words.map(said), ['1>', '1> 2> 3 off rsi14-4h-BTC off'])
  answer()
  await Promise.all(all.map(x => x.told))
})

test('a no is an answer, and without notifications there’s nothing to say', async () => {
  server = async () => Response.json({ error: 'no' }, { status: 429 })
  await assert.rejects(move(1, 2).told, /no/)
  assert.equal(words.length, 1)
  server = async () => Response.json({ alerts: [] })
  await move(3, 4).told
  assert.deepEqual(words.map(said), ['1>2', '3>4'])
  subscribed = false
  assert.equal(await move(4, 5).told, null)
  assert.equal(words.length, 2)
  on.get('pagehide')!()
  assert.equal(words.length, 2)
})

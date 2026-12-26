import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, test } from 'node:test'
import { forgetYou, stopHere, YOURS } from '../lib/client/leave'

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
  'components/live/PhoenixLab.tsx': 'a lab for us alone, closed unless the server says otherwise',
}

test('everything the browser keeps is sorted into yours, which goes as you sign out, and the rest', () => {
  const root = process.cwd()
  const files = ['app', 'components', 'lib/client'].flatMap(d => fs.readdirSync(path.join(root, d), { recursive: true, encoding: 'utf8' }).map(f => `${d}/${f}`)).filter(f => /\.tsx?$/.test(f))
  let yours = 0
  const keeping = new Set<string>()
  for (const f of files) {
    const text = fs.readFileSync(path.join(root, f), 'utf8')
    const at = (['localStorage', 'sessionStorage'] as const).filter(s => text.includes(`${s}.setItem(`))
    if (!at.length) continue
    keeping.add(f)
    assert.ok(KEEPS[f], `${f} keeps something in the browser: is it the person’s? Then lib/client/leave.ts lets go of it.`)
    if (KEEPS[f] !== 'yours') continue
    yours++
    assert.ok(at.some(s => YOURS[s].some(key => text.includes(`'${key}'`))), `${f}: its key isn’t in YOURS`)
  }
  assert.equal(yours, Object.values(YOURS).flat().length)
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

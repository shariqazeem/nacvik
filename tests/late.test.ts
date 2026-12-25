import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { bring, justUpdated } from '../lib/client/late'

/** Code that didn't come: whether Nacvik was updated meanwhile, or only the connection is bad. */

const FILE = 'https://nacvik.xyz/_next/static/chunks/4821.js'
const lost = () => Promise.reject(new Error(`Loading chunk 4821 failed.\n(error: ${FILE})`))
const STYLE = '/_next/static/css/77.css'
const DIDNT = `Loading chunk 4821 failed.\n(error: ${FILE})`
let kept = new Map<string, string>()
let reloads = 0
let answer: () => Promise<{ status: number }> = async () => ({ status: 404 })
const asked: string[] = []

const g = globalThis as unknown as Record<string, unknown>
g.sessionStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }
g.window = { location: { reload: () => void reloads++ } }
g.fetch = (url: string) => (asked.push(url), answer())

beforeEach(() => {
  kept = new Map()
  reloads = 0
  asked.length = 0
  answer = async () => ({ status: 404 })
})
/** What came of it: its value, why not, or nothing at all, because the page is going. */
const outcome = (p: Promise<unknown>) => Promise.race([p.then(v => `came ${v}`, (e: Error) => e.message), new Promise(r => setTimeout(r, 20, 'the page is going'))])

test('what comes, comes', async () => {
  assert.equal(await outcome(bring(async () => 7)), 'came 7')
  assert.deepEqual([asked.length, reloads, justUpdated()], [0, 0, false])
})

test('Nacvik was updated and the file is gone: the page opens afresh, once, and says why', async () => {
  assert.equal(await outcome(bring(lost)), 'the page is going')
  assert.deepEqual([asked, reloads, justUpdated()], [[FILE], 1, true])
  // It still isn't there right after: that's something else, and it doesn't go round and round.
  assert.equal(await outcome(bring(lost)), DIDNT)
  assert.equal(reloads, 1)
})

test('a page’s styles are a file too', async () => {
  assert.equal(await outcome(bring(() => Promise.reject(new Error(`Loading CSS chunk 77 failed.\n(${STYLE})`)))), 'the page is going')
  assert.deepEqual([asked, reloads], [[STYLE], 1])
})

test('the file is there, or nobody answers: whoever asked says so, and nothing is opened afresh', async () => {
  for (const a of [async () => ({ status: 200 }), async () => ({ status: 502 }), () => Promise.reject(new Error('offline'))]) {
    answer = a
    assert.equal(await outcome(bring(lost)), DIDNT)
  }
  assert.deepEqual([reloads, justUpdated()], [0, false])
})

test('any other error isn’t about a file', async () => {
  assert.equal(await outcome(bring(() => Promise.reject(new Error('Switch your wallet to 7XRe…k5sT.')))), 'Switch your wallet to 7XRe…k5sT.')
  assert.deepEqual([asked.length, reloads], [0, 0])
})

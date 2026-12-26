import { test, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Candle } from '../lib/markets/types'

/**
 * The longer candles from before the ones kept, for conditions that read far back (lib/markets/history.ts): each page
 * asked for once a month, one page after another, and a look that never waits for one.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-older-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { forgetHistory, historyDeps, OLDER, olderAhead, olderCandles, olderNow } = await import('../lib/markets/history')
const { noteRate, resetBudget } = await import('../lib/markets/pacbudget')

const H1 = 3_600_000
const DAY = 24 * H1
const MS = { '1h': H1, '4h': 4 * H1, '1d': DAY } as const
type Tf = keyof typeof MS
const NOW = Date.UTC(2026, 11, 20, 10, 7)

const rows = (tf: Tf, start: number, end: number): Candle[] => {
  const out: Candle[] = []
  for (let ts = Math.ceil(start / MS[tf]) * MS[tf]; ts <= end; ts += MS[tf]) out.push({ ts, o: 1, h: 2, l: 0.5, c: 1.5, v: 10 })
  return out
}
let asked: string[] = []
let has = (_symbol: string) => true
beforeEach(() => {
  asked = []
  has = () => true
  forgetHistory()
  resetBudget()
  historyDeps.older = async (symbol, tf, start, end) => {
    asked.push(`${symbol} ${tf}`)
    return has(symbol) ? rows(tf, start, end) : []
  }
})
const settled = () => new Promise(r => setTimeout(r, 20))

test('a look never waits for an older page: it asks for it, and has it at a look after that', async () => {
  assert.equal(olderNow('AAA', ['1d'], NOW), undefined)
  assert.equal(olderNow('AAA', ['1d'], NOW + 1000), undefined)
  await settled()
  assert.deepEqual(asked, ['AAA 1d'], 'asked for once, however many looked')
  const got = olderNow('AAA', ['1d'], NOW + 60_000)!['1d']!
  assert.equal(got.length, OLDER['1d'] - 1, 'whole days: not the one it reaches back into')
  assert.equal(got[got.length - 1].ts, Math.floor(NOW / DAY) * DAY - DAY, 'closed days only')
  // The next look has the same rows in hand, and the other process reads them from the database.
  assert.equal(olderNow('AAA', ['1d'], NOW + 120_000)!['1d'], got)
  forgetHistory()
  assert.deepEqual(olderNow('AAA', ['1d'], NOW + 120_000)!['1d'], got)
  assert.equal(asked.length, 1)
})

test('with two charts, both are asked for, and nothing is had until both are here', async () => {
  let open!: () => void
  const gate = new Promise<void>(r => (open = r))
  const real = historyDeps.older
  historyDeps.older = async (s, tf, a, b) => (tf === '4h' ? gate.then(() => real(s, tf, a, b)) : real(s, tf, a, b))
  assert.equal(olderNow('BBB', ['1h', '4h'], NOW), undefined)
  await settled()
  assert.equal(olderNow('BBB', ['1h', '4h'], NOW), undefined)
  assert.ok(olderNow('BBB', ['1h'], NOW))
  open()
  await settled()
  assert.deepEqual(Object.keys(olderNow('BBB', ['1h', '4h'], NOW)!), ['1h', '4h'])
  assert.deepEqual(asked, ['BBB 1h', 'BBB 4h'])
})

test('pages are read one after another, whoever asks', async () => {
  let [going, most] = [0, 0]
  const real = historyDeps.older
  historyDeps.older = async (s, tf, a, b) => {
    most = Math.max(most, ++going)
    await new Promise(r => setTimeout(r, 4))
    going--
    return real(s, tf, a, b)
  }
  olderNow('CC1', ['1h', '4h', '1d'], NOW)
  await Promise.all([olderCandles('CC1', ['1d'], NOW), olderCandles('CC2', ['1d'], NOW), olderCandles('CC3', ['1h', '1d'], NOW)])
  assert.equal(most, 1)
  assert.equal(asked.length, 6, 'and none of them twice')
})

test('a month later it is read again, and last month’s does until it no longer reaches the ones kept', async () => {
  await olderCandles('DDD', ['4h'], NOW)
  olderNow('DDD', ['4h'], NOW + 29 * DAY)
  assert.equal(asked.length, 1)
  historyDeps.older = async (symbol, tf) => {
    asked.push(`${symbol} ${tf}`)
    throw new Error('Pacifica is busy; read later')
  }
  assert.ok(olderNow('DDD', ['4h'], NOW + 31 * DAY), 'the exchange is busy: a page a month old still does')
  await settled()
  assert.equal(asked.length, 2)
  assert.ok(await olderCandles('DDD', ['4h'], NOW + 37 * DAY))
  assert.equal(olderNow('DDD', ['4h'], NOW + 40 * DAY), undefined, 'there would be days missing between them')
  await assert.rejects(olderCandles('DDD', ['4h'], NOW + 40 * DAY), /busy/)
})

test('a pair with no older candles has none, and is asked again after an hour', async () => {
  has = () => false
  assert.deepEqual(await olderCandles('EEE', ['1d'], NOW), { '1d': [] })
  assert.deepEqual(olderNow('EEE', ['1d'], NOW + 30 * 60_000), { '1d': [] })
  await settled()
  assert.equal(asked.length, 1)
  olderNow('EEE', ['1d'], NOW + 61 * 60_000)
  await settled()
  assert.equal(asked.length, 2)
})

test('read ahead for the busiest pairs, a page at a time, and only while there’s plenty of room', async () => {
  const pairs = ['FF1', 'FF2']
  const read: (string | null)[] = []
  for (let i = 0; i < 7; i++) read.push(await olderAhead(pairs, NOW))
  assert.deepEqual(read, ['FF1 1h', 'FF1 4h', 'FF1 1d', 'FF2 1h', 'FF2 4h', 'FF2 1d', null])
  assert.ok(olderNow('FF2', ['1h', '4h', '1d'], NOW))
  // Twenty credits left of the minute: orders and charts have those.
  noteRate(new Headers({ ratelimit: '"credits";r=200;t=50' }), 200)
  assert.equal(await olderAhead(['FF3'], NOW), null)
  assert.ok(!asked.includes('FF3 1h'))
})

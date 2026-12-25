import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

/**
 * Every question to another server has an end (lib/deadline.ts). A read that others share, or that a round of the engine
 * waits for, must never be able to wait for good: on 25 Dec an answer got lost on its way in, and practice stood still.
 */

const file = join(tmpdir(), `nacvik-deadline-${process.pid}.db`)
process.env.DB_FILE = file
process.env.SESSION_SECRET = 'a-test-secret-that-is-long-enough'
process.env.LIVE_KEY_SECRET = 'another-test-secret-long-enough!'
const { deadline } = await import('../lib/deadline')
const { closedCandles, forgetHistory } = await import('../lib/markets/history')
const { pacAccount } = await import('../lib/live/pacifica')
const { withPriority } = await import('../lib/markets/pacbudget')

const real = globalThis.fetch
const M15 = 900_000
const never = <T>() => new Promise<T>(() => {})
/** Everything that's ready to go on goes on. */
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise(r => setImmediate(r)) }
const outcome = (p: Promise<unknown>) => {
  const o = { is: 'waits' as string }
  p.then(() => (o.is = 'came'), e => (o.is = (e as Error).name))
  return o
}
const answer = (body: () => Promise<unknown>) => ({ ok: true, status: 200, headers: new Headers(), json: body, text: async () => JSON.stringify(await body()) }) as unknown as Response

test('what comes in time comes, what fails fails as it is, and what never ends is ended', async () => {
  assert.equal(await deadline(1_000, async () => 7), 7)
  await assert.rejects(deadline(1_000, async () => { throw new RangeError('its own') }), RangeError)
  await assert.rejects(deadline(1_000, () => { throw new RangeError('at once') }), RangeError)
  let told: AbortSignal | undefined
  const p = deadline(20, signal => { told = signal; return never() })
  assert.equal(told?.aborted, false)
  await assert.rejects(p, { name: 'TimeoutError' })
  assert.equal(told?.aborted, true, 'and what it started is told to stop')
})

test('a page of candles that never comes, or never ends, fails for everyone who waits for it, and the next look asks again', async () => {
  const now = Date.now()
  const open = Math.floor((now - 8_000) / M15) * M15
  const page = async () => ({ success: true, data: [{ t: open - 2 * M15, o: '1', h: '1', l: '1', c: '1', v: '1' }, { t: open - M15, o: '1', h: '1', l: '1', c: '1', v: '1' }] })
  for (const [pair, lost] of [['LOSTA', () => never<Response>()], ['LOSTB', async () => answer(() => never())]] as const) {
    forgetHistory()
    let asked = 0
    globalThis.fetch = (() => (asked++, asked === 1 ? lost() : Promise.resolve(answer(page)))) as typeof fetch
    mock.timers.enable({ apis: ['setTimeout'] })
    try {
      // Practice's look and the test on past prices, waiting for the same page.
      const [look, past] = [0, 1].map(() => outcome(withPriority('user', () => closedCandles(pair, { now, kind: 'user' }))))
      await settle()
      assert.deepEqual([asked, look.is, past.is], [1, 'waits', 'waits'])
      mock.timers.tick(10_000)
      await settle()
      assert.deepEqual([look.is, past.is], ['TimeoutError', 'TimeoutError'])
      const next = outcome(closedCandles(pair, { now, kind: 'user' }))
      await settle()
      assert.deepEqual([asked, next.is], [2, 'came'])
    } finally {
      mock.timers.reset()
      globalThis.fetch = real
    }
  }
})

test('an account that is never read to its end fails in time, so following real trades goes on', async () => {
  globalThis.fetch = (async () => answer(() => never())) as typeof fetch
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const o = outcome(withPriority('user', () => pacAccount('A'.repeat(44), { fresh: true })))
    await settle()
    assert.equal(o.is, 'waits')
    mock.timers.tick(12_000)
    await settle()
    assert.equal(o.is, 'TimeoutError')
  } finally {
    mock.timers.reset()
    globalThis.fetch = real
  }
})

test('Claude’s yes or no has an end too, also when its answer stops halfway', async () => {
  const had = process.env.ANTHROPIC_API_KEY
  process.env.ANTHROPIC_API_KEY = 'test-only'
  // An answer that begins, and whose body never ends.
  globalThis.fetch = (async () => new Response(new ReadableStream({ start() {} }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { callTrade } = await import('../lib/agent/claude')
    const o = outcome(callTrade({}))
    await settle()
    assert.equal(o.is, 'waits')
    mock.timers.tick(100_000)
    await settle()
    assert.equal(o.is, 'TimeoutError')
  } finally {
    mock.timers.reset()
    globalThis.fetch = real
    if (had == null) delete process.env.ANTHROPIC_API_KEY
    else process.env.ANTHROPIC_API_KEY = had
  }
})

test('nothing on the server asks another one without that end', () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap(n => ((p: string) => (statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(p) ? [p] : []))(join(dir, n)))
  const bare = ['lib', 'engine', 'app/api'].flatMap(files).filter(f => !f.startsWith(join('lib', 'client')) && !f.endsWith(join('lib', 'deadline.ts'))).filter(f => {
    const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '')
    return /AbortSignal\.timeout\(/.test(code) || (/\bawait fetch\(/.test(code) && !/\bdeadline\(/.test(code))
  })
  assert.deepEqual(bare, [])
})

test.after(() => { for (const x of ['', '-wal', '-shm']) rmSync(file + x, { force: true }) })

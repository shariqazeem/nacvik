import { test } from 'node:test'
import assert from 'node:assert/strict'
import { moveRealLines } from '../lib/client/real'

/** Dragging a stop faster than the exchange answers (lib/client/real.ts, moveRealLines): one change at a time, and the last price wins. */

type Ask = { symbol: string; stop?: number; target?: number }
const asked: Ask[] = []
let answers: ((r: Response) => void)[] = []
globalThis.fetch = (async (_url: string, init: RequestInit) => {
  const { action, ...ask } = JSON.parse(String(init.body)) as Ask & { action: string }
  assert.equal(action, 'move')
  asked.push(ask)
  return new Promise<Response>(r => answers.push(r))
}) as unknown as typeof fetch

const soon = () => new Promise(r => setTimeout(r, 5))
/** Answers the oldest request still open. */
async function answer(body: unknown, status = 200) {
  const next = answers.shift()
  assert.ok(next, 'nothing is waiting for an answer')
  next(new Response(JSON.stringify(body), { status }))
  await soon()
}
const start = () => {
  asked.length = 0
  answers = []
}

test('one goes at a time: what you drag meanwhile waits, and goes once, with the newest price of each line', async () => {
  start()
  const first = moveRealLines('SOL', { stop: 70 })
  await soon()
  const [second, third, fourth] = [moveRealLines('SOL', { stop: 70.5 }), moveRealLines('SOL', { target: 80 }), moveRealLines('SOL', { stop: 71 })]
  await soon()
  assert.deepEqual(asked, [{ symbol: 'SOL', stop: 70 }])
  await answer({ stop: 70, target: null })
  assert.deepEqual(await first, { stop: 70, target: null })
  assert.deepEqual(asked.slice(1), [{ symbol: 'SOL', stop: 71, target: 80 }])
  await answer({ stop: 71, target: 80 })
  for (const p of [second, third, fourth]) assert.deepEqual(await p, { stop: 71, target: 80 })
  assert.equal(asked.length, 2)
})

test('one that is refused doesn’t hold up the next, and each says what happened to it', async () => {
  start()
  const first = moveRealLines('SOL', { stop: 60 })
  await soon()
  const second = moveRealLines('SOL', { stop: 69 })
  const refused = assert.rejects(first, /^Error: That could lose more than your limit a trade\.$/)
  await answer({ error: 'That could lose more than your limit a trade.' }, 400)
  await refused
  assert.deepEqual(asked, [{ symbol: 'SOL', stop: 60 }, { symbol: 'SOL', stop: 69 }])
  await answer({ stop: 69, target: null })
  assert.equal((await second).stop, 69)
})

test('two markets don’t wait for each other, and an empty change never clears a line', async () => {
  start()
  const [sol, btc] = [moveRealLines('SOL', { stop: 70, target: null }), moveRealLines('BTC', { target: 90_000 })]
  await soon()
  assert.deepEqual(asked, [{ symbol: 'SOL', stop: 70 }, { symbol: 'BTC', target: 90_000 }])
  await answer({ stop: 70, target: null })
  await answer({ stop: null, target: 90_000 })
  assert.deepEqual([(await sol).stop, (await btc).target], [70, 90_000])
})

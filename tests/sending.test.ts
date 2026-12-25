import assert from 'node:assert/strict'
import { test } from 'node:test'
import { endedAs, seenIt, send, sendingNow } from '../components/screens/money/sending'
import type { Money } from '../components/venue/store'
import { MoneyError } from '../lib/client/real'

/** USDC on its way into your account (components/screens/money/sending.ts): it's never sent twice, and nobody's told a guess. */

type Step = (s: 'approve' | 'confirm' | 'arrive' | 'done', at?: { tx: string; confirmed: boolean }) => void
/** A wallet and an exchange that do what the test says, when it says it. */
function world() {
  let calls = 0
  let step: Step = () => {}
  let end: { yes: (r: { tx: string }) => void; no: (e: Error) => void } = { yes: () => {}, no: () => {} }
  const money = {
    example: true,
    deposit: (_: number, on: Step) => {
      calls++
      step = on
      return new Promise<{ tx: string }>((yes, no) => (end = { yes, no }))
    },
  } as unknown as Money
  return { money, calls: () => calls, step: ((...a) => step(...a)) as Step, yes: (tx = 'T') => end.yes({ tx }), no: (e: Error) => end.no(e) }
}
const ready = async () => {}
const settled = () => new Promise(r => setTimeout(r, 0))
const begin = async (w: ReturnType<typeof world>, amount = 25) => {
  const p = send(amount, w.money, ready)
  await settled()
  return p
}
const start = (w: ReturnType<typeof world>, amount = 25) => {
  const p = send(amount, w.money, ready)
  return settled().then(() => ({ p }))
}

test('from your wallet to your account, one stage at a time', async () => {
  const w = world()
  const { p } = await start(w)
  assert.equal(sendingNow()?.at, 'wallet')
  w.step('approve')
  assert.equal(sendingNow()?.at, 'wallet')
  w.step('confirm', { tx: 'A', confirmed: false })
  assert.deepEqual([sendingNow()?.at, sendingNow()?.tx], ['solana', 'A'])
  w.step('arrive', { tx: 'A', confirmed: true })
  assert.equal(sendingNow()?.at, 'lands')
  w.step('done')
  w.yes('A')
  await p
  assert.equal(sendingNow()?.at, 'here')
  seenIt()
  assert.equal(sendingNow(), null)
})

test('while one is on its way a second one isn’t sent, and it isn’t forgotten by closing it', async () => {
  const w = world()
  const { p } = await start(w)
  w.step('confirm', { tx: 'A', confirmed: false })
  await begin(w, 50)
  assert.equal(w.calls(), 1)
  assert.equal(sendingNow()?.amount, 25)
  seenIt()
  assert.equal(sendingNow()?.at, 'solana')
  w.yes('A')
  await p
  // Solana had it and it wasn't there after a minute: nobody says it is.
  assert.equal(sendingNow()?.at, 'late')
  seenIt()
})

test('the server’s word ends it: the next can start, and the first no longer changes anything', async () => {
  const one = world()
  const { p } = await start(one)
  one.step('confirm', { tx: 'A', confirmed: true })
  endedAs('here')
  assert.equal(sendingNow()?.at, 'here')
  seenIt()
  const two = world()
  const { p: q } = await start(two, 40)
  assert.deepEqual([sendingNow()?.amount, sendingNow()?.at], [40, 'wallet'])
  one.step('done')
  one.yes('A')
  await p
  assert.deepEqual([sendingNow()?.amount, sendingNow()?.at, sendingNow()?.tx], [40, 'wallet', null])
  two.no(new Error('You declined in your wallet.'))
  await assert.rejects(q, /declined/)
  assert.equal(sendingNow(), null)
})

test('refused in the wallet: nothing left it, and the form is back with the words', async () => {
  const w = world()
  const { p } = await start(w)
  w.no(new Error('You declined in your wallet.'))
  await assert.rejects(p, /You declined in your wallet/)
  assert.equal(sendingNow(), null)
})

test('sent and failed, or sent and nobody knows: the form doesn’t come back by itself', async () => {
  for (const [unsure, at] of [
    [false, 'failed'],
    [true, 'unsure'],
  ] as const) {
    const w = world()
    const { p } = await start(w)
    w.step('confirm', { tx: 'A', confirmed: false })
    w.no(new MoneyError('x', unsure))
    await p
    assert.equal(sendingNow()?.at, at)
    seenIt()
    assert.equal(sendingNow(), null)
  }
})

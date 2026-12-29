import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { WalletContextState } from '@solana/wallet-adapter-react'
import { PublicKey, type Connection } from '@solana/web3.js'
import { askedNow, begin, standing } from '../components/screens/money/asking'
import { approveTrading, depositUsdc, MoneyError, onDay, setMyLimits, takeKeyBack, withdrawUsdc, type RealView } from '../lib/client/real'
import '../lib/live/deposit' // what a deposit is built with: here before the clock stands still

/**
 * What you ask for with your wallet or your account (lib/client/real.ts, components/screens/money/asking.ts). Two rules:
 * nobody is told that it failed while it may have gone through, and nothing is asked for twice while it still can.
 */

const ME = 'So11111111111111111111111111111111111111112'
const LIMITS = { riskPct: 0.02, maxLeverage: 5, dailyPct: 0.05 }
type Say = { status?: number; body?: object }
const NONE = 'no answer' as const

/** How something you asked for stands: null while it's out, then 'yes', or what it failed with. */
type End = { is: null | 'yes' | (Error & { unsure?: boolean }) }
const follow = (p: Promise<unknown>) => {
  const end: End = { is: null }
  p.then(
    () => (end.is = 'yes'),
    e => (end.is = e),
  )
  return end
}
const isOut = (...ends: End[]) => ends.forEach(e => assert.equal(e.is, null))
const wentThrough = (e: End) => assert.equal(e.is, 'yes')
/** `unsure`: nobody can say. */
const failed = (e: End, words: RegExp, unsure = false) => {
  assert.ok(e.is instanceof Error, `it's ${e.is}`)
  assert.match(e.is.message, words)
  assert.equal(e.is instanceof MoneyError && e.is.unsure, unsure)
}

/** The clock, a wallet that signs, and a server that answers what the test says. `real` is what it has of the account. */
function world(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 24, 12) })
  const w = {
    real: { state: 'open', wallet: ME, key: { bound: false }, builder: null, mine: { now: LIMITS, next: null }, activity: [], today: {} } as unknown as RealView,
    says: {} as Record<string, Say | typeof NONE>,
    posted: [] as string[],
    signed: 0,
    /** What's in your wallet, and how far Solana is. */
    usdc: 100,
    height: 4_000,
    sent: 0,
    /** Lets time go by, a quarter of a second after another. */
    async pass(ms: number) {
      for (let i = 0; i < ms; i += 250) {
        t.mock.timers.tick(250)
        for (let k = 0; k < 4; k++) await new Promise(r => setImmediate(r))
      }
    },
  }
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return Response.json(w.real)
    if (url === '/api/solana') return Response.json({ result: { value: /getBalance/.test(String(init.body)) ? 1e9 : { uiAmount: w.usdc } } })
    const { action, amount } = JSON.parse(String(init.body)) as { action: string; amount?: number }
    w.posted.push(action)
    if (action.startsWith('prepare-')) return Response.json({ account: ME, message: action, timestamp: Date.now(), expiryWindow: 30_000, amount: Number(amount).toFixed(2) })
    const say = w.says[action] ?? { body: { ok: true } }
    if (say === NONE) throw new TypeError('Failed to fetch')
    return Response.json(say.body ?? {}, { status: say.status ?? 200 })
  })
  const wallet = {
    publicKey: { toBase58: () => ME },
    signMessage: async () => {
      w.signed++
      return new Uint8Array(64)
    },
    connected: true,
    // It sends it, or not, and says that something went wrong.
    sendTransaction: async () => {
      w.sent++
      throw Object.assign(new Error('Something went wrong.'), { name: 'WalletSendTransactionError' })
    },
  } as unknown as WalletContextState
  const connection = { getLatestBlockhash: async () => ({ blockhash: ME, lastValidBlockHeight: w.height + 150 }), getBlockHeight: async () => w.height } as unknown as Connection
  return { w, wallet: Object.assign(wallet, { publicKey: new PublicKey(ME) }), connection }
}

test('no answer isn’t a no: your account says that it went through', async t => {
  const { w, wallet } = world(t)
  w.says.bind = NONE
  const end = follow(approveTrading(wallet))
  await w.pass(6_000)
  isOut(end)
  w.real = { ...w.real, key: { ...w.real.key, bound: true } }
  await w.pass(2_000)
  wentThrough(end)
})

test('it’s a no once nothing of it can arrive any more, and until then it isn’t signed twice', async t => {
  const { w, wallet } = world(t)
  w.says.bind = NONE
  const end = follow(approveTrading(wallet))
  await w.pass(20_000)
  const again = follow(approveTrading(wallet))
  await w.pass(23_000)
  isOut(end, again)
  assert.equal(w.signed, 1)
  await w.pass(5_000)
  for (const e of [end, again]) failed(e, /Your approval didn’t go through/)
})

test('a gateway that gave up isn’t a no, and what our server says is, at once', async t => {
  const { w, wallet } = world(t)
  w.says.bind = { status: 504 }
  const lost = follow(approveTrading(wallet))
  await w.pass(1_000)
  isOut(lost)
  w.real = { ...w.real, key: { ...w.real.key, bound: true } }
  await w.pass(2_000)
  wentThrough(lost)

  w.says.bind = { status: 400, body: { error: 'The trading key wasn’t approved: account not found.' } }
  const no = follow(approveTrading(wallet))
  await w.pass(500)
  failed(no, /account not found/)
})

test('money out: gone, not gone, or nobody knows', async t => {
  const { w, wallet } = world(t)
  const its = (unsure?: boolean) => ({ ...w.real, activity: [{ kind: 'withdraw' as const, amount: 50, tx: null, at: Math.floor(Date.now() / 1000), status: 'pending' as const, unsure }] })
  // Our server had it, and the exchange took it.
  w.says.withdraw = NONE
  const gone = follow(withdrawUsdc(wallet, 50))
  await w.pass(1_000)
  w.real = its(true)
  await w.pass(9_000)
  isOut(gone) // it's asked for, and the exchange may still say
  w.real = its(false)
  await w.pass(2_000)
  wentThrough(gone)

  // It had it, and the exchange never answered. What our server fails with after that isn't a no either.
  w.real = { ...w.real, activity: [] }
  w.says.withdraw = { status: 500, body: { error: 'Something went wrong on our side. Try again.' } }
  const who = follow(withdrawUsdc(wallet, 50))
  await w.pass(1_000)
  w.real = its(true)
  await w.pass(50_000)
  failed(who, /may have gone or not/, true)

  // It never got there.
  w.real = { ...w.real, activity: [] }
  w.says.withdraw = NONE
  const not = follow(withdrawUsdc(wallet, 50))
  await w.pass(40_000)
  isOut(not)
  await w.pass(8_000)
  failed(not, /still in your account/)

  // The exchange said no, and our server says why.
  w.says.withdraw = { status: 400, body: { error: 'The withdrawal didn’t go through: insufficient balance.' } }
  const no = follow(withdrawUsdc(wallet, 50))
  await w.pass(500)
  failed(no, /insufficient balance/)
})

test('a wallet that fails may have sent it: nobody sends it again while it can still arrive', async t => {
  const { w, wallet, connection } = world(t)
  const it = follow(depositUsdc(wallet, connection, 25))
  await w.pass(30_000)
  isOut(it)
  assert.equal(w.sent, 1)
  w.usdc = 75
  await w.pass(3_000)
  wentThrough(it)

  // And one that never left: for as long as Solana takes it, nobody says so.
  const no = follow(depositUsdc(wallet, connection, 25))
  await w.pass(5_000)
  w.height += 150
  await w.pass(5_000)
  isOut(no)
  w.height += 1
  await w.pass(3_000)
  failed(no, /error\. Nothing was sent/)
})

test('what needs no signature is known on the next reading', async t => {
  const { w } = world(t)
  w.real = { ...w.real, key: { ...w.real.key, bound: true } }
  w.says['take-back'] = NONE
  const still = follow(takeKeyBack())
  // What waits at a price is cancelled first, and a part that has just filled gets its stop: until then nobody says no.
  await w.pass(11_000)
  isOut(still)
  await w.pass(3_000)
  failed(still, /still on/)
  w.says.limits = NONE
  const want = { ...LIMITS, riskPct: 0.01 }
  const not = follow(setMyLimits(want))
  await w.pass(500)
  failed(not, /as they were/)
  w.real = { ...w.real, mine: { now: want, next: null } }
  const saved = follow(setMyLimits(want))
  await w.pass(500)
  wentThrough(saved)
})

test('somebody else’s account says nothing about yours', async t => {
  const { w, wallet } = world(t)
  w.says.bind = NONE
  const end = follow(approveTrading(wallet))
  await w.pass(1_000)
  w.real = { ...w.real, wallet: 'another', key: { ...w.real.key, bound: true } }
  await w.pass(2_000)
  failed(end, /Your account will show it/, true)
})

test('a step that’s put away and opened again is still at it, and hears the end', async () => {
  let say: (x: string) => void = () => {}
  let calls = 0
  const ask = () =>
    begin(
      'fees',
      () => (calls++, new Promise<string>(yes => (say = yes))),
      got => ends.push(`away: ${got}`),
    )
  const ends: string[] = []
  let off = standing<string>('fees', got => ends.push(`one: ${got}`))
  const first = ask()
  off()
  assert.equal(askedNow('fees')?.going, true)
  off = standing<string>('fees', got => ends.push(`two: ${got}`))
  await ask()
  assert.equal(calls, 1)
  say('yes')
  await first
  assert.deepEqual([ends, askedNow('fees')], [['two: yes'], null])
  off()
  const last = ask()
  say('yes')
  await last
  assert.deepEqual(ends, ['two: yes', 'away: yes'])
})

test('why it didn’t go through stays while the step does', async () => {
  const off = standing('key', () => {})
  await begin('key', () => Promise.reject(new Error('No.')), () => {})
  assert.deepEqual(askedNow('key'), { going: false, words: 'No.', of: 1 })
  off()
  assert.equal(askedNow('key'), null)
})

test('a reading from the day before says nothing about today', () => {
  const r = { day: 20811, today: { pnl: -10.9, stopped: true, mineStopped: true, stopUsd: 10.6, agentStopUsd: 10 } } as RealView
  assert.equal(onDay(r, 20811), r)
  assert.deepEqual(onDay(r, 20812).today, { pnl: null, stopped: false, mineStopped: false, stopUsd: null, agentStopUsd: 10 })
})

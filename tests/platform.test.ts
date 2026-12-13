import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import bs58 from 'bs58'
import nacl from 'tweetnacl'

/**
 * The platform's two new powers, end to end through the real server code against a throwaway database:
 * - your marks on the chart, kept with their history, read against every trade, and learned from;
 * - passing an agent on: a dated snapshot behind a single-use link, the skill taken by someone else's agent,
 *   and every step earned again on their account. Nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-platform-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.NEXT_PUBLIC_SITE_URL = 'https://nacvik.test'
delete process.env.ANTHROPIC_API_KEY
after(() => fs.rmSync(dir, { recursive: true, force: true }))
globalThis.fetch = (async (input: string | URL | Request) => {
  throw new Error(`blocked ${String(input instanceof Request ? input.url : input)}`)
}) as typeof fetch

const { NextRequest } = await import('next/server')
const { db, now } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { newChallenge, verifyChallenge, COOKIE } = await import('../lib/session')
const marks = await import('../lib/agent/marks')
const { learn } = await import('../lib/agent/learn')
const { agentOf } = await import('../lib/agent/trader')
const { gatesOf } = await import('../lib/agent/gates')
const { JUDGED_FROM } = await import('../lib/agent/judge')
const { publicOf } = await import('../lib/agent/public')
const marksRoute = await import('../app/api/marks/route')
const passRoute = await import('../app/api/agent/pass/route')
const codeRoute = await import('../app/api/pass/[code]/route')
const inheritedRoute = await import('../app/api/agent/inherited/route')

function signIn() {
  const kp = nacl.sign.keyPair()
  const wallet = bs58.encode(kp.publicKey)
  const { nonce, message } = newChallenge(wallet, 'nacvik.test')
  const token = verifyChallenge(wallet, nonce, bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey)))
  ensureUser(wallet)
  return { wallet, cookie: `${COOKIE}=${token}` }
}
const req = (url: string, who?: { cookie: string }, body?: unknown) =>
  new NextRequest(`https://nacvik.test${url}`, body === undefined ? { headers: who ? { cookie: who.cookie } : {} } : { method: 'POST', headers: { ...(who ? { cookie: who.cookie } : {}), 'content-type': 'application/json' }, body: JSON.stringify(body) })
const params = (code: string) => ({ params: Promise.resolve({ code }) })

// ---- your marks on the chart ----

test('a mark keeps its history: moved marks still stand where they were for trades taken before', () => {
  const w = signIn().wallet
  const a = marks.addMark(w, 'sol', 57.62, 1_000)
  assert.equal(a.symbol, 'SOL')
  const b = marks.moveMark(w, a.id, 58.1, 5_000)
  assert.deepEqual(marks.marksOf(w, 'SOL').map(m => m.price), [58.1])
  const all = marks.allMarks(w)
  assert.deepEqual(marks.marksAt(all, 'SOL', 2_000), [57.62], 'a trade at 2s read the mark where it stood')
  assert.deepEqual(marks.marksAt(all, 'SOL', 6_000), [58.1])
  assert.deepEqual(marks.marksAt(all, 'SOL', 500), [], 'before it was made, nothing')
  assert.equal(marks.removeMark(w, b.id, 9_000), true)
  assert.equal(marks.marksOf(w, 'SOL').length, 0)
  assert.deepEqual(marks.marksAt(marks.allMarks(w), 'SOL', 7_000), [58.1], 'removing ends it, it does not erase it')
  assert.throws(() => marks.addMark(w, 'SOL', -1), /needs a price/)
  for (let i = 0; i < marks.MAX_MARKS; i++) marks.addMark(w, 'ETH', 3000 + i)
  assert.throws(() => marks.addMark(w, 'ETH', 2900), /at most/)
})

test('at your mark means within a third of the hourly move, 0.3% to 1.2%; stops get twice the room', () => {
  assert.equal(marks.markTolerance(null), 0.006)
  assert.equal(marks.markTolerance(0.03), 0.01)
  assert.equal(marks.markTolerance(0.001), 0.003)
  assert.equal(marks.markTolerance(0.09), 0.012)
  const near = marks.nearMarks([100, 98, 110], { entry: 100.4, stop: 98.9, target: 104 }, 0.006)
  assert.deepEqual(near, { had: 3, entry: 100, stop: 98 })
  assert.equal(marks.nearMarks([], { entry: 100, stop: 99, target: null }, 0.006), null)
})

function position(i: number, pnl: number, ctx: Record<string, unknown>) {
  const opened = 1_800_000_000 + i * 7_200
  return {
    id: i + 1, wallet: 'w', who: 'you', market_id: 'pac-SOL', symbol: 'SOL', kind: 'perp', side: 'long', leverage: 3, max_leverage: 3,
    margin: 20, size: 60, qty: 1, entry: 100, liq: 67, stop: 99, target: 102, fee_open: 0, funding: 0, funded_at: opened, liquidity: null,
    status: 'closed', opened_at: opened, closed_at: opened + 3_600, exit: pnl > 0 ? 102 : 99, fee_close: 0.05, pnl, reason: pnl > 0 ? 'target' : 'stop',
    hi: 102, lo: 99, context: JSON.stringify({ side: 'long', leverage: 3, riskPct: 0.02, stopPct: 0.01, targetPct: 0.02, ...ctx }), note: null,
  } as unknown as Parameters<typeof learn>[0][number]
}

test('the agent learns from your own levels: what you drew, with what it made or cost', () => {
  const won = learn([
    position(0, 1.2, { marks: { had: 2, entry: 100 } }),
    position(1, 0.9, { marks: { had: 2, entry: 100.2 } }),
    position(2, -0.6, { marks: { had: 2 } }),
    position(3, -0.5, { marks: { had: 1 } }),
    position(4, 0.3, {}),
  ])
  const own = won.best.find(f => f.key === 'own-levels')
  assert.ok(own, 'a best move from your own levels')
  assert.equal(own!.title, 'Your own levels work')
  assert.match(own!.detail, /At levels you marked yourself you won 2 of 2: \+\$2\.10\. Away from them you won 0 of 2: −\$1\.10\./)
  const lost = learn([position(0, -1, { marks: { had: 1, entry: 100 } }), position(1, -0.4, { marks: { had: 1, entry: 100 } }), position(2, 0.5, {})])
  assert.equal(lost.mistakes.find(f => f.key === 'own-levels')?.title, 'Your own levels haven’t held yet')
  assert.equal(learn([position(0, 1, { marks: { had: 1, entry: 100 } })]).best.find(f => f.key === 'own-levels'), undefined, 'one trade is not a finding')
})

test('marks over the API: yours only, signed in, per market', async () => {
  const you = signIn()
  assert.equal((await marksRoute.GET(req('/api/marks?symbol=SOL'))).status, 401)
  const made = await (await marksRoute.POST(req('/api/marks', you, { symbol: 'SOL', price: 57.62 }))).json()
  assert.equal(made.marks.length, 1)
  const moved = await (await marksRoute.POST(req('/api/marks', you, { id: made.mark.id, price: 58 }))).json()
  assert.deepEqual(moved.marks.map((m: { price: number }) => m.price), [58])
  const other = signIn()
  const theirs = await marksRoute.POST(req('/api/marks', other, { id: moved.mark.id, price: 1 }))
  assert.equal(theirs.status, 400, 'someone else can’t move your mark')
  const gone = await (await marksRoute.POST(req('/api/marks', you, { id: moved.mark.id, remove: true, symbol: 'SOL' }))).json()
  assert.equal(gone.marks.length, 0)
  assert.equal((await marksRoute.POST(req('/api/marks', you, { symbol: 'not a market!', price: 1 }))).status, 400)
})

// ---- passing an agent on ----

const STRATEGY = {
  markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 3 }],
  sides: ['long'],
  withTrendOnly: false,
  entry: 'level',
  maxMove1h: 0.03,
  leverage: 3,
  marginPct: 0.1,
  stopPct: 0.008,
  targetPct: 0.016,
  cooldownMin: 30,
  maxPerDay: 3,
  rules: ['Buy SOL at a level it has held, with a stop under it.'],
  lines: [{ key: 'level', text: 'Buy SOL at a level it has held', impact: 4.1 }],
  headline: 'You buy SOL at levels that held.',
}
function teach(wallet: string) {
  const learned = { trades: 6, wins: 4, pnl: 3.2, best: [], mistakes: [], strategy: STRATEGY, needed: 0 }
  db().prepare("UPDATE agents SET learned = ?, status = 'trading', trained_on = 6 WHERE wallet = ?").run(JSON.stringify(learned), wallet)
}
function oldCalls(wallet: string, n: number) {
  for (let i = 0; i < n; i++) {
    db()
      .prepare(
        `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo, context)
         VALUES (?, 'agent', 'pac-SOL', 'SOL', 'perp', 'long', 3, 3, 20, 60, 1, 100, 67, 99, 102, 0, 0, ?, 'closed', ?, ?, 102, 0.05, 1, 'target', 102, 99, NULL)`,
      )
      .run(wallet, JUDGED_FROM - 500 - i, JUDGED_FROM - 500 - i, JUDGED_FROM - 100 - i)
  }
}

test('a parent passes their agent on: the skill passes, the wallet never shows, trust is earned again', async () => {
  const parent = signIn()
  const child = signIn()

  // Only an agent with a strategy from its own trades passes on.
  const early = await passRoute.POST(req('/api/agent/pass', parent, { name: 'river-trader' }))
  assert.equal(early.status, 400)
  assert.match((await early.json()).error, /strategy from your own trades/)

  teach(parent.wallet)
  const made = await (await passRoute.POST(req('/api/agent/pass', parent, { name: 'river-trader' }))).json()
  assert.match(made.pass.code, /^[A-Za-z0-9_-]{12}$/)
  assert.equal(made.pass.url, `https://nacvik.test/pass/${made.pass.code}`)
  assert.equal(publicOf(parent.wallet)?.on, false, 'naming it for a link keeps it private')

  const look = await codeRoute.GET(req(`/api/pass/${made.pass.code}`), params(made.pass.code))
  const info = (await look.json()).pass
  assert.equal(info.status, 'open')
  assert.equal(info.name, 'river-trader')
  assert.equal(info.record.trades, 6)
  assert.equal(info.headline, 'You buy SOL at levels that held.')
  assert.deepEqual(info.rules, [{ text: 'Buy SOL at a level it has held', impact: 4.1 }])
  assert.ok(!JSON.stringify(info).includes(parent.wallet), 'the wallet never shows')

  const own = await codeRoute.POST(req(`/api/pass/${made.pass.code}`, parent, {}), params(made.pass.code))
  assert.match((await own.json()).error, /your own agent/)

  // The child had an agent of their own that had earned its calls; a new skill starts trust again.
  oldCalls(child.wallet, 5)
  teach(child.wallet)
  assert.equal(gatesOf(child.wallet).calls, 5)
  const took = await codeRoute.POST(req(`/api/pass/${made.pass.code}`, child, {}), params(made.pass.code))
  assert.equal(took.status, 200)
  const inherited = (await took.json()).inherited
  assert.equal(inherited.name, 'river-trader')
  assert.equal(inherited.keep, 'theirs')

  const a = agentOf(child.wallet)!
  assert.equal(a.learned?.strategy?.headline, 'You buy SOL at levels that held.')
  assert.equal(a.learned?.inherited?.name, 'river-trader')
  const g = gatesOf(child.wallet)
  assert.equal(g.strategy, true, 'it trades by the inherited skill')
  assert.equal(g.calls, 0, 'calls made before the skill passed on don’t count')
  assert.equal(g.canAsk, false, 'no real money until it earns the step again')

  // A link works once.
  const third = signIn()
  const again = await codeRoute.POST(req(`/api/pass/${made.pass.code}`, third, {}), params(made.pass.code))
  assert.match((await again.json()).error, /already used/)
  assert.equal((await (await codeRoute.GET(req(`/api/pass/${made.pass.code}`), params(made.pass.code))).json()).pass.status, 'used')

  // An inherited skill isn't the child's to pass on as their own.
  const relay = await passRoute.POST(req('/api/agent/pass', child, { name: 'child-agent' }))
  assert.match((await relay.json()).error, /strategy from your own trades/)

  // The child can see where it came from and learn from it, and let it go.
  const mine = await (await inheritedRoute.GET(req('/api/agent/inherited', child))).json()
  assert.equal(mine.inherited.name, 'river-trader')
  assert.ok(Array.isArray(mine.lessons))
  const dropped = await (await inheritedRoute.POST(req('/api/agent/inherited', child, { drop: true }))).json()
  assert.equal(dropped.inherited, null)
})

test('a link can be taken back until it is used; keeping your own strategy needs five of your trades', async () => {
  const parent = signIn()
  teach(parent.wallet)
  const made = await (await passRoute.POST(req('/api/agent/pass', parent, { name: 'quiet-hands' }))).json()
  const back = await (await passRoute.POST(req('/api/agent/pass', parent, { revoke: made.pass.code }))).json()
  assert.ok(back.passes[0].revokedAt)
  const student = signIn()
  const late = await codeRoute.POST(req(`/api/pass/${made.pass.code}`, student, {}), params(made.pass.code))
  assert.match((await late.json()).error, /taken back/)

  const next = await (await passRoute.POST(req('/api/agent/pass', parent, {}))).json()
  assert.equal(next.pass.name, 'quiet-hands', 'the name it was given stays')
  assert.equal((await codeRoute.POST(req(`/api/pass/${next.pass.code}`, student, {}), params(next.pass.code))).status, 200)
  const keepMine = await inheritedRoute.POST(req('/api/agent/inherited', student, { keep: 'mine' }))
  assert.equal(keepMine.status, 400)
  assert.match((await keepMine.json()).error, /after 5 more of your trades/)
  assert.equal((await codeRoute.GET(req('/api/pass/short'), params('short'))).status, 404)
})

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
const { climbFor, readinessFor } = await import('../lib/agent/gates')
const { JUDGED_FROM } = await import('../lib/agent/judge')
const { publicOf } = await import('../lib/agent/public')
const marksRoute = await import('../app/api/marks/route')
const passRoute = await import('../app/api/agent/pass/route')
const codeRoute = await import('../app/api/pass/[code]/route')
const inheritedRoute = await import('../app/api/agent/inherited/route')
const { syncState } = await import('../lib/live/history')
const { ensure: ensureLive } = await import('../lib/live/store')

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

test('the agent learns from your own marks: what you drew, with what it made or cost', () => {
  const won = learn([
    position(0, 1.2, { marks: { had: 2, entry: 100 } }),
    position(1, 0.9, { marks: { had: 2, entry: 100.2 } }),
    position(2, -0.6, { marks: { had: 2 } }),
    position(3, -0.5, { marks: { had: 1 } }),
    position(4, 0.3, {}),
  ])
  const own = won.best.find(f => f.key === 'own-levels')
  assert.ok(own, 'a best move from your own marks')
  assert.equal(own!.title, 'Your own marks work')
  assert.match(own!.detail, /Going in at your own marks you won 2 of 2: \+\$2\.10\. Away from them you won 0 of 2: −\$1\.10\./)
  const lost = learn([position(0, -1, { marks: { had: 1, entry: 100 } }), position(1, -0.4, { marks: { had: 1, entry: 100 } }), position(2, 0.5, {})])
  assert.equal(lost.mistakes.find(f => f.key === 'own-levels')?.title, 'Your own marks haven’t held yet')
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

test('zones, lines and notes keep their shapes, and trades read them where they stood', () => {
  const w = signIn().wallet
  const t1 = 1_765_000_000
  const t2 = t1 + 7_200
  const z = marks.addMark(w, 'SOL', { kind: 'zone', price: 58.2, price2: 57.4 }, 1_000)
  assert.deepEqual([z.kind, z.price, z.price2], ['zone', 57.4, 58.2], 'a zone is stored low edge first')
  const l = marks.addMark(w, 'SOL', { kind: 'trend', price: 60, price2: 58, t1: t2, t2: t1 }, 1_000)
  assert.deepEqual([l.price, l.t1, l.price2, l.t2], [58, t1, 60, t2], 'a line is stored in time order')
  assert.equal(marks.lineAt(l, t1 + 3_600), 59)
  assert.equal(marks.lineAt(l, t2 + 3_600), 61, 'it runs on past its second point')
  const n = marks.addMark(w, 'SOL', { kind: 'note', price: 57.9, t1, text: '  waited   for the retest ' }, 1_000)
  assert.equal(n.text, 'waited for the retest')
  const all = marks.allMarks(w)
  const at = (t1 + 3_600) * 1000
  assert.deepEqual(marks.marksAt(all, 'SOL', at).sort((a, b) => a - b), [57.4, 58.2, 59], 'zone edges and the line where it ran; a note adds none')
  assert.deepEqual(marks.zonesAt(all, 'SOL', at), [[57.4, 58.2]])
  // A trade that went in inside your zone was at your mark: its nearer edge.
  assert.deepEqual(marks.nearMarks([], { entry: 57.6, stop: 56.5, target: null }, 0.006, [[57.4, 58.2]]), { had: 0, entry: 57.4 })
  assert.throws(() => marks.addMark(w, 'SOL', { kind: 'zone', price: 57, price2: 57 }), /two different prices/)
  assert.throws(() => marks.addMark(w, 'SOL', { kind: 'trend', price: 57, price2: 58, t1, t2: t1 }), /different times/)
  assert.throws(() => marks.addMark(w, 'SOL', { kind: 'note', price: 57, t1, text: ' ' }), /needs words/)
  assert.throws(() => marks.addMark(w, 'SOL', { kind: 'note', price: 57, t1, text: 'x'.repeat(marks.NOTE_MAX + 1) }), /characters at most/)
  // Moving one end of a line keeps the other where it was.
  const l2 = marks.moveMark(w, l.id, { t2: t2 + 3_600, price2: 61 }, 2_000)
  assert.deepEqual([l2.price, l2.t1, l2.price2, l2.t2], [58, t1, 61, t2 + 3_600])
  // Where it trades: the zone's top with price above it, the line where it runs now; never a note.
  const ys = marks.yourLevels(marks.marksOf(w, 'SOL'), 59.5, t1 + 3_600)
  assert.deepEqual(ys.map(y => y.to).sort(), ['into your zone $57.40–$58.20', 'to your rising line at $59.00'])
  assert.equal(ys.find(y => y.kind === 'zone')?.price, 58.2)
  assert.deepEqual(marks.yourLevels([z], 57.8, t1), [], 'price inside a zone has nothing to bounce from')
})

test('a Fib is kept the way it was drawn, and it trades at its 0.5 and 0.618', () => {
  const w = signIn().wallet
  const t1 = 1_765_000_000
  const up = marks.addMark(w, 'SOL', { kind: 'fib', price: 50, price2: 60, t1, t2: t1 + 36_000 }, 1_000)
  assert.deepEqual([up.kind, up.price, up.price2, up.t1, up.t2], ['fib', 50, 60, t1, t1 + 36_000])
  // From the end back to the start is another one: then 0 is where the first one began.
  const back = marks.addMark(w, 'ETH', { kind: 'fib', price: 60, price2: 50, t1: t1 + 36_000, t2: t1 }, 1_000)
  assert.deepEqual([back.price, back.price2, back.t1, back.t2], [60, 50, t1 + 36_000, t1])
  const at = (l: number[]) => l.map(p => Number(p.toFixed(6)))
  assert.deepEqual(at(marks.pricesOf(up, t1)), [55, 53.82])
  assert.deepEqual(at(marks.pricesOf(back, t1)), [55, 56.18])
  assert.deepEqual(at(marks.marksAt(marks.allMarks(w), 'SOL', 5_000)), [55, 53.82], 'a trade there was at your mark')
  assert.deepEqual(marks.yourLevels([up], 57, t1).map(y => [y.kind, Number(y.price.toFixed(6)), y.to]), [['level', 55, 'to the 0.5 of your Fib at $55.00'], ['level', 53.82, 'to the 0.618 of your Fib at $53.82']])
  const moved = marks.moveMark(w, up.id, { price2: 62, t2: t1 + 40_000 }, 2_000)
  assert.deepEqual([moved.price, moved.price2, moved.t2], [50, 62, t1 + 40_000])
  assert.throws(() => marks.addMark(w, 'SOL', { kind: 'fib', price: 57, t1, t2: t1 + 60 }), /two points/)
  assert.throws(() => marks.addMark(w, 'SOL', { kind: 'fib', price: 57, price2: 57.01, t1, t2: t1 + 60 }), /two different prices/)
  assert.throws(() => marks.addMark(w, 'SOL', { kind: 'fib', price: 57, price2: 58, t1 }), /points on the chart/)
  // It says nothing about how you draw your levels.
  assert.equal(marks.styleFor(w).tool, null)
  assert.equal(marks.styleFor(w).counts.fib, 2)
})

test('zones, lines and notes over the API', async () => {
  const you = signIn()
  const t1 = 1_765_000_000
  const zone = await (await marksRoute.POST(req('/api/marks', you, { symbol: 'SOL', kind: 'zone', price: 57.4, price2: 58.2 }))).json()
  assert.equal(zone.mark.kind, 'zone')
  const line = await (await marksRoute.POST(req('/api/marks', you, { symbol: 'SOL', kind: 'trend', price: 56, t1, price2: 57, t2: t1 + 3_600 }))).json()
  const moved = await (await marksRoute.POST(req('/api/marks', you, { id: line.mark.id, price2: 57.5, t2: t1 + 7_200 }))).json()
  assert.deepEqual([moved.mark.price, moved.mark.price2, moved.mark.t2], [56, 57.5, t1 + 7_200])
  const note = await (await marksRoute.POST(req('/api/marks', you, { symbol: 'SOL', kind: 'note', price: 57, t1, text: 'Funding flipped' }))).json()
  assert.equal(note.marks.length, 3)
  assert.equal((await marksRoute.POST(req('/api/marks', you, { symbol: 'SOL', kind: 'circle', price: 57 }))).status, 400)
  const fib = await (await marksRoute.POST(req('/api/marks', you, { symbol: 'SOL', kind: 'fib', price: 50, t1, price2: 60, t2: t1 + 3_600 }))).json()
  assert.deepEqual([fib.mark.kind, fib.marks.length], ['fib', 4])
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
/** One closed real trade of yours, made on Nacvik at 3× because of a level: Pacifica's two fills and the order we sent. */
function realLevelTrade(wallet: string, atSec: number, id = 7_001) {
  syncState(wallet)
  ensureLive()
  const put = db().prepare('INSERT INTO pac_fills (id, wallet, order_id, symbol, side, amount, price, entry, fee, pnl, cause, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  put.run(id, wallet, id, 'SOL', 'open_long', 2, 70, 70, 0.06, -0.06, 'normal', (atSec - 3_600) * 1000)
  put.run(id + 1, wallet, id + 1, 'SOL', 'close_long', 2, 71.4, 70, 0.06, 2.74, 'normal', atSec * 1000)
  db()
    .prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, why, order_id, reduce_only, state, fill, at) VALUES (?, 'you', 'SOL', 'long', '2', 140, 3, '69', '71.4', 'level', ?, 0, 'sent', 70, ?)")
    .run(wallet, id, (atSec - 3_600) * 1000)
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
  assert.match((await early.json()).error, /a strategy of yours: from your trades, or in your own words/)

  teach(parent.wallet)
  realLevelTrade(parent.wallet, now() - 7_200)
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

  // The child had an agent of their own that had practised and been unlocked; a new skill starts its readiness again.
  oldCalls(child.wallet, 5)
  teach(child.wallet)
  assert.equal(readinessFor(child.wallet).practice.n, 5)
  // The climb is made of the same five, and it stands where the gate says it stands.
  const climb = climbFor(child.wallet)
  assert.equal(climb.steps.length, 5)
  assert.equal(climb.pot, readinessFor(child.wallet).luck.pot)
  assert.equal(climb.steps.at(-1)!.pot, climb.pot)
  assert.ok(climb.steps.every(x => typeof x.id === 'number'))
  ensureLive()
  db()
    .prepare("INSERT INTO live_accounts (wallet, agent_wallet, agent_sealed, bound_at, status, limits, unlocked_at, created_at, updated_at) VALUES (?, 'agentKey', 'sealed', ?, 'auto', '{}', ?, ?, ?)")
    .run(child.wallet, now(), now(), now(), now())
  const took = await codeRoute.POST(req(`/api/pass/${made.pass.code}`, child, {}), params(made.pass.code))
  assert.equal(took.status, 200)
  const inherited = (await took.json()).inherited
  assert.equal(inherited.name, 'river-trader')
  assert.equal(inherited.keep, 'theirs')

  const a = agentOf(child.wallet)!
  assert.equal(a.learned?.strategy?.headline, 'You buy SOL at levels that held.')
  assert.equal(a.learned?.inherited?.name, 'river-trader')
  const g = readinessFor(child.wallet)
  assert.equal(g.strategy, true, 'it trades by the inherited skill')
  assert.equal(g.practice.n, 0, 'practice before the skill passed on doesn’t count')
  assert.deepEqual(climbFor(child.wallet), { steps: [], pot: 1, need: 20 })
  assert.equal(g.ready, false, 'no real money until it says it’s ready again')
  assert.deepEqual([g.checks[0].text, g.checks[0].v], ['Learned river-trader’s strategy', '6 trades'])
  const acct = db().prepare('SELECT status, unlocked_at FROM live_accounts WHERE wallet = ?').get(child.wallet) as { status: string; unlocked_at: number | null }
  assert.deepEqual([acct.status, acct.unlocked_at], ['off', null], 'an unlocked agent is locked again when it takes a new skill')

  // A link works once.
  const third = signIn()
  const again = await codeRoute.POST(req(`/api/pass/${made.pass.code}`, third, {}), params(made.pass.code))
  assert.match((await again.json()).error, /already used/)
  assert.equal((await (await codeRoute.GET(req(`/api/pass/${made.pass.code}`), params(made.pass.code))).json()).pass.status, 'used')

  // An inherited skill isn't the child's to pass on as their own.
  const relay = await passRoute.POST(req('/api/agent/pass', child, { name: 'child-agent' }))
  assert.match((await relay.json()).error, /a strategy of yours: from your trades, or in your own words/)

  // The child can see where it came from and learn from it, and let it go.
  const mine = await (await inheritedRoute.GET(req('/api/agent/inherited', child))).json()
  assert.equal(mine.inherited.name, 'river-trader')
  assert.ok(Array.isArray(mine.lessons))
  // Each of the teacher's trades comes with how it was made, so it reads as a lesson: size, leverage, why.
  const lesson = mine.lessons.find((l: { symbol: string }) => l.symbol === 'SOL')
  assert.ok(lesson, 'the teacher’s real trade passes on')
  assert.equal(lesson.leverage, 3)
  assert.equal(lesson.size, 140)
  assert.ok(Math.abs(lesson.margin - 140 / 3) < 0.01)
  assert.equal(lesson.because, 'level')
  assert.equal(lesson.entry, 70)
  assert.equal(lesson.exit, 71.4)
  // It plays back: as it went, from nothing to where it closed (its stop is one down).
  assert.ok(lesson.path.length >= 2 && lesson.path[0] === 0 && lesson.path.at(-1) > 0, JSON.stringify(lesson.path))
  assert.ok(!JSON.stringify(mine.lessons).includes(parent.wallet), 'the teacher’s wallet never shows')
  const dropped = await (await inheritedRoute.POST(req('/api/agent/inherited', child, { drop: true }))).json()
  assert.equal(dropped.inherited, null)
})

test('the message a wallet signs names this site, whatever address the request says it came to', async () => {
  const { signInHost } = await import('../lib/session')
  const nonce = await import('../app/api/auth/nonce/route')
  const ask = async (host: string) => ((await (await nonce.GET(new NextRequest(`https://${host}/api/auth/nonce?wallet=${signIn().wallet}`, { headers: { host } }))).json()) as { message: string }).message.split(' ')[0]
  const was = process.env.NEXT_PUBLIC_SITE_URL
  try {
    process.env.NEXT_PUBLIC_SITE_URL = 'https://nacvik.test/'
    assert.equal(await ask('free-usdc.example'), 'nacvik.test')
    process.env.NEXT_PUBLIC_SITE_URL = 'http://localhost:3193'
    assert.equal(signInHost('free-usdc.example'), 'localhost:3193')
    delete process.env.NEXT_PUBLIC_SITE_URL
    assert.equal(signInHost('localhost:3192'), 'localhost:3192')
  } finally {
    if (was) process.env.NEXT_PUBLIC_SITE_URL = was
  }
})

test('a teacher can share their later trades on a link, off unless they choose it, and stop any time', async () => {
  const teacher = signIn()
  const student = signIn()
  const stranger = signIn()
  teach(teacher.wallet)
  realLevelTrade(teacher.wallet, now() - 7_200, 7_101)

  // Off unless chosen.
  const plain = (await (await passRoute.POST(req('/api/agent/pass', teacher, { name: 'oak-trader' }))).json()).pass
  assert.equal(plain.follow, false)
  const shared = (await (await passRoute.POST(req('/api/agent/pass', teacher, { follow: true }))).json()).pass
  assert.equal(shared.follow, true)
  assert.equal((await (await codeRoute.GET(req(`/api/pass/${shared.code}`), params(shared.code))).json()).pass.follow, true)
  assert.equal((await (await passRoute.POST(req('/api/agent/pass', teacher, { follow: 'yes' }))).json()).error, 'Say whether they see your later trades.')

  const took = await codeRoute.POST(req(`/api/pass/${shared.code}`, student, {}), params(shared.code))
  assert.equal(took.status, 200)
  const first = await (await inheritedRoute.GET(req('/api/agent/inherited', student))).json()
  assert.equal(first.follows, true)
  assert.deepEqual(first.later, [], 'nothing closed since the link was made')
  assert.equal(first.lessons.length, 1, 'the trade before the link is in the snapshot')

  // The teacher trades again: it reaches the student as a later lesson, with how it was made, never the wallet.
  realLevelTrade(teacher.wallet, now() + 7_200, 7_201)
  const next = await (await inheritedRoute.GET(req('/api/agent/inherited', student))).json()
  assert.equal(next.later.length, 1)
  assert.equal(next.later[0].because, 'level')
  assert.equal(next.later[0].leverage, 3)
  assert.ok(next.later[0].path.length >= 2 && next.later[0].path[0] === 0)
  assert.equal(next.lessons.length, 1, 'the snapshot itself never changes')
  assert.ok(!JSON.stringify(next).includes(teacher.wallet), 'the teacher’s wallet never shows')

  // Only the teacher switches it, and stopping is immediate.
  const nope = await passRoute.POST(req('/api/agent/pass', stranger, { code: shared.code, follow: true }))
  assert.match((await nope.json()).error, /isn’t yours/)
  const off = await (await passRoute.POST(req('/api/agent/pass', teacher, { code: shared.code, follow: false }))).json()
  assert.equal(off.passes.find((p: { code: string }) => p.code === shared.code).follow, false)
  const after = await (await inheritedRoute.GET(req('/api/agent/inherited', student))).json()
  assert.equal(after.follows, false)
  assert.deepEqual(after.later, [])
})

test('a link can be taken back until it is used; keeping your own strategy needs five of your trades', async () => {
  const parent = signIn()
  teach(parent.wallet)
  const made = await (await passRoute.POST(req('/api/agent/pass', parent, { name: 'quiet-hands' }))).json()
  const back = await (await passRoute.POST(req('/api/agent/pass', parent, { revoke: made.pass.code }))).json()
  assert.ok(back.passes[0].revokedAt)
  // Whoever still has it learns whose it was, and nothing it carried.
  const gone = await codeRoute.GET(req(`/api/pass/${made.pass.code}`), params(made.pass.code))
  assert.deepEqual([gone.status, await gone.json()], [200, { pass: { status: 'revoked', name: 'quiet-hands' } }])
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

import { test, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { OwnLeave } from '../lib/agent/own'
import type { Candle } from '../lib/markets/types'
import { kept, leaves } from './ledger'
import { uptrend } from './uptrend'

/**
 * Your agent's trades, closed by the way out you gave it: with practice money once a minute (lib/agent/leaving.ts), and with
 * real money (lib/live/closes.ts) only what is its own, for as many looks as it takes. The whole path of a real one, from the
 * question to its end, is in ./real-flow.test.ts. A throwaway database; nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-leaving-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
delete process.env.COINGECKO_API_KEY
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const M15 = 900_000
const MARK = 70.84
let prices: Record<string, number> = {}
const reply = (data: unknown) => new Response(JSON.stringify({ success: true, data, error: null, code: null }), { headers: { 'content-type': 'application/json' } })
const clock = Date.now
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if ((init?.method ?? 'GET').toUpperCase() !== 'GET') throw new Error(`blocked write ${url}`)
  if (url.includes('/info/prices')) return reply(Object.entries(prices).map(([symbol, p]) => ({ symbol, mark: String(p), mid: String(p), oracle: String(p), funding: '0', open_interest: '1', volume_24h: '5000000', yesterday_price: '70', timestamp: Date.now() })))
  if (/\/info(\?|$)/.test(url)) return reply(['SOL', 'AAA', 'BBB'].map(symbol => ({ symbol, instrument_type: 'perpetual', max_leverage: 20, min_order_size: '10', tick_size: '0.01', lot_size: '0.01', funding_rate: '0' })))
  if (url.includes('/account?')) return reply({ balance: '1000', account_equity: '1000', available_to_spend: '1000', available_to_withdraw: '1000', taker_fee: '0.0004', positions_count: 0 })
  throw new Error(`blocked GET ${url}`)
}) as typeof fetch

const { db, now } = await import('../lib/db')
const { ensureUser, positionById, positionsOf } = await import('../lib/practice/book')
const { ensure } = await import('../lib/live/store')
const { ensurePush, subscribe } = await import('../lib/push/notify')
const { closedCandles, historyDeps, forgetHistory } = await import('../lib/markets/history')
const { leavePractice } = await import('../lib/agent/leaving')
const { stepsOf } = await import('../lib/agent/steps')
const { view } = await import('../lib/views')
const { agentTick } = await import('../lib/agent/trader')
const { verdictDeps } = await import('../lib/agent/verdict')
const closes = await import('../lib/live/closes')
const { ItChangedError, UnseenCloseError, NoKeyError, NoPositionError } = await import('../lib/live/real')

/** Midnight UTC of a day some days ago, a later one for each test: every time below is told from here. */
let T0 = (Math.floor(clock() / 86_400_000) - 12) * 86_400_000
const at = (h: number, m = 0) => T0 + h * 3_600_000 + m * 60_000
/** Each pair's closes: 100, but for the candles named, by the time they open. */
let turns: Record<string, Record<number, number>> = {}
let broken = new Set<string>()
historyDeps.candles = async (symbol, start, end) => {
  if (broken.has(symbol)) throw new Error('Pacifica is busy; read later')
  if (symbol === 'SOL') return uptrend(MARK, clock()).map(r => ({ ts: r.t, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v }))
  const out: Candle[] = []
  for (let ts = Math.ceil(start / M15) * M15; ts < end; ts += M15) {
    const [o, c] = [turns[symbol]?.[ts - M15] ?? 100, turns[symbol]?.[ts] ?? 100]
    out.push({ ts, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 1 })
  }
  return out
}
const goTo = (ms: number) => {
  Date.now = () => ms
}
beforeEach(async () => {
  T0 += 86_400_000
  goTo(T0)
  turns = {}
  broken = new Set()
  prices = { SOL: MARK, AAA: 100, BBB: 100 }
  // Each test has its own candles and its own trades.
  await closedCandles('SOL')
  forgetHistory()
  db().exec('DELETE FROM pac_m15; DELETE FROM pac_m15_upto; DELETE FROM positions')
  ensurePush()
})
after(() => {
  Date.now = clock
})

const W = 'Leaving111111111111111111111111111111111111'
/** One of its practice trades, open since `from`. */
function open(symbol: string, from: number, leave: OwnLeave | null, o: { side?: 'long' | 'short'; who?: string } = {}): number {
  return Number(
    db()
      .prepare(
        `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, liquidity, status, opened_at, hi, lo, context)
         VALUES (?, ?, ?, ?, 'perp', ?, 3, 20, 25, 75, 0.75, 100, ?, ?, ?, 0.03, 0, ?, NULL, 'open', ?, 100, 100, ?)`,
      )
      .run(W, o.who ?? 'agent', `pac-${symbol}`, symbol, o.side ?? 'long', o.side === 'short' ? 130 : 70, o.side === 'short' ? 110 : 90, o.side === 'short' ? 70 : 130, from / 1000, from / 1000, JSON.stringify({ why: 'It crossed.', ...(leave ? { leave } : {}) })).lastInsertRowid,
  )
}
const over105: OwnLeave = { long: [[{ a: { of: 'close', tf: '15m' }, is: 'above', b: { of: 'number', tf: '15m', n: 105 } }]] }
const how = (id: number) => {
  const p = positionById(id)!
  return [p.status, p.reason]
}

test('a practice trade closes at the look after the candle that makes its way out true, at the price then; those without one stay open', async () => {
  ensureUser(W)
  goTo(at(1))
  const its = open('AAA', at(1), over105)
  const plain = open('AAA', at(1), null)
  const yours = open('AAA', at(1), over105, { who: 'you' })
  const short = open('AAA', at(1), over105, { side: 'short' })
  turns.AAA = { [at(3)]: 106 }
  goTo(at(3, 14))
  assert.equal(await leavePractice(), 0)
  // Its candle has closed at 03:15; in the first seconds the exchange is still writing it.
  goTo(at(3, 15) + 3_000)
  assert.equal(await leavePractice(), 0)
  prices.AAA = 106.4
  goTo(at(3, 16))
  assert.equal(await leavePractice(), 1)
  assert.deepEqual([how(its), how(plain), how(yours), how(short)], [['closed', 'rule'], ['open', null], ['open', null], ['open', null]])
  const p = positionById(its)!
  assert.ok(Math.abs(p.exit! / 106.4 - 1) < 0.001, `closed at ${p.exit}`)
  assert.ok(p.pnl! > 4 && p.pnl! < 5, String(p.pnl))
  assert.equal((JSON.parse(p.context!) as { left: string }).left, 'price is above $105')
  assert.ok(stepsOf(W).some(s => /^I closed my AAA long practice trade by its rule \(price is above \$105\): \+\$4\.\d\d\.$/.test(s.text)), stepsOf(W).map(s => s.text).join(' | '))
  assert.equal(await leavePractice(), 0, 'once')
  // What the app shows of it: what came true, and no take profit 30% away, which stays in place all the same.
  const shown = view(p, new Map())
  assert.deepEqual([shown.target, shown.context?.left, p.target], [null, 'price is above $105', 130])
  assert.equal(view(positionById(plain)!, new Map()).target, 130)
})

test('looked at only hours later, it still finds the candle that went by; true when it went in already, it waits for the next', async () => {
  turns.AAA = { [at(3)]: 106, [at(9)]: 107 }
  goTo(at(1))
  const early = open('AAA', at(2), over105)
  const late = open('AAA', at(3, 20), over105)
  goTo(at(8))
  assert.equal(await leavePractice(), 1)
  assert.deepEqual([how(early)[0], how(late)[0]], ['closed', 'open'])
  goTo(at(9, 16))
  assert.equal(await leavePractice(), 1)
  assert.deepEqual(how(late), ['closed', 'rule'])
})

test('a pair whose candles can’t be read stops no other, and its time still counts; with no price there is nothing to close at yet', async () => {
  goTo(at(1))
  const [bad, timed, fine] = [open('BBB', at(1), over105), open('BBB', at(1), { ...over105, after: 120 }), open('AAA', at(1), over105)]
  turns.AAA = { [at(2)]: 106 }
  turns.BBB = { [at(2)]: 106 }
  broken = new Set(['BBB'])
  goTo(at(2, 16))
  assert.equal(await leavePractice(), 1)
  assert.deepEqual([how(bad)[0], how(timed)[0], how(fine)[0]], ['open', 'open', 'closed'])
  goTo(at(3, 1))
  delete prices.BBB
  assert.equal(await leavePractice(), 0)
  prices.BBB = 99
  goTo(at(3, 2))
  assert.equal(await leavePractice(), 1)
  assert.deepEqual([how(bad)[0], how(timed)], ['open', ['closed', 'rule']])
  assert.equal((JSON.parse(positionById(timed)!.context!) as { left: string }).left, '2 hours have passed')
  // Read again, it finds what it had missed.
  broken = new Set()
  goTo(at(3, 3))
  assert.equal(await leavePractice(), 1)
  assert.equal((JSON.parse(positionById(bad)!.context!) as { left: string }).left, 'price is above $105')
})

test('its practice goes in with the way out its strategy has then, and leaves by it after its rules have changed', async () => {
  Date.now = clock
  const w = 'LeavingTick1111111111111111111111111111111'
  const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'trend', own: { leave: { after: 60 } }, maxMove1h: 0.03, leverage: 5, marginPct: 0.1, stopPct: 0.02, targetPct: 0.3, cooldownMin: 30, maxPerDay: 3, rules: [], by: 'you' }
  const has = (s: object) => db().prepare("UPDATE agents SET status = 'trading', learned = ?, updated_at = ? WHERE wallet = ?").run(JSON.stringify({ trades: 5, wins: 3, pnl: 4, best: [], mistakes: [], strategy: s, needed: 0 }), now(), w)
  ensureUser(w)
  has(strategy)
  verdictDeps.callTrade = async () => ({ take: true, why: 'The trend holds.' })
  assert.equal(await agentTick(w), 1)
  const [p] = positionsOf(w, 'agent', 'open')
  const kept = (JSON.parse(p.context!) as { leave: { after: number; from: number } }).leave
  // With it, the candle its setup was on: anything but its minutes counts from there.
  assert.deepEqual([kept.after, kept.from % M15, p.opened_at * 1000 - kept.from >= 0 && p.opened_at * 1000 - kept.from < M15 + 10_000], [60, 0, true])
  has({ ...strategy, own: undefined })
  Date.now = () => p.opened_at * 1000 + 59 * 60_000
  assert.equal(await leavePractice(), 0)
  Date.now = () => p.opened_at * 1000 + 61 * 60_000
  assert.equal(await leavePractice(), 1)
  assert.deepEqual(how(p.id), ['closed', 'rule'])
  Date.now = clock
})

test('what closes a trade coming true while Claude thinks about it: it isn’t opened, and the log says why', async () => {
  Date.now = clock
  const w = 'LeavingOver1111111111111111111111111111111'
  // The clock says it at the next quarter, and Claude takes until just after that.
  const next = (Math.floor(clock() / M15) + 1) * M15
  const leave = { at: (next % 86_400_000) / 3_600_000 }
  const strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'trend', own: { leave }, maxMove1h: 0.03, leverage: 5, marginPct: 0.1, stopPct: 0.02, targetPct: 0.3, cooldownMin: 30, maxPerDay: 3, rules: [] }
  ensureUser(w)
  db().prepare("UPDATE agents SET status = 'trading', learned = ?, updated_at = ? WHERE wallet = ?").run(JSON.stringify({ trades: 5, wins: 3, pnl: 4, best: [], mistakes: [], strategy, needed: 0 }), now(), w)
  verdictDeps.callTrade = async () => (goTo(next + 1_000), { take: true, why: 'The trend holds.' })
  try {
    assert.equal(await agentTick(w), 0)
    assert.equal(positionsOf(w, 'agent', 'open').length, 0)
    const [last] = stepsOf(w, { account: 'practice' })
    assert.match(last.text, /^I passed on SOL: what closes that trade came true already \(it’s \d\d:(00|15|30|45) UTC\)\.$/)
  } finally {
    Date.now = clock
  }
})

// ---- with real money ----

type Row = Parameters<typeof closes.keepRule>[0]
type Fill = { orderId: number; clientId: null; symbol: string; side: string; amount: number; price: number; entry: number; fee: number; pnl: number; cause: string; at: number }
const fill = (orderId: number, side: Fill['side'], amount: number, price: number, atMs: number): Fill => ({ orderId, clientId: null, symbol: 'SOL', side, amount, price, entry: price, fee: 0, pnl: 0, cause: 'normal', at: atMs })
const R = 'LeavingReal1111111111111111111111111111111'

function order(id: number, t: number, leave: OwnLeave | null) {
  ensure()
  const row = Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, leave_by, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '92', 'sent', ?, ?, ?)").run(R, id, leave ? JSON.stringify(leave) : null, t).lastInsertRowid)
  return () => db().prepare('SELECT * FROM live_orders WHERE id = ?').get(row) as Row
}
/** What's open there: as its order left it, or what these fills leave. */
const position = (atMs: number, is: Fill[] | { amount: string; entry_price: string } = { amount: '0.32', entry_price: '70.9' }) => ({ symbol: 'SOL', side: 'bid', ...(Array.isArray(is) ? leaves(is) : is), margin: '0', funding: '0', isolated: false, liquidation_price: null, created_at: atMs })
const said = () => stepsOf(R, { account: 'real' }).map(s => s.text)
const notices = () => (db().prepare("SELECT title, body, url FROM push_outbox WHERE wallet = ? AND kind = 'close' ORDER BY id").all(R) as { title: string; body: string; url: string }[])

test('a real one: once its way out has come true it’s closed, for as many looks as that takes, and you hear when it won’t go', async () => {
  Date.now = clock
  const t = now()
  const o = order(9100, t - 7_200, over105)
  const opened = (t - 7_200) * 1000 + 300
  const deps = { ...closes.watchDeps }
  let came: { at: number; rows: never[] } | null = null
  let asked = 0
  let there: Record<string, unknown>[] | null = [position(opened)]
  let fills: Fill[] = [fill(9100, 'open_long', 0.32, 70.9, opened)]
  const sent: string[] = []
  let goes: () => void = () => {}
  closes.watchDeps.leaves = async () => (asked++, came)
  closes.watchDeps.positions = async () => {
    if (!there) throw new Error('busy')
    return there as never
  }
  closes.watchDeps.fills = async () => fills as never
  closes.watchDeps.close = async (_o, amount, why, of) => {
    goes()
    sent.push(`${amount} of ${of}, ${why.rule} ${why.words}`)
    return { orderId: 9101 }
  }
  try {
    // One with no way out of its own is never asked about.
    assert.equal(await closes.keepRule(order(9000, t - 7_200, null)(), t), 'ok')
    assert.equal(asked, 0)
    assert.equal(await closes.keepRule(o(), t), 'ok')
    assert.deepEqual([asked, sent.length, o().leave_now], [1, 0, null])
    // It has come true, and the exchange can't say what's open: nothing goes on a guess.
    came = { at: opened + 7_200_000, rows: [] }
    there = null
    assert.equal(await closes.keepRule(o(), t + 60), 'wait')
    assert.deepEqual([sent.length, (JSON.parse(o().leave_now!) as { at: number }).at], [0, t + 60])
    assert.ok(!said().some(x => /should close by its rule now/.test(x)), 'the next look most often has it')
    // From here on it's on its way out, also when the rule has stopped being true. A history running late holds it a while.
    came = null
    there = [position(opened)]
    const had = fills
    fills = []
    assert.equal(await closes.keepRule(o(), t + 120), 'wait')
    assert.deepEqual([sent.length, asked], [0, 2])
    fills = had
    // You closed some of it as its close was about to go: nothing went, and what's its own is worked out again at the next look.
    goes = () => {
      throw new ItChangedError('The SOL position has just changed, so nothing was sent.')
    }
    const steps = said().length
    assert.equal(await closes.keepRule(o(), t + 150), 'wait')
    assert.deepEqual([sent.length, said().length], [0, steps])
    // It doesn't go through: said once, and a notice only when the next look fails too.
    goes = () => {
      throw new Error('It didn’t close: Internal error.')
    }
    subscribe(R, { endpoint: 'https://fcm.googleapis.com/fcm/send/leaving', keys: { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } })
    const before = notices().length
    db().prepare('UPDATE live_orders SET leave_now = ? WHERE id = ?').run(JSON.stringify({ at: t + 180, words: 'price is above $105' }), o().id)
    assert.equal(await closes.keepRule(o(), t + 180), 'failed')
    assert.ok(said().includes('My SOL long should close by its rule now (price is above $105), and my close didn’t go through. I keep trying.'), said().join(' | '))
    assert.equal(notices().length, before)
    assert.equal(await closes.keepRule(o(), t + 240), 'failed')
    assert.equal(await closes.keepRule(o(), t + 300), 'failed')
    assert.deepEqual(notices().slice(before), [{ title: 'Your agent’s SOL trade didn’t close yet', body: 'My SOL long should close by its rule now (price is above $105), and my close didn’t go through. I keep trying, and you can close it on the Trade page.', url: '/trade?m=pac-SOL' }])
    // Taken, and nothing answered to see it through: it says that, and looks again.
    goes = () => {
      throw new UnseenCloseError('The exchange took the close.')
    }
    assert.equal(await closes.keepRule(o(), t + 360), 'failed')
    assert.ok(said().includes('My SOL long should close by its rule now (price is above $105), and I sent its close. I look again in a minute to see that it went through.'))
    assert.deepEqual([notices().length, notices().at(-1)!.title, notices().at(-1)!.body], [before + 2, 'Your agent’s SOL trade didn’t close yet', 'My SOL long should close by its rule now (price is above $105). I sent its close, and nothing shows yet that it went through. I keep looking, and you can close it on the Trade page.'])
    assert.equal(await closes.keepRule(o(), t + 390), 'failed')
    assert.equal(notices().length, before + 2, 'each said once')
    // And closed: all of it that's still open, as its rule.
    goes = () => {}
    assert.equal(await closes.keepRule(o(), t + 420), 'closed')
    assert.deepEqual(sent, ['0.32 of 0.32, true Closed by its rule: price is above $105.'])
    goes = () => {
      throw new NoPositionError('There’s no open SOL position any more.')
    }
    assert.equal(await closes.keepRule(o(), t + 480), 'gone')
  } finally {
    Object.assign(closes.watchDeps, deps)
  }
})

test('nothing but what is its own is ever closed by its rule: not a trade its stop has ended, not one you opened after it, and only the part still open', async () => {
  Date.now = clock
  const t = now()
  const opened = (t - 7_200) * 1000 + 300
  const deps = { ...closes.watchDeps }
  let there: Record<string, unknown>[] = []
  let fills: Fill[] = []
  const sent: string[] = []
  closes.watchDeps.leaves = async () => ({ at: t * 1000, rows: [] })
  closes.watchDeps.positions = async () => there as never
  closes.watchDeps.fills = async () => fills as never
  closes.watchDeps.close = async (_o, amount) => (sent.push(amount), { orderId: 1 })
  try {
    // Its stop filled as the rule came true: no position, nothing to send.
    const a = order(9200, t - 7_200, { after: 120 })
    assert.equal(await closes.keepRule(a(), t), 'gone')
    // One you opened on the same side a little later, the size of its own: its own has closed, so this isn't it.
    there = [position(opened + 3_600_000)]
    fills = [fill(9200, 'open_long', 0.32, 70.9, opened), fill(9201, 'close_long', 0.32, 69.4, opened + 60_000), fill(9300, 'open_long', 0.32, 70, opened + 3_600_000)]
    assert.equal(await closes.keepRule(a(), t), 'gone')
    assert.deepEqual(sent, [])
    // Half of it closed already, and you added to the position: the half that's left of its own goes.
    const b = order(9400, t - 7_200, { after: 120 })
    fills = kept([fill(9400, 'open_long', 0.32, 70.9, opened), fill(9401, 'close_long', 0.16, 72, opened + 60_000), fill(9500, 'open_long', 1, 71, opened + 120_000)])
    there = [position(opened, fills)]
    assert.equal(await closes.keepRule(b(), t), 'closed')
    assert.deepEqual(sent, ['0.16'])
  } finally {
    Object.assign(closes.watchDeps, deps)
  }
})

test('once the exchange took its close, what’s left there is yours, and it never says it hasn’t closed it, however late the history runs', async () => {
  Date.now = clock
  const t = now()
  const opened = (t - 3_900) * 1000 + 300
  const deps = { ...closes.watchDeps }
  // Its order, and the same again from you ten minutes on.
  let fills: Fill[] = kept([fill(9800, 'open_long', 0.32, 70.9, opened), fill(9801, 'open_long', 0.32, 71, opened + 600_000)])
  let there: Record<string, unknown>[] = [position(opened, fills)]
  closes.watchDeps.leaves = async () => ({ at: t * 1000, rows: [] })
  closes.watchDeps.positions = async () => there as never
  closes.watchDeps.fills = async () => fills as never
  closes.watchDeps.close = async (o, amount) => {
    // As ./real.ts keeps a close the exchange took: what it closed, and what was open as it went out.
    db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, close_reason, reduce_only, state, held, rest, order_id, client_id, at) VALUES (?, 'agent', 'SOL', 'long', ?, 23, 3, 'rule', 1, 'sent', '0.64', 0, 9802, 'its-close', ?)").run(R, amount, t)
    there = [position(opened, [...fills, fill(9802, 'close_long', 0.32, 72, t * 1000)])]
    return { orderId: 9802 }
  }
  try {
    const a = order(9800, t - 3_900, { after: 60 })
    assert.equal(await closes.keepRule(a(), t), 'closed')
    const [n, m] = [said().length, notices().length]
    // The size its order had, all of it yours, and a history that doesn't show the close for minutes.
    for (const s of [60, 120, 180, 240]) assert.equal(await closes.keepRule(a(), t + s), 'part')
    assert.deepEqual([said().length, notices().length], [n, m])
    fills = kept([...fills, fill(9802, 'close_long', 0.32, 72, t * 1000)])
    assert.equal(await closes.keepRule(a(), t + 300), 'part')
    // One that nobody answered did the same, and the exchange can't say what's open, or its history is late: it says the close is
    // on its way, not that it sent none.
    const c = order(9805, t - 3_600, { after: 60 })
    db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, close_reason, reduce_only, state, held, client_id, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 23, 3, 'rule', 1, 'unknown', '0.64', 'no-answer', ?)").run(R, t)
    fills = kept([fill(9805, 'open_long', 0.32, 70.9, (t - 3_600) * 1000 + 300), fill(9806, 'open_long', 0.32, 71, (t - 3_000) * 1000)])
    // You added some more since, so the size alone doesn't say that it went through.
    there = [position((t - 3_600) * 1000 + 300, [...fills, fill(9807, 'close_long', 0.32, 72, t * 1000), fill(9808, 'open_long', 0.4, 72, (t + 30) * 1000)])]
    const shows = closes.watchDeps.positions
    closes.watchDeps.positions = async () => {
      throw new Error('Pacifica is busy')
    }
    assert.equal(await closes.keepRule(c(), t + 60), 'failed')
    closes.watchDeps.positions = shows
    assert.equal(await closes.keepRule(c(), t + 120), 'failed')
    assert.equal(said()[0], 'My SOL long should close by its rule now (1 hour has passed), and I sent its close. I look again in a minute to see that it went through.')
    assert.ok(!said().some(x => /1 hour has passed.*haven’t closed it/.test(x)))
    // A close that took only some of it leaves the rest its own: found out later, it's no longer one that took it all.
    const b = order(9810, t - 3_000, { after: 60 })
    db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, close_reason, reduce_only, state, held, order_id, client_id, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 23, 3, 'rule', 1, 'sent', NULL, 9811, 'some-of-it', ?)").run(R, t + 1)
    fills = kept([fill(9810, 'open_long', 0.32, 70.9, (t - 3_000) * 1000 + 300), fill(9811, 'close_long', 0.2, 72, (t + 1) * 1000)])
    there = [position((t - 3_000) * 1000 + 300, fills)]
    const went: string[] = []
    closes.watchDeps.close = async (_o, amount) => (went.push(amount), { orderId: 9812 })
    assert.equal(await closes.keepRule(b(), t + 60), 'closed')
    assert.deepEqual(went, ['0.12'])
  } finally {
    Object.assign(closes.watchDeps, deps)
    db().prepare("DELETE FROM live_orders WHERE wallet = ? AND (order_id BETWEEN 9800 AND 9819 OR client_id = 'no-answer')").run(R)
  }
})

test('a trade with no stop that the exchange won’t show enough of to close: you hear about it after three minutes, once', async () => {
  Date.now = clock
  const t = now()
  const opened = (t - 7_200) * 1000 + 300
  const deps = { ...closes.watchDeps }
  let shows = false
  const sent: string[] = []
  closes.watchDeps.positions = async () => [position(opened)] as never
  closes.watchDeps.fills = async () => {
    if (!shows) throw new Error('Pacifica is busy')
    return [fill(9830, 'open_long', 0.32, 70.9, opened)] as never
  }
  closes.watchDeps.orders = async () => []
  closes.watchDeps.close = async (_o, amount) => (sent.push(amount), { orderId: 9831 })
  try {
    const a = order(9830, t - 7_200, null)
    const n = notices().length
    for (const s of [0, 60, 120]) assert.equal(await closes.keepStop(a(), [], t + s), 'seen')
    assert.equal(notices().length, n, 'a minute or two is the exchange catching its breath')
    for (const s of [180, 240, 3_600]) assert.equal(await closes.keepStop(a(), [], t + s), 'seen')
    const words = 'Your SOL long has no stop on the exchange. The exchange doesn’t show yet how much of that position is mine, so I haven’t closed it. I look again every minute, and you can close it on the Trade page.'
    assert.deepEqual(notices().slice(n).map(x => [x.title, x.body, x.url]), [['Your SOL long has no stop', words, '/trade?m=pac-SOL']])
    assert.equal(said()[0], words)
    shows = true
    assert.equal(await closes.keepStop(a(), [], t + 3_660), 'closed')
    assert.deepEqual(sent, ['0.32'])
  } finally {
    Object.assign(closes.watchDeps, deps)
    db().prepare('DELETE FROM live_orders WHERE wallet = ? AND order_id = 9830').run(R)
  }
})

test('what it can’t tell from yours it never closes by its rule, however long that takes, and you hear about it; with no key you hear at once', async () => {
  Date.now = clock
  const t = now()
  const opened = (t - 7_200) * 1000 + 300
  const deps = { ...closes.watchDeps }
  let there: Record<string, unknown>[] = []
  let fills: Fill[] = []
  let key = true
  const sent: string[] = []
  closes.watchDeps.leaves = async () => ({ at: t * 1000, rows: [] })
  closes.watchDeps.positions = async () => there as never
  closes.watchDeps.orders = async () => []
  closes.watchDeps.fills = async () => (reads++, fills as never)
  closes.watchDeps.close = async (_o, amount) => {
    if (!key) throw new NoKeyError('Approve trading again to close it here.')
    return (sent.push(amount), { orderId: 1 })
  }
  subscribe(R, { endpoint: 'https://fcm.googleapis.com/fcm/send/leaving', keys: { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') } })
  closes.watchDeps.signs = () => key
  let reads = 0
  const late = 'The exchange doesn’t show yet how much of that position is mine, so I haven’t closed it. I keep looking'
  try {
    // Half a SOL was sold there by hand, and its history doesn't show that yet: whose is what's left?
    const a = order(9600, t - 7_200, { after: 120 })
    fills = kept([fill(9600, 'open_long', 0.32, 70.9, opened), fill(9601, 'open_long', 1, 71, opened + 60_000)])
    there = [position(opened, [...fills, fill(9602, 'close_long', 0.5, 72, opened + 120_000)])]
    const n = notices().length
    for (const s of [0, 60, 120]) assert.equal(await closes.keepRule(a(), t + s), 'wait')
    assert.equal(said()[0], `My SOL long should close by its rule now (2 hours have passed). ${late}.`)
    assert.deepEqual([sent, notices().length], [[], n], 'a history can run some minutes behind')
    // Longer than one with no stop would wait, and it still leaves it alone. After ten minutes it asks every five.
    for (const s of [180, 240, 300, 360, 420, 480, 540, 600]) assert.equal(await closes.keepRule(a(), t + s), 'wait')
    assert.equal(reads, 11)
    for (let s = 660; s <= 7_200; s += 60) assert.equal(await closes.keepRule(a(), t + s), 'wait')
    assert.deepEqual([sent, reads], [[], 11 + 22])
    assert.deepEqual(notices().slice(n).map(x => [x.title, x.body]), [['Your agent’s SOL trade didn’t close yet', `My SOL long should close by its rule now (2 hours have passed). ${late}, and you can close it on the Trade page.`]])
    // Shown at last: its own went first, so all that's left is yours.
    fills = kept([...fills, fill(9602, 'close_long', 0.5, 72, opened + 120_000)])
    assert.equal(await closes.keepRule(a(), t + 7_500), 'part')
    assert.deepEqual(sent, [])
    // You took the key back: it says so at once, and what you can do, and tries nothing else.
    const b = order(9700, t - 7_200, { after: 120 })
    there = [position(opened)]
    fills = [fill(9700, 'open_long', 0.32, 70.9, opened)]
    key = false
    const m = notices().length
    assert.equal(await closes.keepRule(b(), t), 'failed')
    const words = 'My SOL long should close by its rule now (2 hours have passed), and without your trading key I can’t close it. Approve trading again, or close it on Pacifica.'
    assert.deepEqual([said()[0], notices().length], [words, m + 1])
    reads = 0
    assert.equal(await closes.keepRule(b(), t + 60), 'failed')
    assert.equal(reads, 0, 'and with nothing to sign a close with, nothing is read for it')
    assert.deepEqual(notices().slice(m).map(x => [x.title, x.body]), [['Your agent can’t close its SOL trade', words]])
    // With its stop gone too, that comes first.
    assert.equal(await closes.keepStop(b(), [], t + 120), 'seen')
    assert.equal(await closes.keepStop(b(), [], t + 180), 'failed')
    assert.equal(reads, 0)
    assert.deepEqual([notices().at(-1)!.title, notices().at(-1)!.body], ['Your agent’s SOL trade has no stop', 'My SOL long has no stop on the exchange, and without your trading key I can’t close it. Close it on Pacifica now, or approve trading again.'])
    // Approved again: it closes at the next look, though its rule stopped being true long before, and though it had tried a
    // minute ago.
    assert.equal(await closes.keepRule(b(), t + 3_540), 'failed')
    key = true
    closes.watchDeps.leaves = async () => null
    assert.equal(await closes.keepRule(b(), t + 3_600), 'closed')
    assert.deepEqual(sent, ['0.32'])
  } finally {
    Object.assign(closes.watchDeps, deps)
    db().prepare('DELETE FROM live_orders WHERE order_id IN (9600, 9700)').run()
  }
})

test('one that has lost its stop as well is closed for that, once; one whose orders can’t be read still leaves by its rule', async () => {
  Date.now = clock
  const t = now()
  const w = 'LeavingBoth1111111111111111111111111111111'
  ensure()
  const put = (id: number, seen: number | null) => Number(db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, state, order_id, leave_by, nostop_seen, pos_ms, at) VALUES (?, 'agent', 'SOL', 'long', '0.32', 22.4, 3, '69.42', '92', 'sent', ?, '{\"after\":60}', ?, ?, ?)").run(w, id, seen, (t - 7_200) * 1000 + 300, t - 7_200).lastInsertRowid)
  const deps = { ...closes.watchDeps }
  const sent: string[] = []
  const opened = (t - 7_200) * 1000 + 300
  let orders: Response | null = null
  closes.watchDeps.positions = async () => [position(opened)] as never
  closes.watchDeps.close = async (_o, _amount, why) => (sent.push(why.words), { orderId: 1 })
  const real = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.includes('/positions')) return reply([position(opened)])
    if (url.includes('/orders')) return orders ?? reply([])
    if (url.includes('/account')) return reply({ positions_count: 1 })
    return real(input, init)
  }) as typeof fetch
  try {
    const a = put(9600, t - 120)
    closes.watchDeps.fills = async () => [fill(9600, 'open_long', 0.32, 70.9, opened)] as never
    await closes.watchReal()
    assert.deepEqual(sent, ['Closed: it had no stop.'], 'one close, not two')
    db().prepare('DELETE FROM live_orders WHERE id = ?').run(a)
    sent.length = 0
    put(9700, null)
    closes.watchDeps.fills = async () => [fill(9700, 'open_long', 0.32, 70.9, opened)] as never
    orders = new Response('busy', { status: 503 })
    const quiet = console.error
    console.error = () => {}
    try {
      await closes.watchReal()
    } finally {
      console.error = quiet
    }
    assert.deepEqual(sent, ['Closed by its rule: 1 hour has passed.'])
  } finally {
    globalThis.fetch = real
    Object.assign(closes.watchDeps, deps)
  }
})

test('a practice trade its rule closed at a loss isn’t waited after, unless you asked for that; a stop always is, whatever closed since', async () => {
  const { lastLoss } = await import('../lib/practice/book')
  const { onlyStops } = await import('../lib/agent/own')
  goTo(at(1))
  const ruled = open('AAA', at(1), over105, { side: 'long' })
  const stopped = open('BBB', at(1), null)
  const end = (id: number, h: number, pnl: number, reason: string) => db().prepare("UPDATE positions SET status = 'closed', closed_at = ?, exit = 99, pnl = ?, reason = ? WHERE id = ?").run(at(h) / 1000, pnl, reason, id)
  end(ruled, 4, -0.8, 'rule')
  const own = { leave: over105 }
  assert.deepEqual([lastLoss(W, 'agent', !onlyStops({ own })), lastLoss(W, 'agent', !onlyStops({ own, anyLoss: true })), lastLoss(W, 'agent', !onlyStops({}))], [null, at(4) / 1000, at(4) / 1000])
  end(stopped, 3, -1.2, 'stop')
  assert.deepEqual([lastLoss(W, 'agent', false), lastLoss(W, 'agent', true)], [at(3) / 1000, at(4) / 1000])
  end(ruled, 5, 0.9, 'rule')
  assert.deepEqual([lastLoss(W, 'agent', false), lastLoss(W, 'agent', true)], [at(3) / 1000, at(3) / 1000], 'a win since doesn’t end it')
})

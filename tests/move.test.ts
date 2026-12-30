import { test, after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import bs58 from 'bs58'
import nacl from 'tweetnacl'
import { NextRequest } from 'next/server'

/**
 * Moving the stop or the take profit of an open trade, end to end and with no money: the app's own route, the server's
 * checks, and a made-up exchange that treats a new line the ways the real one was seen to (23 Dec, public accounts): it
 * takes the old one's place under a new id, or stands beside it until that is cancelled. It can also refuse, answer
 * nothing, and be late to show what it did. One thing is watched at every request: a trade that had a stop has one.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-move-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.SOLANA_RPC = 'http://rpc.invalid'
process.env.SESSION_SECRET = 'a-secret-for-tests-only-0123456789abcdef'
process.env.COINGECKO_API_KEY = 'test-only-not-a-key'
delete process.env.ANTHROPIC_API_KEY
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const MARK = 70.84
const PAIRS = { SOL: { mark: MARK, tick: '0.01', lot: '0.01' }, BTC: { mark: 100_000, tick: '1', lot: '0.00001' } }
const now = Date.now()
const dayStart = Math.floor(now / 86_400_000) * 86_400_000
type Row = Record<string, unknown> & { order_id: number; symbol: string; side: string; stop_price: string; order_type: string }

// ---- the made-up exchange ----
let account: Record<string, unknown>
let positions: Record<string, unknown>[] = []
let openOrders: Row[] = []
let points: { account_equity: string; pnl: string; timestamp: number }[] = []
let sent: { url: string; body: Record<string, unknown> }[] = []
let ids = 100
/** What it does with a new line where one stands. */
let way: 'replaces' | 'adds' | 'edits' = 'replaces'
/** Which side it wants named: the one that closes the position, as its example has it, or the position's own, as its docs do. */
let names: 'closing' | 'own' = 'closing'
/** Its next answers to a new line: a refusal in its words, or no answer with the line set, or not. */
let answers: ({ no: string; status?: number } | 'silent, set' | 'silent, not set')[] = []
/** It won't cancel; its list of open orders doesn't answer; it shows the list from before for this many reads. */
let keeps = false
let ordersDown = false
let late: { list: Row[]; reads: number } | null = null
/** Something that happens while a new line is on its way; or while the positions are read for one. */
let meanwhile: (() => unknown) | null = null
let reading: (() => unknown) | null = null
/** Something that happens right after a new line is set. */
let landed: (() => unknown) | null = null
/** Something that happens as an old line is cancelled; the cancel itself is turned away then. */
let cancelling: (() => unknown) | null = null
/** Something that happens while the leverage of an order is being set, right before the order. */
let ordering: (() => unknown) | null = null
/** Every request that left the trade without a stop, though it had one. */
let bare: string[] = []
/** What was read from it, in order. */
let reads: string[] = []
let hadStop = false

const reply = (data: unknown, status = 200) => new Response(JSON.stringify(status === 200 ? { success: true, data, error: null, code: null } : { success: false, data: null, error: data, code: status }), { status, headers: { 'content-type': 'application/json' } })
const stops = (symbol = 'SOL') => openOrders.filter(o => o.symbol === symbol && o.order_type.startsWith('stop')).map(o => Number(o.stop_price))
const takes = (symbol = 'SOL') => openOrders.filter(o => o.symbol === symbol && o.order_type.startsWith('take')).map(o => Number(o.stop_price))
const child = (symbol: string, side: string, kind: 'stop_loss' | 'take_profit', price: string, more: Record<string, unknown> = {}): Row => ({ order_id: ++ids, symbol, side, price: '0', initial_amount: '0', stop_price: price, order_type: `${kind}_market`, reduce_only: true, created_at: Date.now(), ...more })
const watch = (what: string) => {
  if (hadStop && positions.some(p => p.symbol === 'SOL') && !stops().length) bare.push(what)
  hadStop ||= stops().length > 0
}

function setLines(body: Record<string, unknown>, closing: string) {
  for (const kind of ['stop_loss', 'take_profit'] as const) {
    const to = body[kind] as { stop_price: string } | undefined
    if (!to) continue
    const old = openOrders.filter(o => o.symbol === body.symbol && o.order_type.startsWith(kind))
    if (way === 'edits' && old.length) old.forEach(o => (o.stop_price = to.stop_price))
    else openOrders = [...openOrders.filter(o => way === 'adds' || !old.includes(o)), child(String(body.symbol), closing, kind, to.stop_price)]
  }
}

globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  const method = (init?.method ?? 'GET').toUpperCase()
  if (url.startsWith('http://rpc.invalid')) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { value: [] } }))
  if (method !== 'GET') {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    sent.push({ url: url.replace(/^.*\/api\/v1/, ''), body })
    if (url.endsWith('/account/leverage')) {
      const go = ordering
      ordering = null
      await go?.()
      return reply({})
    }
    if (url.endsWith('/agent/bind')) return reply({})
    if (url.endsWith('/orders/create_market')) {
      const closing = body.side === 'bid' ? 'ask' : 'bid'
      const { mark } = PAIRS[body.symbol as 'SOL' | 'BTC']
      const rest = positions.filter(p => p.symbol !== body.symbol)
      positions = body.reduce_only ? rest : [...rest, { symbol: body.symbol, side: body.side, amount: body.amount, entry_price: String(mark), margin: '0', funding: '0', isolated: false, liquidation_price: String(mark * (body.side === 'bid' ? 0.68 : 1.32)), created_at: Date.now() }]
      openOrders = openOrders.filter(o => o.symbol !== body.symbol)
      for (const kind of ['stop_loss', 'take_profit'] as const) if (body[kind]) openOrders.push(child(String(body.symbol), closing, kind, (body[kind] as { stop_price: string }).stop_price))
      account = { ...account, positions_count: positions.length }
      watch('order')
      return reply({ order_id: ++ids })
    }
    if (url.endsWith('/positions/tpsl')) {
      const go = meanwhile
      meanwhile = null
      await go?.()
      const answer = answers.shift()
      if (answer && typeof answer === 'object') return reply(answer.no, answer.status ?? 400)
      const p = positions.find(x => x.symbol === body.symbol)
      const closing = p?.side === 'bid' ? 'ask' : 'bid'
      if (!p || (names === 'closing' ? body.side !== closing : body.side !== p.side)) return reply('Position not found', 400)
      if (answer !== 'silent, not set') setLines(body, closing)
      landed?.()
      landed = null
      watch('line')
      if (answer) throw new TypeError('fetch failed')
      return reply({})
    }
    if (url.endsWith('/orders/stop/cancel')) {
      const go = cancelling
      cancelling = null
      await go?.()
      if (keeps || go) return reply('Internal error', 500)
      if (!openOrders.some(o => o.order_id === body.order_id)) return reply('Order not found', 400)
      openOrders = openOrders.filter(o => o.order_id !== body.order_id)
      watch('cancel')
      return reply({})
    }
    throw new Error(`blocked ${method} ${url}`)
  }
  reads.push(url.replace(/^.*\/api\/v1/, '').split('?')[0])
  if (url.startsWith('https://pro-api.coingecko.com/api/v3/simple/price')) return new Response(JSON.stringify({ solana: { usd: 70.8 }, bitcoin: { usd: 100_010 } }), { headers: { 'content-type': 'application/json' } })
  if (url.includes('/info/prices')) return reply(Object.entries(PAIRS).map(([symbol, { mark }]) => ({ symbol, mark: String(mark), mid: String(mark), oracle: String(mark), funding: '0.0000125', open_interest: '1', volume_24h: '1', yesterday_price: String(mark), timestamp: now })))
  if (/\/info(\?|$)/.test(url)) return reply(Object.entries(PAIRS).map(([symbol, { tick, lot }]) => ({ symbol, instrument_type: 'perpetual', max_leverage: 20, min_order_size: '10', tick_size: tick, lot_size: lot, funding_rate: '0' })))
  if (url.includes('/account/settings')) return reply({ margin_settings: [{ symbol: 'SOL', isolated: false, leverage: 3 }] })
  if (url.includes('/account/balance/history')) return reply([])
  if (url.includes('/account?')) return reply(account)
  if (url.includes('/positions?')) {
    reading?.()
    reading = null
    return reply(positions)
  }
  if (url.includes('/orders?')) {
    if (ordersDown) return reply('Internal error', 500)
    if (late && late.reads-- > 0) return reply(late.list)
    return reply(openOrders)
  }
  if (url.includes('/portfolio?')) return reply(points)
  if (url.includes('/trades/history?')) return reply([])
  throw new Error(`blocked GET ${url}`)
}) as typeof fetch

const { db } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { COOKIE, newChallenge, verifyChallenge } = await import('../lib/session')
const { messageFor } = await import('../lib/live/sign')
const { costOf, noteRate, resetBudget } = await import('../lib/markets/pacbudget')
const real = await import('../lib/live/real')
const move = await import('../lib/live/move')
const limits = await import('../lib/live/limits')
const route = await import('../app/api/real/route')

const owner = nacl.sign.keyPair()
const wallet = bs58.encode(owner.publicKey)
const sign = (m: string) => bs58.encode(nacl.sign.detached(new TextEncoder().encode(m), owner.secretKey))
const challenge = newChallenge(wallet, 'nacvik.test')
const cookie = `${COOKIE}=${verifyChallenge(wallet, challenge.nonce, sign(challenge.message))}`

/** What the app's own buttons send, answered as they'd see it. */
async function tap(body: Record<string, unknown>): Promise<{ status: number; body: { error?: string; stop?: number | null; target?: number | null } }> {
  const r = await route.POST(new NextRequest('http://localhost/api/real', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) }))
  return { status: r.status, body: await r.json() }
}
const moveTo = (lines: { stop?: number; target?: number }) => tap({ action: 'move', symbol: 'SOL', ...lines })
const no = async (lines: { stop?: number; target?: number }, re: RegExp) => {
  const before = sent.length
  const r = await moveTo(lines)
  assert.equal(r.status, 400, JSON.stringify(r.body))
  assert.match(r.body.error!, re)
  return sent.length - before
}
const lastMove = () => db().prepare('SELECT part, was, price, extra, state, error FROM live_moves ORDER BY id DESC LIMIT 1').get() as { part: string; was: string | null; price: string; extra: number; state: string; error: string | null }
const view = async () => (await real.realView(wallet)).positions[0]

ensureUser(wallet)
const bind = real.prepareBind(wallet, { declared: true })
await real.completeBind(wallet, sign(bind.message), bind.timestamp, bind.expiryWindow, { declared: true })

/** Before each: $100, and a long of 0.84 SOL from 70.84 (about $60), its stop at 69.4 and its take profit at 73.2. */
beforeEach(async () => {
  account = { balance: '100', account_equity: '100', available_to_spend: '100', available_to_withdraw: '100', taker_fee: '0.0004', positions_count: 0 }
  points = [{ account_equity: '100', pnl: '0', timestamp: dayStart - 900_000 }, { account_equity: '100', pnl: '0', timestamp: dayStart }, { account_equity: '100', pnl: '0', timestamp: now - 60_000 }]
  positions = []
  openOrders = []
  way = 'replaces'
  names = 'closing'
  answers = []
  keeps = ordersDown = hadStop = false
  late = meanwhile = reading = ordering = landed = cancelling = null
  bare = []
  resetBudget()
  db().exec("DELETE FROM live_orders; DELETE FROM live_moves; UPDATE live_accounts SET mine_stopped_day = NULL, stopped_day = NULL, crossed_at = NULL, day = NULL, day_start_equity = NULL, day_start_ms = NULL, mine = NULL")
  real.forgetReads(wallet)
  const r = await tap({ action: 'order', market: 'pac-SOL', side: 'long', marginUsd: 20, leverage: 3, stopPrice: 69.4, targetPrice: 73.2 })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  db().exec('UPDATE live_orders SET at = at - 60')
  sent = []
})

test('your long closes and you open a short while its line is on the way: nothing of the long goes onto that, whether the list answers or not', async () => {
  const [long] = positions
  for (const answers of ['at once', 'the second time', 'never']) {
    positions = [long]
    openOrders = [child('SOL', 'ask', 'stop_loss', '69.4'), child('SOL', 'ask', 'take_profit', '73.2')]
    account = { ...account, positions_count: 1 }
    sent = []
    meanwhile = () => {
      positions = [{ ...long, side: 'ask', amount: '0.5', created_at: Date.now() }]
      openOrders = [child('SOL', 'bid', 'stop_loss', '72')]
      // A list that leaves one out is no answer.
      account = { ...account, positions_count: answers === 'at once' ? 1 : 2 }
      if (answers === 'the second time') reading = () => void (account = { ...account, positions_count: 1 })
    }
    const r = await moveTo({ stop: 70 })
    assert.equal(r.status, 400)
    assert.match(r.body.error!, answers !== 'never' ? /^Your SOL long has closed, so there’s no stop to move\.$/ : /^Your stop didn’t move\. The exchange can’t say right now whether your SOL long is still open\. Try again in a moment\.$/)
    assert.deepEqual([stops(), takes(), sent.filter(x => x.url === '/positions/tpsl').length], [[72], [], 1])
  }
})

test('a stop and a take profit given as prices go to the exchange as they stand', async () => {
  await tap({ action: 'close', symbol: 'SOL' })
  db().exec('DELETE FROM live_orders')
  sent = []
  await tap({ action: 'order', market: 'pac-SOL', side: 'long', marginUsd: 20, leverage: 3, stopPrice: 69.37, targetPrice: 73.21, stopPct: 0.05 })
  const order = sent.at(-1)!
  assert.equal(order.url, '/orders/create_market')
  assert.equal((order.body.stop_loss as { stop_price: string }).stop_price, '69.37')
  assert.equal((order.body.take_profit as { stop_price: string }).stop_price, '73.21')
})

test('a stop moved closer: one request, signed for this, for the whole position, with the take profit as it stands', async () => {
  const r = await moveTo({ stop: 70.004 })
  assert.deepEqual([r.status, r.body], [200, { stop: 70, target: 73.2 }])
  assert.deepEqual(sent.map(x => x.url), ['/positions/tpsl'])
  const { account: who, agent_wallet, signature, timestamp, expiry_window, ...data } = sent[0].body as Record<string, string> & { timestamp: unknown; expiry_window: unknown }
  assert.equal(who, wallet)
  assert.ok(nacl.sign.detached.verify(new TextEncoder().encode(messageFor('set_position_tpsl', data, Number(timestamp), Number(expiry_window))), bs58.decode(signature), bs58.decode(agent_wallet)))
  const [stop, take] = [data.stop_loss, data.take_profit] as unknown as Record<string, unknown>[]
  assert.deepEqual([data.symbol, data.side, stop.stop_price, stop.trigger_price_type, take.stop_price], ['SOL', 'ask', '70.00', 'mark_price', '73.20'])
  assert.ok(!('amount' in stop) && stop.client_order_id !== take.client_order_id)
  const row = lastMove()
  assert.deepEqual([row.part, row.was, row.price, row.extra, row.state], ['stop', '69.4', '70.00', 0, 'sent'])
  const said = db().prepare("SELECT text FROM events WHERE kind = 'live_move' ORDER BY id DESC LIMIT 1").get() as { text: string }
  assert.equal(said.text, 'You moved the stop of your SOL long from $69.4 to $70.00.')
})

test('whichever way the exchange does it, one stop and one take profit stand after, and never none', async () => {
  for (const x of ['replaces', 'adds', 'edits'] as const) {
    way = x
    for (const [stop, target] of [[70, undefined], [undefined, 74], [70.3, 73.5], [69.9, undefined]] as const) {
      const r = await moveTo({ stop, target })
      assert.equal(r.status, 200, `${x}: ${r.body.error}`)
      assert.deepEqual([stops(), takes()], [[r.body.stop], [r.body.target]], x)
      if (stop) assert.equal(r.body.stop, stop)
      if (target) assert.equal(r.body.target, target)
    }
  }
  assert.deepEqual(bare, [])
})

test('the same price again sends nothing, and a price is asked for', async () => {
  const r = await moveTo({ stop: 69.4 })
  assert.deepEqual([r.status, r.body.stop, sent.length], [200, 69.4, 0])
  await no({}, /Pick a new price/)
  await no({ stop: Number.NaN }, /Pick a (new )?price/)
})

test('a line on the wrong side, on top of the price, or past liquidation is refused before anything is sent', async () => {
  assert.equal(await no({ stop: 71 }, /A long’s stop goes below the price\./), 0)
  assert.equal(await no({ target: 70 }, /A long’s take profit goes above the price\./), 0)
  assert.equal(await no({ stop: 70.8 }, /at once\. Leave at least 0\.2%, or close the trade\./), 0)
  assert.equal(await no({ target: 70.9 }, /at once\. Leave at least 0\.2%/), 0)
  assert.equal(await no({ stop: 48.5 }, /liquidated/), 0)
  assert.deepEqual([stops(), takes()], [[69.4], [73.2]])
})

test('further away it can lose more: your limit a trade holds, as when it opened', async () => {
  // $100 at 2%: $2 a trade. At 69.1 this one loses $1.81 with slippage and fees; at 68.9, $1.98; at 68.8, $2.06.
  const r = await moveTo({ stop: 69.1 })
  assert.equal(r.status, 200, r.body.error)
  assert.ok(lastMove().extra > 0.2 && lastMove().extra < 0.3, `it adds about 25 cents: ${lastMove().extra}`)
  assert.equal(await no({ stop: 68.8 }, /With its stop there, this trade could lose \$2\.06\. Your limit is \$2\.00 a trade \(2% of your account\)\./), 0)
  assert.equal((await moveTo({ stop: 68.9 })).status, 200)
  // A looser limit counts at once.
  real.setMyLimits(wallet, { riskPct: 0.03 })
  assert.equal((await moveTo({ stop: 68.8 })).status, 200)
  assert.deepEqual(stops(), [68.8])
})

test('your day stop holds too: past it a stop can’t move away, and closer it always can', async () => {
  // Down $3.80 today: the day ends at −$5, and this trade can still lose $1.24 at 69.4.
  account = { ...account, account_equity: '96.2' }
  assert.equal(await no({ stop: 69.2 }, /the day would be down \$5\.\d\d if every open trade hit its stop, past your day stop of −\$5\.00\./), 0)
  assert.equal((await moveTo({ stop: 69.9 })).status, 200)
  // The day has stopped.
  db().exec(`UPDATE live_accounts SET mine_stopped_day = ${Math.floor(now / 86_400_000)}`)
  assert.equal(await no({ stop: 69.6 }, /until 00:00 UTC a stop can move closer, not further away/), 0)
  assert.equal((await moveTo({ stop: 70.2 })).status, 200)
  assert.equal((await moveTo({ target: 72 })).status, 200)
  assert.deepEqual([stops(), takes()], [[70.2], [72]])
})

test('a trade with no stop gets one, and a stop past the entry keeps what it has made', async () => {
  openOrders = []
  const r = await moveTo({ stop: 69 })
  assert.deepEqual([r.status, r.body, stops()], [200, { stop: 69, target: null }, [69]])
  assert.equal(lastMove().was, null)
  // Bought at 66, it can't lose at 67: further away than 69 is fine, and what it gives back counts against the day.
  positions = positions.map(p => ({ ...p, entry_price: '66' }))
  assert.equal((await moveTo({ stop: 67 })).status, 200)
  assert.ok(Math.abs(lastMove().extra - 1.68) < 0.02, String(lastMove().extra))
})

test('the exchange says no: the stop stays, and you hear why', async () => {
  answers = [{ no: 'Invalid stop price.' }]
  assert.equal(await no({ stop: 70 }, /^Your stop didn’t move: Invalid stop price\.$/), 1)
  assert.deepEqual([stops(), lastMove().state], [[69.4], 'failed'])
  assert.equal((await moveTo({ stop: 70 })).status, 200)
})

test('no answer isn’t a no: its own list says whether it moved', async () => {
  answers = ['silent, set']
  const r = await moveTo({ stop: 70 })
  assert.deepEqual([r.status, r.body.stop, stops()], [200, 70, [70]])
  answers = ['silent, not set']
  await no({ stop: 70.3 }, /didn’t answer, so your stop may or may not have moved/)
  assert.deepEqual([stops(), lastMove().state], [[70], 'unknown'])
  assert.equal((await moveTo({ stop: 70.3 })).status, 200)
  assert.deepEqual(stops(), [70.3])
})

test('the side the exchange’s docs name works as well as the one in its example', async () => {
  names = 'own'
  assert.equal((await moveTo({ stop: 70 })).status, 200)
  assert.deepEqual([sent.map(x => x.body.side), stops()], [['ask', 'bid'], [70]])
})

test('a trade that closed meanwhile says so', async () => {
  meanwhile = () => {
    positions = []
    openOrders = []
    account = { ...account, positions_count: 0 }
  }
  await no({ stop: 70 }, /^Your SOL long has closed, so there’s no stop to move\.$/)
  await no({ stop: 70 }, /no open SOL position any more/)
  // Its list leaves one out: nothing is decided on it.
  account = { ...account, positions_count: 1 }
  await no({ stop: 70 }, /positions couldn’t be read in full/)
})

test('a list that comes late: it waits for the new one, and only then cancels the old', async () => {
  way = 'adds'
  const was = [...openOrders]
  meanwhile = () => (late = { list: was, reads: 2 })
  assert.equal((await moveTo({ stop: 70 })).status, 200)
  assert.deepEqual([stops(), takes(), bare], [[70], [73.2], []])
  // The next look can still read the old list: what the exchange showed a moment ago stands.
  late = { list: was, reads: 3 }
  assert.deepEqual([(await view()).stop, (await view()).target], [70, 73.2])
})

test('one line right after the other: a list from before the first move never puts it back', async () => {
  for (const x of ['replaces', 'adds', 'edits'] as const) {
    way = x
    openOrders = [child('SOL', 'ask', 'stop_loss', '69.4'), child('SOL', 'ask', 'take_profit', '73.2')]
    db().exec('DELETE FROM live_moves')
    const was = openOrders.map(o => ({ ...o }))
    assert.equal((await moveTo({ stop: 70 })).status, 200)
    late = { list: was, reads: 1 }
    const r = await moveTo({ target: 74 })
    assert.deepEqual([r.status, r.body.stop, r.body.target, stops(), takes()], [200, 70, 74, [70], [74]], x)
    // The other way round, on a list that has neither.
    late = { list: was, reads: 1 }
    assert.deepEqual([(await moveTo({ stop: 70.2 })).body, stops(), takes()], [{ stop: 70.2, target: 74 }, [70.2], [74]], x)
    // Back where it began, which is where that list still has it: it goes out all the same.
    late = { list: was, reads: 1 }
    const before = sent.length
    assert.deepEqual([(await moveTo({ stop: 69.4 })).body.stop, stops(), takes()], [69.4, [69.4], [74]], x)
    assert.ok(sent.length > before, 'it was sent')
    // And where it already is, though the list says otherwise: nothing to send.
    late = { list: was.map(o => ({ ...o, stop_price: o.order_type.startsWith('stop') ? '68.9' : o.stop_price })), reads: 1 }
    const then = sent.length
    assert.deepEqual([(await moveTo({ stop: 69.4 })).body, sent.length - then], [{ stop: 69.4, target: 74 }, 0], x)
  }
  assert.deepEqual(bare, [])
})

test('a stop that moved while another change looked a second time stays where it went', async () => {
  const was = openOrders.map(o => ({ ...o }))
  // The first list leaves the stop out, so this one looks again a second later. The stop moves in between, and the second list is from before that.
  late = { list: was.filter(o => !o.order_type.startsWith('stop')), reads: 1 }
  const slow = moveTo({ target: 74 })
  while (late.reads > 0) await new Promise(r => setTimeout(r, 5))
  assert.equal((await moveTo({ stop: 70 })).status, 200)
  late = { list: was, reads: 1 }
  assert.deepEqual([(await slow).body, stops(), takes()], [{ stop: 70, target: 74 }, [70], [74]])
})

test('a close goes out in a window that’s nearly spent, and reads nothing dear for it', async () => {
  noteRate(new Headers({ ratelimit: '"credits";r=50;t=50' }), 200)
  reads = []
  const r = await tap({ action: 'close', symbol: 'SOL' })
  assert.deepEqual([r.status, positions.length], [200, 0], JSON.stringify(r.body))
  assert.deepEqual(reads.filter(x => costOf(x) > 1), [])
})

test('one you set on the exchange’s own app after yours here is newer, so it goes along as it stands', async () => {
  assert.equal((await moveTo({ stop: 70 })).status, 200)
  openOrders = [child('SOL', 'ask', 'stop_loss', '69.8', { created_at: Date.now() + 2_500 }), ...openOrders.filter(o => o.order_type.startsWith('take'))]
  const r = await moveTo({ target: 74 })
  assert.deepEqual([r.body, stops(), takes()], [{ stop: 69.8, target: 74 }, [69.8], [74]])
})

test('a close asks for nothing it can do without', async () => {
  reads = []
  assert.equal((await tap({ action: 'close', symbol: 'SOL' })).status, 200)
  assert.deepEqual(reads.filter(x => /settings|history|portfolio|kline/.test(x)), [])
  const row = db().prepare('SELECT leverage FROM live_orders WHERE reduce_only = 1').get() as { leverage: number }
  assert.equal(row.leverage, 3, 'its own order says what it ran at')
})

test('a stop you set on the exchange’s own app a moment later is yours, and stays', async () => {
  way = 'adds'
  const [was] = stops()
  landed = () => openOrders.push(child('SOL', 'ask', 'stop_loss', '69.9', { created_at: Date.now() + 400 }))
  assert.equal((await moveTo({ stop: 70 })).status, 200)
  assert.deepEqual([stops().includes(was), stops().sort(), bare], [false, [69.9, 70], []])
})

test('an old stop that won’t cancel is said out loud, and the nearer one shows', async () => {
  assert.equal((await moveTo({ stop: 69.4, target: 73 })).status, 200)
  way = 'adds'
  keeps = true
  const r = await moveTo({ stop: 69.2 })
  assert.equal(r.status, 400)
  assert.match(r.body.error!, /Your new stop is set, but the old one at \$69\.40? is still there too, and the nearer one fills first/)
  assert.deepEqual([stops().sort(), (await view()).stop], [[69.2, 69.4], 69.4])
  keeps = false
  assert.equal((await moveTo({ stop: 69.2 })).status, 200)
  assert.deepEqual(stops(), [69.2])
})

test('an old stop whose cancel was turned away isn’t taken for gone by a list that comes back empty', async () => {
  assert.equal((await moveTo({ stop: 69.4, target: 73 })).status, 200)
  way = 'adds'
  cancelling = () => (late = { list: [], reads: 1 })
  assert.equal((await moveTo({ stop: 69.2 })).status, 200)
  assert.deepEqual([stops(), takes(), bare], [[69.2], [73], []])
  // Its stop filled as the old one was cancelled: that's what you hear, not that an old stop is still there.
  cancelling = () => {
    positions = openOrders = []
    account = { ...account, positions_count: 0 }
  }
  const r = await moveTo({ stop: 69 })
  assert.equal(r.status, 400)
  assert.match(r.body.error!, /^Your SOL long has closed, so there’s no stop to move\.$/)
})

test('the orders can’t be read while it looks for your new line: it looks again', async () => {
  landed = () => {
    ordersDown = true
    setTimeout(() => (ordersDown = false), 500)
  }
  const r = await moveTo({ stop: 69.9 })
  assert.deepEqual([r.status, r.body.stop, stops()], [200, 69.9, [69.9]], JSON.stringify(r.body))
})

test('a list that leaves the stop out is looked at twice, and one it can’t show yet doesn’t move away unseen', async () => {
  late = { list: openOrders.filter(o => !o.order_type.startsWith('stop')), reads: 1 }
  await no({ stop: 68.5 }, /could lose \$2\.\d\d\. Your limit is \$2\.00/)
  // Moved a moment ago: where it stands is known for some seconds, whatever the list leaves out.
  assert.equal((await moveTo({ stop: 70 })).status, 200)
  late = { list: openOrders.filter(o => !o.order_type.startsWith('stop')), reads: 1 }
  assert.deepEqual([(await moveTo({ stop: 69.2 })).body, stops()], [{ stop: 69.2, target: 73.2 }, [69.2]])
  // Longer ago, and in neither list: closer goes, further waits for it to show.
  assert.equal((await moveTo({ stop: 70 })).status, 200)
  db().exec('UPDATE live_moves SET at = at - 20, done_at = done_at - 20; UPDATE live_orders SET at = at - 20')
  positions = positions.map(p => ({ ...p, created_at: Number(p.created_at) - 20_000 }))
  late = { list: openOrders.filter(o => !o.order_type.startsWith('stop')), reads: 2 }
  assert.equal(await no({ stop: 69.2 }, /doesn’t show the stop you just set yet\. Try again in a moment/), 0)
  late = { list: openOrders.filter(o => !o.order_type.startsWith('stop')), reads: 2 }
  assert.equal((await moveTo({ stop: 70.2 })).status, 200)
  assert.deepEqual([stops(), bare], [[70.2], []])
  // Long gone from its list: you took it away on the exchange's own app, and any stop is better than none.
  openOrders = openOrders.filter(o => !o.order_type.startsWith('stop'))
  hadStop = false
  db().exec('UPDATE live_moves SET at = at - 100, done_at = done_at - 100; UPDATE live_orders SET at = at - 100')
  positions = positions.map(p => ({ ...p, created_at: Number(p.created_at) - 100_000 }))
  assert.equal((await moveTo({ stop: 68 })).status, 200)
})

test('the other line goes out with every move, so where it stands is known for a while too', async () => {
  // Its order was a while ago, and nothing of that is news any more.
  db().exec('UPDATE live_orders SET at = at - 300')
  positions = positions.map(p => ({ ...p, created_at: Number(p.created_at) - 300_000 }))
  const without = (kind: string) => openOrders.filter(o => !o.order_type.startsWith(kind))
  // You move the take profit, which puts the stop there anew. Lists from before that leave the stop out, and moving it
  // further away right after is still held against your limit.
  assert.equal((await moveTo({ target: 73 })).status, 200)
  late = { list: without('stop'), reads: 2 }
  await no({ stop: 68.5 }, /could lose \$2\.\d\d\. Your limit is \$2\.00/)
  assert.deepEqual([stops(), takes()], [[69.4], [73]])
  // The page shows it there as well, though its list hasn't got it.
  late = { list: without('stop'), reads: 9 }
  assert.deepEqual([(await view()).stop, (await view()).target], [69.4, 73])
  late = null
  // The other way round: a stop you move takes the take profit along that no list shows yet.
  assert.equal((await moveTo({ stop: 69.6 })).status, 200)
  db().exec('UPDATE live_moves SET at = at - 20, done_at = done_at - 20')
  late = { list: without('take'), reads: 1 }
  const before = sent.length
  assert.deepEqual((await moveTo({ stop: 69.8 })).body, { stop: 69.8, target: 73 })
  assert.equal(Number((sent[before].body.take_profit as { stop_price: string }).stop_price), 73)
  assert.deepEqual([stops(), takes(), bare], [[69.8], [73], []])
  // A minute on, one no list shows is one you took away.
  openOrders = without('take')
  db().exec('UPDATE live_moves SET at = at - 200, done_at = done_at - 200')
  const later = sent.length
  assert.deepEqual((await moveTo({ stop: 70 })).body, { stop: 70, target: null })
  assert.equal(sent[later].body.take_profit, undefined)
})

test('a stop moving away and an order on another market count each other', async () => {
  // $5 a day, $2.20 down: SOL can still lose $1.24 at its stop, and $1.57 once that has moved to 69.
  account = { ...account, account_equity: '97.8', available_to_spend: '97.8' }
  const btc = () => tap({ action: 'order', market: 'pac-BTC', side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.0175 })
  let order: Awaited<ReturnType<typeof tap>> | null = null
  meanwhile = async () => (order = await btc())
  assert.equal((await moveTo({ stop: 69 })).status, 200)
  assert.match(order!.body.error!, /past your day stop of −\$5\.00/)
  // Back where it was, the same order goes, and now the stop can't move away under it.
  assert.equal((await moveTo({ stop: 69.4 })).status, 200)
  db().exec('UPDATE live_moves SET at = at - 200, done_at = done_at - 200')
  let moved: Awaited<ReturnType<typeof tap>> | null = null
  ordering = async () => (moved = await moveTo({ stop: 69 }))
  const went = await btc()
  assert.equal(went.status, 200, went.body.error)
  assert.match(moved!.body.error!, /the day would be down \$5\.\d\d if every open trade hit its stop/)
  assert.deepEqual(stops(), [69.4])
})

test('one change to a trade at a time, and nothing opens there meanwhile', async () => {
  let second: ReturnType<typeof tap> | null = null
  let order: ReturnType<typeof tap> | null = null
  meanwhile = async () => {
    second = moveTo({ stop: 70.2 })
    order = tap({ action: 'order', market: 'pac-SOL', side: 'long', marginUsd: 20, leverage: 3, stopPrice: 69.4 })
    await Promise.all([second, order])
  }
  assert.equal((await moveTo({ stop: 70 })).status, 200)
  for (const x of [second!, order!]) assert.match((await (x as Promise<{ body: { error?: string } }>)).body.error!, /last change to your SOL trade is still on its way/)
  assert.deepEqual(stops(), [70])
})

test('your agent’s trade keeps its own stop, and a key you took back moves nothing', async () => {
  db().exec("UPDATE live_orders SET who = 'agent'")
  assert.equal(await no({ stop: 70 }, /That’s your agent’s trade/), 0)
  // An order of its that nobody confirmed may be what opened it.
  const { order_id } = db().prepare('SELECT order_id FROM live_orders').get() as { order_id: number }
  db().exec("UPDATE live_orders SET state = 'unknown', order_id = NULL")
  assert.equal(await no({ stop: 70 }, /isn’t confirmed yet, so this trade may be its own/), 0)
  // However long the history takes to show it.
  db().exec('UPDATE live_orders SET at = at - 800')
  positions = positions.map(p => ({ ...p, created_at: Number(p.created_at) - 800_000 }))
  assert.equal(await no({ stop: 70 }, /isn’t confirmed yet, so this trade may be its own/), 0)
  // Put down as never gone through, and found after all in the second in which the trade's stop is looked for again.
  db().exec("UPDATE live_orders SET state = 'failed'")
  late = { list: [], reads: 1 }
  const found = setTimeout(() => db().prepare("UPDATE live_orders SET state = 'sent', order_id = ?").run(order_id), 400)
  assert.equal(await no({ stop: 70 }, /That’s your agent’s trade/), 0)
  clearTimeout(found)
  late = null
  db().prepare("UPDATE live_orders SET who = 'you', state = 'sent', order_id = ?").run(order_id)
  const held = db().prepare('SELECT bound_at, agent_wallet FROM live_accounts WHERE wallet = ?').get(wallet) as { bound_at: number; agent_wallet: string }
  db().prepare('UPDATE live_accounts SET bound_at = NULL WHERE wallet = ?').run(wallet)
  assert.equal(await no({ stop: 70 }, /Approve trading again to move your stop here/), 0)
  const back = () => db().prepare('UPDATE live_accounts SET bound_at = ? WHERE wallet = ?').run(held.bound_at, wallet)
  back()
  // Taken back while the stop is on its way.
  reading = () => db().prepare('UPDATE live_accounts SET bound_at = NULL WHERE wallet = ?').run(wallet)
  assert.equal(await no({ stop: 70 }, /^Your trading key was taken back, so nothing was sent\.$/), 0)
  back()
})

test('you added to your agent’s trade and its own part has closed: what’s left is yours, on screen and to move', async () => {
  db().exec("UPDATE live_orders SET who = 'agent'")
  // Some seconds on: a line moved in a test before this one isn't new any more.
  const clock = Date.now
  Date.now = () => clock() + 10_000
  positions = [{ ...positions[0], amount: '1.34' }]
  real.forgetReads(wallet)
  assert.deepEqual([(await view()).who, await no({ stop: 70 }, /That’s your agent’s trade/)], ['agent', 0])
  // Its close is for the 0.84 that was its own. A list from just before it still shows all of it, and that's its trade closing.
  db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, reduce_only, state, order_id, held, close_reason, at) VALUES (?, 'agent', 'SOL', 'long', '0.84', 59.5, 3, 1, 'sent', 9100, '1.34', 'rule', ?)").run(wallet, Math.floor(Date.now() / 1000) - 8)
  real.forgetReads(wallet)
  assert.deepEqual([(await view()).who, await no({ stop: 70 }, /That’s your agent’s trade/)], ['agent', 0])
  // Half a minute on, no list is from before it: you've bought as much again, and all of it is yours.
  db().exec('UPDATE live_orders SET at = at - 25')
  positions = positions.map(p => ({ ...p, created_at: Number(p.created_at) - 25_000 }))
  real.forgetReads(wallet)
  assert.equal((await view()).who, null)
  // Half a SOL is left, with the stop that stood on it.
  positions = [{ ...positions[0], amount: '0.50' }]
  real.forgetReads(wallet)
  const left = await view()
  assert.deepEqual([left.who, left.stop, left.amount], [null, 69.4, 0.5])
  assert.equal((await moveTo({ stop: 70 })).status, 200)
  assert.deepEqual([stops(), (await view()).stop], [[70], 70])
  // The same once how it ended is on record, whatever closed it: your own sale of its part, or its stop.
  db().exec("DELETE FROM live_orders WHERE reduce_only = 1; UPDATE live_orders SET closed_at = at + 1, close_reason = 'closed'")
  real.forgetReads(wallet)
  assert.equal((await view()).who, null)
  assert.equal((await moveTo({ stop: 70.2 })).status, 200)
  // Closed only seconds ago, a list on a screen may still be from before: it's its trade until one is newer.
  db().prepare('UPDATE live_orders SET closed_at = ?').run(Math.floor(Date.now() / 1000) - 2)
  real.forgetReads(wallet)
  assert.equal((await view()).who, 'agent')
  assert.deepEqual(bare, [])
  Date.now = clock
})

test('your order never lands on your agent’s trade, however slow the exchange is', async () => {
  await tap({ action: 'close', symbol: 'SOL' })
  db().exec('DELETE FROM live_orders')
  hadStop = false
  const long = () => tap({ action: 'order', market: 'pac-SOL', side: 'long', marginUsd: 20, leverage: 3, stopPrice: 69.4 })
  const its = (sec: number, state = 'sent') =>
    db().prepare("INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, order_id, state, at) VALUES (?, 'agent', 'SOL', 'long', '0.35', 25, 3, '69.4', 7, ?, ?)").run(wallet, state, Math.floor(Date.now() / 1000) - sec)
  const held = () => (positions = [{ symbol: 'SOL', side: 'bid', amount: '0.35', entry_price: '70.84', margin: '0', funding: '0', isolated: false, liquidation_price: '48', created_at: Date.now() - 9_000 }])
  // Its order went out before the positions were read, and they were still from before it.
  its(10)
  reading = () => queueMicrotask(held)
  sent = []
  let r = await long()
  assert.deepEqual([r.status, r.body.error], [400, 'A SOL position opened just before your order went, so nothing was sent.'])
  assert.ok(!sent.some(x => x.url === '/orders/create_market'))
  // One that took so long that another has gone out after it gives way.
  positions = []
  db().exec('DELETE FROM live_orders')
  ordering = () => its(0)
  r = await long()
  assert.deepEqual([r.status, r.body.error], [400, 'Another SOL order went out while this one was on its way, so nothing was sent.'])
  assert.ok(!sent.some(x => x.url === '/orders/create_market'))
  // Nothing else there: nothing is read twice.
  db().exec('DELETE FROM live_orders')
  reads = []
  assert.equal((await long()).status, 200)
  const at = reads.indexOf('/positions')
  assert.ok(at >= 0 && !reads.slice(at + 1, reads.indexOf('/simple/price')).includes('/positions'))
  // One you opened on the exchange's own app meanwhile, which nothing here knows of: an order that took a while looks again.
  await tap({ action: 'close', symbol: 'SOL' })
  db().exec('DELETE FROM live_orders')
  const clock = Date.now
  ordering = () => {
    Date.now = () => clock() + 7_000
    held()
  }
  sent = []
  r = await long().finally(() => (Date.now = clock))
  assert.deepEqual([r.status, r.body.error], [400, 'A SOL position opened just before your order went, so nothing was sent.'])
  assert.ok(!sent.some(x => x.url === '/orders/create_market'))
})

test('limits you lower while a stop moves away stop it', async () => {
  reading = () => real.setMyLimits(wallet, { riskPct: 0.01 })
  assert.equal(await no({ stop: 69.2 }, /^Your limits changed on the way, so your stop stayed where it was\.$/), 0)
  // Closer needs no limit, so a change to one is no reason to stop it.
  reading = () => real.setMyLimits(wallet, { riskPct: 0.02 })
  assert.equal((await moveTo({ stop: 70 })).status, 200)
})

test('a line from the exchange’s own app, for part of the trade or with a limit, is left to that app', async () => {
  const mine = openOrders
  openOrders = [...mine, child('SOL', 'ask', 'stop_loss', '69.9', { initial_amount: '0.3' })]
  assert.equal(await no({ stop: 70 }, /covers only part of it, or is a limit order\. Change it there\./), 0)
  openOrders = [mine[0], { ...mine[1], order_type: 'take_profit_limit', price: '73.1' }]
  assert.equal(await no({ stop: 70 }, /limit order\. Change it there/), 0)
  // Its own amount, but all of it: that's the whole trade.
  openOrders = [{ ...mine[0], initial_amount: String(positions[0].amount) }, mine[1]]
  assert.equal((await moveTo({ stop: 70 })).status, 200)
})

test('when open orders can’t be read, the line you moved shows, not the one it opened with', async () => {
  assert.equal((await moveTo({ stop: 70 })).status, 200)
  ordersDown = true
  // Later than it remembers the move for: only its own record is left.
  const clock = Date.now
  Date.now = () => clock() + 9_000
  const p = await view().finally(() => (Date.now = clock))
  assert.deepEqual([p.stop, p.target], [70, 73.2])
})

test('a short is the same, turned over', async () => {
  await tap({ action: 'close', symbol: 'SOL' })
  db().exec('DELETE FROM live_orders')
  hadStop = false
  const r = await tap({ action: 'order', market: 'pac-SOL', side: 'short', marginUsd: 20, leverage: 3, stopPrice: 72.1, targetPrice: 68 })
  assert.equal(r.status, 200, r.body.error)
  db().exec('UPDATE live_orders SET at = at - 60')
  await no({ stop: 70 }, /A short’s stop goes above the price\./)
  const m = await moveTo({ stop: 71.501, target: 67.996 })
  assert.deepEqual([m.status, m.body], [200, { stop: 71.51, target: 68 }])
  assert.equal(sent.at(-1)!.body.side, 'bid')
  await no({ stop: 73.4 }, /could lose \$2\.\d\d\. Your limit is \$2\.00/)
})

// ---- the arithmetic on its own ----

test('where a line may stand, and what the trade loses there', () => {
  const long = { side: 'long' as const, entry: 100, amount: 2, price: 104, liquidation: 70 }
  assert.equal(move.lineProblem(long, 'stop', 101), null)
  assert.equal(move.lineProblem(long, 'target', 110), null)
  assert.match(move.lineProblem(long, 'stop', 103.9)!, /at once/)
  assert.match(move.lineProblem(long, 'stop', 71)!, /liquidated/)
  assert.match(move.lineProblem(long, 'stop', 0)!, /Pick a price/)
  assert.equal(move.lineProblem({ ...long, liquidation: null }, 'stop', 71), null)
  // The same number the ticket had for the same stop, and nothing to lose once it's far enough past the entry.
  assert.equal(move.losesAt(long, 98), limits.lossAtStop(200, 0.02))
  assert.equal(move.losesAt(long, 103), 0)
  assert.ok(move.losesAt(long, 100) > 0, 'at the entry it still costs the fees and what it slips')
  assert.deepEqual([move.isCloser('long', 98, 99), move.isCloser('long', 98, 97), move.isCloser('short', 98, 97), move.isCloser('short', null, 120)], [true, false, true, true])
  // A stop is never tighter than you asked, a take profit never further.
  assert.deepEqual([move.lineOnTick('long', 'stop', 98.777, 0.05), move.lineOnTick('long', 'target', 110.777, 0.05), move.lineOnTick('short', 'stop', 98.777, 0.05), move.lineOnTick('short', 'target', 90.777, 0.05)], ['98.75', '110.75', '98.80', '90.80'])
})

test('which of the account’s orders are a trade’s lines', () => {
  const o = (more: Record<string, unknown>) => ({ order_id: 1, symbol: 'SOL', side: 'ask', price: '0', initial_amount: '0', stop_price: '69', order_type: 'stop_loss_market', reduce_only: true, created_at: 0, ...more }) as never
  const p = { symbol: 'SOL', side: 'bid' as const }
  const list = [o({ order_id: 1 }), o({ order_id: 2, order_type: 'take_profit_limit' }), o({ order_id: 3, symbol: 'BTC' }), o({ order_id: 4, side: 'bid' }), o({ order_id: 5, stop_price: null, order_type: 'limit' }), o({ order_id: 6, order_type: 'stop_market', stop_price: '68' }), o({ order_id: 7, reduce_only: false })]
  assert.deepEqual(move.linesOf(list, p, 'stop').map(x => x.order_id), [1, 6])
  assert.deepEqual(move.linesOf(list, p, 'target').map(x => x.order_id), [2])
  assert.equal(move.firstToFill('long', 'stop', move.linesOf(list, p, 'stop')), 69)
  assert.equal(move.firstToFill('short', 'stop', move.linesOf(list, p, 'stop')), 68)
  assert.equal(move.firstToFill('long', 'stop', []), null)
  assert.deepEqual([move.isWhole({ initial_amount: '0' }, { amount: '2' }), move.isWhole({ initial_amount: '2' }, { amount: '2' }), move.isWhole({ initial_amount: '1' }, { amount: '2' })], [true, true, false])
})

// ---- a copy of the app to look around in (lib/open.ts) ----

test('what a page of another wallet sends does nothing here', async () => {
  const before = sent.length
  // Signed in with this one in another tab, while a page still shows the last one's account.
  const other = bs58.encode(nacl.sign.keyPair().publicKey)
  for (const body of [
    { action: 'order', market: 'pac-SOL', side: 'long', marginUsd: 20, leverage: 3, stopPrice: 69.4 },
    { action: 'close', symbol: 'SOL' },
    { action: 'move', symbol: 'SOL', stop: 69.6 },
    { action: 'agent-mode', mode: 'auto' },
    { action: 'prepare-withdraw', amount: 10 },
  ]) {
    const r = await tap({ ...body, wallet: other })
    assert.equal(r.status, 409, body.action)
    assert.match(r.body.error!, /^You’re signed in with another wallet now, so nothing was sent\./)
  }
  assert.equal(sent.length, before, 'nothing left this process')
  assert.equal((await tap({ action: 'move', symbol: 'SOL', stop: 69.6, wallet })).status, 200, 'its own page’s go as ever')
})

test('a copy to look around in reads your account, and sends the exchange nothing else', async () => {
  const { LOOKING } = await import('../lib/open')
  const pac = await import('../lib/live/pacifica')
  const solana = await import('../app/api/solana/route')
  process.env.NACVIK_COPY = '1'
  try {
    const got = await (await route.GET(new NextRequest('http://localhost/api/real', { headers: { cookie } }))).json()
    assert.equal(got.copy, LOOKING)
    assert.equal(got.positions.length, 1, 'your account is there as always')
    for (const body of [
      { action: 'order', market: 'pac-SOL', side: 'long', marginUsd: 20, leverage: 3, stopPrice: 69.4 },
      { action: 'close', symbol: 'SOL' },
      { action: 'move', symbol: 'SOL', stop: 69.6 },
      { action: 'agent-mode', mode: 'auto' },
      { action: 'live-test', go: 'start' },
      { action: 'prepare-bind', declared: true },
      { action: 'prepare-withdraw', amount: 10 },
      { action: 'deposit', tx: 'x', amount: 10 },
    ])
      assert.deepEqual(await tap(body), { status: 403, body: { error: LOOKING } }, body.action)
    // Whatever asks for it: the door to the exchange itself only lets reads through.
    const s = { account: wallet, agentWallet: wallet, secretKey: owner.secretKey }
    const signed = { account: wallet, signature: 'x', timestamp: now, expiryWindow: 5_000 }
    for (const send of [
      () => pac.updateLeverage(s, 'SOL', 3),
      () => pac.marketOrder(s, { symbol: 'SOL', side: 'bid', amount: '0.1', slippagePct: '0.5' }),
      () => pac.cancelStopOrder(s, 'SOL', 9),
      () => pac.setPositionLines(s, { symbol: 'SOL', side: 'ask', stopLoss: '69.6' }),
      () => pac.requestWithdrawal({ ...signed, amount: '10' }),
      () => pac.bindAgent({ ...signed, agentWallet: wallet }),
    ])
      await assert.rejects(send, /copy to look around in/)
    const rpc = await solana.POST(new NextRequest('http://localhost/api/solana', { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'sendTransaction', params: ['x'] }) }))
    assert.equal(rpc.status, 403)
    assert.deepEqual(sent, [], 'nothing left this process')
  } finally {
    delete process.env.NACVIK_COPY
  }
  assert.equal((await tap({ action: 'move', symbol: 'SOL', stop: 69.6 })).status, 200, 'anywhere else it works as ever')
})

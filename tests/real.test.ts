import { test } from 'node:test'
import assert from 'node:assert/strict'
import bs58 from 'bs58'
import nacl from 'tweetnacl'
import { agentSize, agentSizeWhy, beyondMargin, buildOrder, dayMoney, dayStops, endAtStop, FLOW_SKEW_MS, flowsAfter, leastMargin, lossAtStop, marginForRisk, type MarketSpec, MAX_NOTIONAL_USD, modeOf, OPEN_SLIP, openRisk, pastDayStop, pnlToday, REAL_LIMITS, stoppedToday, tickPct, toStep, toStepUp } from '../lib/live/limits'
import { marketOrderData, withdrawBody } from '../lib/live/pacifica'
import { messageFor, signedRequest } from '../lib/live/sign'

// Pacifica's real market specs (GET /info, 3 Dec 2026). Keys below are throwaway, made in the test; nothing is sent.
const SOL: MarketSpec = { symbol: 'SOL', maxLeverage: 20, minOrder: 10, tick: 0.01, lot: 0.01 }
const BTC: MarketSpec = { symbol: 'BTC', maxLeverage: 50, minOrder: 10, tick: 1, lot: 0.00001 }
const MARK = 70.84

test('one set of limits: $25 a trade, 3×, a stop on every order, −$10 a day; at most $75 a trade', () => {
  assert.deepEqual(REAL_LIMITS, { perTradeUsd: 25, maxLeverage: 3, stopRequired: true, dailyLossUsd: 10 })
  assert.equal(MAX_NOTIONAL_USD, 75)
  assert.equal(stoppedToday(-9.99), false)
  assert.equal(stoppedToday(-10), true)
})

test('the old agent statuses map to the three modes: the old ones are off, since trading on its own is earned', () => {
  assert.equal(modeOf('on'), 'off')
  assert.equal(modeOf('auto'), 'auto')
  assert.equal(modeOf('ask'), 'ask')
  assert.equal(modeOf('paused'), 'off')
  assert.equal(modeOf('off'), 'off')
  assert.equal(modeOf(undefined), 'off')
})

test('rounding to the lot and the tick never goes past what was asked', () => {
  assert.equal(toStep(60 / MARK, 0.01), '0.84')
  assert.equal(toStep(0.3, 0.1), '0.3')
  assert.equal(toStep(68.1, 0.01), '68.10')
  assert.equal(toStep(1234.5678, 1), '1234')
  assert.equal(toStep(0.000123456, 0.000001), '0.000123')
  assert.equal(toStep(25 / 60_000, 0.00001), '0.00041')
  assert.equal(toStepUp(72.9652, 0.01), '72.97')
  assert.equal(toStepUp(68.1, 0.01), '68.10')
})

test('$20 at 3× with a 2% stop on SOL: up to $1.54 at the stop, with the fill’s slippage and the fee both ways', () => {
  const o = buildOrder(SOL, MARK, { side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02, targetPct: 0.04 })
  assert.equal(o.amount, '0.84')
  assert.equal(o.pacSide, 'bid')
  assert.equal(o.stop, '69.42')
  assert.equal(o.target, '73.67')
  assert.ok(Math.abs(o.notional - 59.5056) < 1e-9)
  // 0.84 SOL from $70.84 to $69.42 (2.0%), from a fill up to 0.5% off the price, and 0.04% each way: $1.54.
  assert.equal(o.worstUsd, 1.54)
  assert.ok(o.notional <= MAX_NOTIONAL_USD)
})

test('a short rounds its stop up and its take profit toward the price', () => {
  const o = buildOrder(SOL, MARK, { side: 'short', marginUsd: 10, leverage: 2, stopPct: 0.03, targetPct: 0.05 })
  assert.equal(o.pacSide, 'ask')
  assert.equal(o.amount, '0.28')
  assert.equal(o.stop, '72.97')
  assert.equal(o.target, '67.30')
})

test('the agent’s proposal prices go through unchanged', () => {
  const o = buildOrder(SOL, MARK, { side: 'long', marginUsd: 8, leverage: 3, stopPrice: 69.42, targetPrice: 73.67 })
  assert.equal(o.stop, '69.42')
  assert.equal(o.target, '73.67')
})

test('every limit says no in a sentence', () => {
  const no = (o: Parameters<typeof buildOrder>[2], re: RegExp, m: MarketSpec = SOL, mark = MARK) => assert.throws(() => buildOrder(m, mark, o), re)
  no({ side: 'long', marginUsd: 25.01, leverage: 3, stopPct: 0.02 }, /up to \$25 each/)
  no({ side: 'long', marginUsd: 20, leverage: 4, stopPct: 0.02 }, /up to 3×/)
  no({ side: 'long', marginUsd: 20, leverage: 2.5, stopPct: 0.02 }, /whole leverage/)
  no({ side: 'long', marginUsd: 20, leverage: 0, stopPct: 0.02 }, /whole leverage/)
  no({ side: 'long', marginUsd: 20, leverage: 3 }, /needs a stop loss/)
  no({ side: 'long', marginUsd: 20, leverage: 3, stopPct: null }, /needs a stop loss/)
  no({ side: 'long', marginUsd: 20, leverage: 3, stopPrice: 71 }, /stop loss goes below/)
  no({ side: 'short', marginUsd: 20, leverage: 3, stopPrice: 70 }, /stop loss goes above/)
  no({ side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.31 }, /liquidat/)
  no({ side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.295 }, /liquidat/)
  no({ side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.001 }, /at least 0.2%/)
  no({ side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02, targetPrice: 70 }, /take profit goes above/)
  no({ side: 'long', marginUsd: 3, leverage: 3, stopPct: 0.02 }, /smallest SOL order is \$10\. \$3 at 3× comes to \$8\.50/)
  // $3.34 at 3× is $10.02, but SOL's lot is 0.01: 0.14 SOL is $9.92.
  no({ side: 'long', marginUsd: 3.34, leverage: 3, stopPct: 0.02 }, /comes to \$9\.92/)
  no({ side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }, /goes up to 2×\./, { ...SOL, symbol: 'XYZ', maxLeverage: 2 })
  no({ side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02 }, /No live price/, SOL, 0)
  no({ side: 'up' as never, marginUsd: 20, leverage: 3, stopPct: 0.02 }, /long or short/)
  no({ side: 'long', marginUsd: Number.NaN, leverage: 3, stopPct: 0.02 }, /Pick an amount/)
})

test('the agent’s size: its share of the account, raised to Pacifica’s minimum after the lot, capped at $25 and 3×', () => {
  const small = agentSize({ equity: 25, available: 25, marginPct: 0.1, leverage: 5, market: SOL, mark: MARK })
  assert.deepEqual(small, { marginUsd: 3.55, leverage: 3 })
  // And that size really clears $10 once rounded to the lot.
  assert.ok(buildOrder(SOL, MARK, { side: 'long', marginUsd: small!.marginUsd, leverage: small!.leverage, stopPct: 0.02 }).notional >= 10)
  assert.deepEqual(agentSize({ equity: 1000, available: 1000, marginPct: 0.2, leverage: 2, market: SOL, mark: MARK }), { marginUsd: 25, leverage: 2 })
  assert.equal(agentSize({ equity: 3, available: 3, marginPct: 0.1, leverage: 3, market: SOL, mark: MARK }), null)
  assert.equal(agentSize({ equity: 100, available: 100, marginPct: 0.1, leverage: 3, market: { ...SOL, lot: 100 }, mark: 1 }), null)
  const btc = agentSize({ equity: 40, available: 40, marginPct: 0.05, leverage: 3, market: BTC, mark: 60_000 })
  assert.ok(btc && btc.marginUsd <= 25 && buildOrder(BTC, 60_000, { side: 'short', ...btc, stopPct: 0.02 }).notional >= 10)
})

test('a setup the agent can’t size says why: your risk limit on a small account, its $25, or too little free USDC', () => {
  const mine = { riskPct: 0.02, maxLeverage: 5, dailyPct: 0.05 }
  // $10 at 2% may lose $0.20 a trade; Pacifica's smallest SOL order loses more than that at a 2% stop.
  const tiny = { equity: 10, available: 10, marginPct: 0.1, leverage: 3, market: SOL, mark: MARK, mine, stopPct: 0.02 }
  assert.equal(agentSize(tiny), null)
  assert.match(agentSizeWhy(tiny)!, /^The smallest SOL order could lose \$0\.2\d at my 2% stop, more than your \$0\.20 a trade\. With more USDC, or a higher limit/)
  // A closer stop fits the same account, so there is nothing to explain.
  const closer = { ...tiny, stopPct: 0.01 }
  assert.ok(agentSize(closer))
  assert.equal(agentSizeWhy(closer), null)
  // A market whose smallest order needs more than $25 of margin at 3×.
  assert.match(agentSizeWhy({ equity: 1000, available: 1000, marginPct: 0.1, leverage: 3, market: { ...SOL, lot: 100 }, mark: 1 })!, /needs \$33\.40 at 3×, more than my \$25 a trade/)
  // Room in the limits, but not in the account.
  assert.match(agentSizeWhy({ equity: 1000, available: 2, marginPct: 0.01, leverage: 3, market: SOL, mark: MARK })!, /enough free USDC in your account for this one: \$2 free/)
})

test('today’s PnL leaves deposits and withdrawals out', () => {
  const day = Date.UTC(2026, 11, 3)
  const points = [
    { at: day - 900_000, equity: 30, pnl: 0 },
    { at: day, equity: 30, pnl: 0 },
    { at: day + 900_000, equity: 27, pnl: -3 },
  ]
  assert.equal(pnlToday({ equityNow: 25, points, flows: [], dayStartMs: day }), -5)
  assert.equal(pnlToday({ equityNow: 75, points, flows: [{ amount: 50, at: day + 1_000_000 }], dayStartMs: day }), -5)
  assert.equal(pnlToday({ equityNow: 15, points, flows: [{ amount: -10, at: day + 1_000_000 }], dayStartMs: day }), -5)
  // A deposit already inside the latest point isn't counted twice.
  assert.equal(pnlToday({ equityNow: 25, points, flows: [{ amount: 20, at: day - 3_600_000 }], dayStartMs: day }), -5)
  // Yesterday's losses aren't today's.
  assert.equal(pnlToday({ equityNow: 18, points: [{ at: day, equity: 20, pnl: -10 }, { at: day + 900_000, equity: 19, pnl: -11 }], flows: [], dayStartMs: day }), -2)
  assert.equal(pnlToday({ equityNow: 25, points: [], flows: [], dayStartMs: day }), null)
})

test('a loss made just before midnight is last night’s, also while the exchange’s point at midnight isn’t there yet', () => {
  const day = Date.UTC(2026, 11, 3)
  const evening = { at: day - 900_000, equity: 100, pnl: 0 }
  const first = { equity: 94, ms: day + 30_000 }
  // Down $6 at ten to twelve. Half a minute into the new day the last point is still the one before that.
  assert.equal(pnlToday({ equityNow: 94, points: [evening], flows: [], dayStartMs: day }), -6)
  assert.equal(pnlToday({ equityNow: 94, points: [evening], flows: [], dayStartMs: day, first }), 0)
  assert.equal(pnlToday({ equityNow: 111, points: [evening], flows: [{ amount: 20, at: day + 120_000 }], dayStartMs: day, first }), -3)
  // The point at midnight is the one to go by as soon as it's there; without it, whichever is nearer to midnight.
  assert.equal(pnlToday({ equityNow: 92, points: [evening, { at: day, equity: 95, pnl: -5 }], flows: [], dayStartMs: day, first }), -3)
  assert.equal(pnlToday({ equityNow: 92, points: [evening], flows: [], dayStartMs: day, first: { equity: 94, ms: day + 9 * 3_600_000 } }), -8)
  // An account opened today: its first reading, not a later point that already counts a loss.
  assert.equal(pnlToday({ equityNow: 45, points: [{ at: day + 10 * 3_600_000 + 900_000, equity: 47, pnl: -3 }], flows: [], dayStartMs: day, first: { equity: 50, ms: day + 10 * 3_600_000 } }), -5)
})

test('a real market order carries its stop loss and take profit, signed by the trading key for your account', () => {
  const o = buildOrder(SOL, MARK, { side: 'long', marginUsd: 20, leverage: 3, stopPct: 0.02, targetPct: 0.04 })
  let n = 0
  const data = marketOrderData({ symbol: o.symbol, side: o.pacSide, amount: o.amount, slippagePct: '0.5', stopLoss: o.stop, takeProfit: o.target }, () => `id-${++n}`)
  assert.equal(
    messageFor('create_market_order', data, 1748970123456, 5000),
    '{"data":{"amount":"0.84","client_order_id":"id-1","reduce_only":false,"side":"bid","slippage_percent":"0.5","stop_loss":{"client_order_id":"id-2","stop_price":"69.42","trigger_price_type":"mark_price"},"symbol":"SOL","take_profit":{"client_order_id":"id-3","stop_price":"73.67","trigger_price_type":"mark_price"}},"expiry_window":5000,"timestamp":1748970123456,"type":"create_market_order"}',
  )
  const owner = nacl.sign.keyPair()
  const agent = nacl.sign.keyPair()
  const body = signedRequest({ type: 'create_market_order', data, account: bs58.encode(owner.publicKey), agentWallet: bs58.encode(agent.publicKey), secretKey: agent.secretKey, timestamp: 1748970123456 })
  assert.equal(body.account, bs58.encode(owner.publicKey))
  assert.equal(body.agent_wallet, bs58.encode(agent.publicKey))
  assert.deepEqual(body.stop_loss, { stop_price: '69.42', client_order_id: 'id-2', trigger_price_type: 'mark_price' })
  assert.ok(nacl.sign.detached.verify(new TextEncoder().encode(messageFor('create_market_order', data, 1748970123456, 5000)), bs58.decode(String(body.signature)), agent.publicKey))
})

test('a close is a reduce-only market order for the whole position, with nothing attached', () => {
  const data = marketOrderData({ symbol: 'SOL', side: 'ask', amount: '0.84', slippagePct: '1', reduceOnly: true }, () => 'x')
  assert.deepEqual(data, { symbol: 'SOL', amount: '0.84', side: 'ask', slippage_percent: '1', reduce_only: true, client_order_id: 'x' })
})

test('a withdrawal is signed by your own wallet and has no destination: it goes to your own wallet', () => {
  const owner = nacl.sign.keyPair()
  const account = bs58.encode(owner.publicKey)
  const message = messageFor('withdraw', { amount: '12.00' }, 1748970123456, 30_000)
  assert.equal(message, '{"data":{"amount":"12.00"},"expiry_window":30000,"timestamp":1748970123456,"type":"withdraw"}')
  const signature = bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), owner.secretKey))
  const body = withdrawBody({ account, amount: '12.00', signature, timestamp: 1748970123456, expiryWindow: 30_000 })
  assert.deepEqual(Object.keys(body).sort(), ['account', 'agent_wallet', 'amount', 'expiry_window', 'signature', 'timestamp'])
  assert.equal(body.agent_wallet, null)
  assert.ok(nacl.sign.detached.verify(new TextEncoder().encode(message), bs58.decode(body.signature), owner.publicKey))
})

test('approving the trading key: the exact text the wallet signs', () => {
  assert.equal(messageFor('bind_agent_wallet', { agent_wallet: 'AGENT' }, 1748970123456, 30_000), '{"data":{"agent_wallet":"AGENT"},"expiry_window":30000,"timestamp":1748970123456,"type":"bind_agent_wallet"}')
})

test('the day stop: a share of what the day has to trade; under a cent it is no stop rather than one already crossed', () => {
  const mine = { riskPct: 0.02, maxLeverage: 5, dailyPct: 0.05 }
  assert.deepEqual(dayStops(20, mine), { you: 1, agent: 1 })
  assert.deepEqual(dayStops(400, mine), { you: 20, agent: 10 })
  // Dust after taking everything out: 5% of $0.15 rounds to $0.00.
  assert.deepEqual(dayStops(0.15, mine), { you: null, agent: 10 })
  assert.deepEqual(dayStops(0, mine), { you: null, agent: 10 })
  assert.deepEqual(dayStops(null, mine), { you: null, agent: 10 })
})

test('what came in or went out after the day’s first reading; too close to tell counts the way that can’t stop trading', () => {
  const start = { equity: 40, ms: 1_000_000 }
  const at = (s: number) => start.ms + s * 1000
  // Clearly after: both count.
  assert.equal(flowsAfter(start, [{ amount: 25, at: at(600) }, { amount: -12, at: at(900) }]), 13)
  // Clearly before: inside the first reading already.
  assert.equal(flowsAfter(start, [{ amount: 25, at: at(-600) }, { amount: -12, at: at(-900) }]), 0)
  // Within the skew: a deposit is taken as already in the reading (never a false loss), a withdrawal as after it.
  assert.equal(FLOW_SKEW_MS, 30_000)
  assert.equal(flowsAfter(start, [{ amount: 20, at: at(10) }]), 0)
  assert.equal(flowsAfter(start, [{ amount: -20, at: at(-10) }]), -20)
  // Nonsense is ignored.
  assert.equal(flowsAfter(start, [{ amount: Number.NaN, at: at(600) }]), 0)
})

test('the balance says which side of the day’s first reading money moved on, whatever its time says', () => {
  const at = (s: number) => 1_000_000 + s * 1000
  const read = (equity: number) => ({ equity, ms: 1_000_000 })
  // $60 of $100 taken out ten seconds before the reading, and the reading has it: it isn't taken off again.
  const out = [{ amount: -60, balance: 40, at: at(-10) }]
  assert.equal(flowsAfter(read(40), out), 0)
  assert.equal(flowsAfter(read(100), out), -60, 'or it hadn’t left yet')
  // $80 arrives fifteen seconds after a reading of $20: money that came in, never a profit.
  const into = [{ amount: 80, balance: 100, at: at(15) }]
  assert.equal(flowsAfter(read(20), into), 80)
  assert.equal(flowsAfter(read(100), into), 0)
  // Two on either side of it: the reading had the first one only.
  assert.equal(flowsAfter(read(25), [{ amount: 5, balance: 25, at: at(-3) }, { amount: 30, balance: 55, at: at(4) }]), 30)
  // An open trade moves the account's worth away from its balance: when that hides the answer, no false loss.
  assert.equal(flowsAfter(read(97), [{ amount: -5, balance: 95, at: at(8) }]), -5)
  assert.equal(flowsAfter(read(97), [{ amount: 5, balance: 100, at: at(8) }]), 0)

  // The day's money, which its stop is a share of. More taken out than it started with leaves what's there now.
  assert.equal(dayMoney(read(40), out, 38), 40)
  assert.equal(dayMoney(read(20), into, 97), 100)
  assert.equal(dayMoney(read(100), [{ amount: -120, balance: 30, at: at(3_600) }], 30), 30)
  assert.deepEqual(dayStops(dayMoney(read(100), [{ amount: -120, balance: 30, at: at(3_600) }], 30), { riskPct: 0.02, maxLeverage: 5, dailyPct: 0.05 }), { you: 1.5, agent: 1.5 })
})

test('money that moves at about the moment of an equity point is counted once', () => {
  const day = Date.UTC(2026, 11, 3)
  const midnight = { at: day, equity: 30, pnl: 0 }
  const noon = day + 12 * 3_600_000
  // $50 lands a second after the point's own time, and the point already has it.
  const has = [midnight, { at: noon - 900_000, equity: 29, pnl: -1 }, { at: noon, equity: 79, pnl: -1 }]
  assert.equal(pnlToday({ equityNow: 78.5, points: has, flows: [{ amount: 50, at: noon + 1_000 }], dayStartMs: day }), -1.5)
  // $50 lands a second before it, and the point doesn't have it yet.
  const hasnt = [midnight, { at: noon - 900_000, equity: 29, pnl: -1 }, { at: noon, equity: 29, pnl: -1 }]
  assert.equal(pnlToday({ equityNow: 78.5, points: hasnt, flows: [{ amount: 50, at: noon - 1_000 }], dayStartMs: day }), -1.5)
  // A quarter of an hour on, the next point is clear of it.
  assert.equal(pnlToday({ equityNow: 78.5, points: [...hasnt, { at: noon + 900_000, equity: 79, pnl: -1 }], flows: [{ amount: 50, at: noon - 1_000 }], dayStartMs: day }), -1.5)
})

test('the smallest order still meets the minimum if the price dips on its way', () => {
  // ETH where 68 lots come to $10.0001: a dip of a hundredth of a percent would have it refused.
  const ETH: MarketSpec = { symbol: 'ETH', maxLeverage: 50, minOrder: 10, tick: 0.1, lot: 0.0001 }
  const PUMP: MarketSpec = { symbol: 'PUMP', maxLeverage: 10, minOrder: 10, tick: 0.000001, lot: 1 }
  const cases: [MarketSpec, number][] = [[ETH, 1470.6], [ETH, 1466.6], [PUMP, 0.00254], [SOL, MARK], [BTC, 45_127.9]]
  for (const [m, mark] of cases)
    for (const leverage of [1, 2, 3]) {
      const o = buildOrder(m, mark, { side: 'long', marginUsd: leastMargin(m, mark, leverage), leverage, stopPct: 0.015 })
      const dipped = Number(o.amount) * mark * 0.9975
      assert.ok(dipped >= 10, `${m.symbol} at ${mark}, ${leverage}×: $${dipped}`)
      assert.ok(o.notional < 10.1 + mark * m.lot, `no bigger than it has to be: ${o.notional}`)
    }
})

test('the most a trade can be at your limit always passes the order checks: the stop on its tick, the loss up to the cent', () => {
  // A coin priced in fractions of a cent, with a coarse tick, where rounding the stop moves it the most.
  const MEME: MarketSpec = { symbol: 'MEME', maxLeverage: 10, minOrder: 10, tick: 0.0001, lot: 1 }
  const cases: [MarketSpec, number][] = [[SOL, MARK], [BTC, 91_234], [MEME, 0.0123]]
  let built = 0
  for (const [m, mark] of cases)
    for (const riskUsd of [0.2, 0.6, 1.5, 4])
      for (const stopPct of [0.004, 0.01, 0.02, 0.035])
        for (const leverage of [1, 2, 3])
          for (const side of ['long', 'short'] as const) {
            const marginUsd = marginForRisk({ riskUsd, stopPct: stopPct + tickPct(m, mark), leverage })
            if (marginUsd < leastMargin(m, mark, leverage)) continue
            const o = buildOrder(m, mark, { side, marginUsd, leverage, stopPct }, undefined, { who: 'you', maxLeverage: 10, riskUsd, perTradeUsd: null })
            assert.ok(o.worstUsd <= riskUsd + 0.005, `${m.symbol} ${side} $${marginUsd} at ${leverage}× with a ${stopPct} stop: ${o.worstUsd} over ${riskUsd}`)
            built++
          }
  assert.ok(built > 100, `only ${built} built`)
})

test('the worst case: the move to the stop from a fill that slipped as far as allowed, and the fee both ways', () => {
  assert.equal(OPEN_SLIP, 0.005)
  // $60 at a 2% stop: $1.20 to the stop, $0.30 for a fill 0.5% off, $0.048 in fees.
  assert.equal(lossAtStop(60, 0.02), 1.55)
  assert.equal(lossAtStop(60, 0.02, 0.0002), 1.53)
  assert.equal(lossAtStop(0, 0.02), 0)
  // Rounded up, but a figure already on the cent stays there.
  assert.equal(lossAtStop(100, 0.0042), 1)
})

test('what the open positions could still lose: to their stops, or to liquidation when they have none', () => {
  const at: Record<string, number> = { SOL: 70, BTC: 100_000 }
  const pos = (symbol: string, side: 'bid' | 'ask', amount: string, liq: string | null = null, margin = '0') => ({ symbol, side, amount, entry_price: symbol === 'SOL' ? '70.9' : '99500', margin, liquidation_price: liq })
  const stop = (symbol: string, side: 'bid' | 'ask', price: string, type = 'stop_loss_market') => ({ symbol, side, stop_price: price, order_type: type, reduce_only: true })
  // A SOL long with its stop at $69: 0.84 × $1 from here, and the fee on the way out. Its take profit isn't a risk.
  assert.deepEqual(openRisk([pos('SOL', 'bid', '0.84')], [stop('SOL', 'ask', '69'), stop('SOL', 'ask', '73', 'take_profit_market')], s => at[s]), { usd: 0.87, noStop: [] })
  // A short's stop is over the price; with two stops, the further one counts.
  assert.deepEqual(openRisk([pos('SOL', 'ask', '1')], [stop('SOL', 'bid', '71'), stop('SOL', 'bid', '72')], s => at[s]), { usd: 2.03, noStop: [] })
  // No stop: all the way to its liquidation price; with none known, its margin.
  assert.deepEqual(openRisk([pos('BTC', 'bid', '0.0002', '80000')], [], s => at[s]), { usd: 4, noStop: ['BTC'] })
  assert.deepEqual(openRisk([pos('BTC', 'bid', '0.0002', null, '6.5')], [], s => at[s]), { usd: 6.5, noStop: ['BTC'] })
  // An order on the opening side, or one that isn't reduce-only, isn't this position's stop.
  assert.deepEqual(openRisk([pos('SOL', 'bid', '1', '50')], [stop('SOL', 'bid', '69'), { ...stop('SOL', 'ask', '69'), reduce_only: false }], s => at[s]), { usd: 20, noStop: ['SOL'] })
  // No price: from its entry.
  assert.deepEqual(openRisk([pos('SOL', 'bid', '1')], [stop('SOL', 'ask', '69.9')], () => undefined), { usd: 1.03, noStop: [] })
  assert.deepEqual(openRisk([], [], () => undefined), { usd: 0, noStop: [] })
})

test('no trade takes the day past its stop: today so far, the open positions at their stops, and this one', () => {
  const none = { usd: 0, noStop: [] }
  assert.equal(pastDayStop({ pnl: 0, open: none, worstUsd: 1.47, stopUsd: 1.5 }), null)
  assert.equal(pastDayStop({ pnl: 0, open: { usd: 0.21, noStop: [] }, worstUsd: 1.47, stopUsd: 1.5 }), -1.68)
  // Down $1 already: a $0.60 worst case would take it to −$1.60.
  assert.equal(pastDayStop({ pnl: -1, open: none, worstUsd: 0.6, stopUsd: 1.5 }), -1.6)
  // A good day leaves more room.
  assert.equal(pastDayStop({ pnl: 2, open: { usd: 1, noStop: [] }, worstUsd: 2.4, stopUsd: 1.5 }), null)
  // An unknown P&L counts as a flat day; no stop (dust) decides nothing.
  assert.equal(pastDayStop({ pnl: null, open: none, worstUsd: 1.6, stopUsd: 1.5 }), -1.6)
  assert.equal(pastDayStop({ pnl: -5, open: none, worstUsd: 1, stopUsd: null }), null)
})

test('on a pair you never chose its order stays small beside what trades there in a day', () => {
  assert.equal(beyondMargin(100_000, 1), 1_000, '$1,000 is always room')
  assert.equal(beyondMargin(50_000_000, 2), 25_000, '0.1% of a $50M day, at 2×')
  assert.equal(beyondMargin(3_000_000, 3), 1_000, 'the margin behind $3,000')
  for (const unknown of [NaN, undefined, null, 0]) assert.equal(beyondMargin(unknown, 1), 1_000)
})

test('an open trade’s worst case is the one its ticket showed', () => {
  const p = { side: 'long' as const, entry: 60, margin: 3.5, lev: 3, stop: 58.8 }
  const ticket = lossAtStop(10.5, 0.02)
  assert.ok(Math.abs(-endAtStop(p) - ticket) < 0.01, `${endAtStop(p)} against ${ticket}`)
  assert.ok(Math.abs(endAtStop({ ...p, side: 'short', stop: 61.2 }) - endAtStop(p)) < 1e-9, 'a short is the same, the other way round')
  assert.equal(endAtStop({ ...p, stop: null }), -3.5, 'no stop: the margin')
  assert.equal(endAtStop({ ...p, lev: 50, stop: 50 }), -3.5, 'and never more than the margin')
  assert.ok(endAtStop({ ...p, stop: 61.2 }) > 0, 'a stop moved well past the entry keeps a gain')
})

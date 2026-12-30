import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import bs58 from 'bs58'
import { NextRequest } from 'next/server'
import nacl from 'tweetnacl'
import type { Strategy } from '../lib/agent/learn'
import { klineReply, uptrend } from './uptrend'

/**
 * A strategy you give your agent in your own words (lib/agent/taught.ts, teach.ts): what your words become, that the
 * numbers on screen are the ones it trades, that its practice and readiness start again from it, that real money is
 * taken away until then, and the way back. Claude's reading is answered by the test; nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-taught-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.ANTHROPIC_API_KEY = 'test-only-not-a-key'
delete process.env.COINGECKO_API_KEY
process.env.STRANGERS_TRY = '1'
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const now = Date.now()
const MARK = 70.84
// In a 1-hour uptrend, its last closed 15-minute candle dipping to the average and holding: the trend entry fires.
const candles = uptrend(MARK, now)
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(status === 200 ? { success: true, data, error: null, code: null } : { success: false, data: null, error: data, code: status }), { status, headers: { 'content-type': 'application/json' } })
const NAMES = ['SOL', 'BTC', 'ETH', 'HYPE', 'ZEC', 'ANT', 'kPEPE']
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if ((init?.method ?? 'GET').toUpperCase() !== 'GET') throw new Error(`blocked write ${url}`)
  if (url.includes('/info/prices')) return reply(NAMES.map((symbol, i) => ({ symbol, mark: String(MARK), mid: String(MARK), oracle: String(MARK), funding: '0.0000125', open_interest: '1', volume_24h: String(9_000_000 - i * 1_000_000), yesterday_price: '70', timestamp: now })))
  if (/\/info(\?|$)/.test(url)) return reply(NAMES.map(symbol => ({ symbol, instrument_type: 'perpetual', max_leverage: symbol === 'kPEPE' ? 3 : 20, min_order_size: '10', tick_size: '0.01', lot_size: '0.01', funding_rate: '0' })))
  if (/\/kline(\/mark)?\?/.test(url)) return reply(klineReply(candles, url))
  if (url.includes('/account?')) return reply('Account not found', 404)
  throw new Error(`blocked GET ${url}`)
}) as typeof fetch

const { db, now: nowSec } = await import('../lib/db')
const { ensureUser, positionsOf } = await import('../lib/practice/book')
const { strategyOf, taughtOf, givenOf, draftOf } = await import('../lib/agent/taught')
const teach = await import('../lib/agent/teach')
const { agentOf, agentTick, relearn, relearnOlder } = await import('../lib/agent/trader')
const { readinessFor } = await import('../lib/agent/gates')
const { practiceFrom } = await import('../lib/agent/pairs')
const { asItTrades, coached, correct, rulesFor, setRule } = await import('../lib/agent/coach')
const { takeChange, takenOf } = await import('../lib/agent/change')
const { editOf, foundOfEdit } = await import('../lib/agent/edit')
const { keepMind, MIND_V } = await import('../lib/agent/mind')
const { recordAnswer } = await import('../lib/agent/answer')
const { verdictDeps } = await import('../lib/agent/verdict')
const { stepsOf } = await import('../lib/agent/steps')
const { accountRow, ensure: ensureLive } = await import('../lib/live/store')
const { repeats } = await import('../lib/agent/said')
const { inheritRow, inheritedOf, setKeep, ensureInherit, tradesBy } = await import('../lib/agent/inherit')
const { makePass, passInfo: linkOf, acceptPass, chooseInherited } = await import('../lib/agent/pass')
/** What a link that's still there carries. */
function passInfo(code: string) {
  const i = linkOf(code)
  if (!i || i.status === 'revoked') throw new Error('That link carries nothing.')
  return i
}
const { setPublic, publicAgent, publicAgents } = await import('../lib/agent/public')
const { historyDeps } = await import('../lib/markets/history')
const { syncState } = await import('../lib/live/history')
type Draft = Awaited<ReturnType<(typeof teach.teachDeps)['readWords']>>

const P = (symbol: string, maxLeverage = 20) => ({ id: `pac-${symbol}`, symbol, maxLeverage })
const ALL = [P('SOL'), P('BTC', 50), P('ETH', 50), P('HYPE'), P('ZEC', 10), P('ANT', 10), P('kPEPE', 3)]
const BUSY = ALL.slice(0, 6)
const D = (o: Partial<Draft> = {}): Draft => ({ ok: true, ask: '', headline: 'Follow the trend.', entry: 'trend', entryIs: 'what I said', conditions: [], hours: [], days: [], sides: ['long'], pairs: [], trend: 'not said', numbers: [], leftOut: [], ...o })
const rule = (r: ReturnType<typeof strategyOf>, k: string) => r.rules.find(x => x.key === k)!
type Cond = Draft['conditions'][number]
const val = (of: Cond['a']['of'], candles: Cond['a']['candles'], length = 0): Cond['a'] => ({ of, candles, length, factor: 0, ago: 0 })
const cond = (a: Cond['a'], is: Cond['is'], b: Cond['a']): Cond => ({ for: 'going in', side: 'long', either: 1, said: 'what I said', a, is, b, times: 1, within: 0, run: 0 })

test('what you said is kept, and what you didn’t comes from the basics, each marked', () => {
  const r = strategyOf(D({ entry: 'breakout', sides: ['long', 'short'], numbers: [{ field: 'stopPct', value: 1 }, { field: 'takeProfitPct', value: 3 }, { field: 'leverage', value: 2 }, { field: 'tradesADay', value: 2 }, { field: 'hours', value: 24 }] }), ALL, BUSY, 'break out of the day, stop 1%, tp 3%, 2x, two a day')
  const s = r.strategy
  assert.deepEqual([s.entry, s.rangeH, s.sides, s.stopPct, s.targetPct, s.leverage, s.maxPerDay], ['breakout', 24, ['long', 'short'], 0.01, 0.03, 2, 2])
  assert.deepEqual([s.marginPct, s.cooldownMin, s.maxMove1h], [0.1, 60, 0.03], 'the basics')
  assert.equal(s.withTrendOnly, false, 'nothing is added to a breakout’s own direction')
  assert.equal(s.by, 'you')
  assert.deepEqual(['entry', 'stop', 'target', 'leverage', 'day'].map(k => rule(r, k).from), ['you', 'you', 'you', 'you', 'you'])
  assert.deepEqual(['pairs', 'size', 'wait', 'chase', 'trend'].map(k => rule(r, k).from), ['basics', 'basics', 'basics', 'basics', 'basics'])
  assert.equal(rule(r, 'entry').text, 'Buy when it closes above its 24-hour high, and short when it closes below its 24-hour low.')
  assert.equal(s.lines?.length, r.rules.length, 'the rules on screen are the strategy’s own lines')
})

test('one of a stop and a take profit given: the other keeps two to one', () => {
  const stop = strategyOf(D({ numbers: [{ field: 'stopPct', value: 2 }] }), ALL, BUSY).strategy
  assert.deepEqual([stop.stopPct, stop.targetPct], [0.02, 0.04])
  const target = strategyOf(D({ numbers: [{ field: 'takeProfitPct', value: 5 }] }), ALL, BUSY).strategy
  assert.deepEqual([target.stopPct, target.targetPct], [0.025, 0.05])
  const both = strategyOf(D({ numbers: [{ field: 'stopPct', value: 2 }, { field: 'takeProfitPct', value: 1 }] }), ALL, BUSY).strategy
  assert.deepEqual([both.stopPct, both.targetPct], [0.02, 0.01], 'your own take profit is kept, even a small one')
})

test('a number past its limits is brought inside them, and the rule says what you said', () => {
  const r = strategyOf(D({ entry: 'reversal', numbers: [{ field: 'stopPct', value: 0.3 }, { field: 'leverage', value: 20 }, { field: 'tradesADay', value: 10 }, { field: 'rsi', value: 10 }, { field: 'marginPct', value: 90 }] }), ALL, BUSY)
  assert.deepEqual([r.strategy.stopPct, r.strategy.leverage, r.strategy.maxPerDay, r.strategy.rsi, r.strategy.marginPct], [0.005, 3, 6, 15, 0.2])
  for (const k of ['stop', 'leverage', 'day', 'entry', 'size']) assert.equal(rule(r, k).from, 'limit', k)
  assert.equal(rule(r, 'leverage').note, 'You said 20×. 3× is the most it uses.')
  assert.match(rule(r, 'stop').note!, /^You said 0\.3%\./)
  assert.equal(strategyOf(D({ entry: 'reversal', numbers: [{ field: 'rsi', value: 80 }] }), ALL, BUSY).strategy.rsi, 20, 'over 80 for a short is under 20 for a long')
})

test('a wide stop on a pair with little leverage brings the leverage down, so the stop fills before liquidation', () => {
  const s = strategyOf(D({ pairs: ['PEPE'], numbers: [{ field: 'stopPct', value: 8 }, { field: 'leverage', value: 3 }] }), ALL, BUSY)
  assert.deepEqual(s.strategy.markets.map(m => m.symbol), ['kPEPE'])
  assert.ok(s.strategy.stopPct < 0.8 * (1 / s.strategy.leverage - 0.5 / 3), `stop ${s.strategy.stopPct} at ${s.strategy.leverage}×`)
})

test('named pairs are the only ones; none named is any pair, the busiest first; an unknown one is said', () => {
  const only = strategyOf(D({ pairs: ['btc', 'ETH-PERP', 'NOPE'] }), ALL, BUSY)
  assert.deepEqual(only.strategy.markets.map(m => m.symbol), ['BTC', 'ETH'])
  assert.equal(only.strategy.only, true)
  assert.equal(rule(only, 'pairs').text, 'BTC and ETH only.')
  assert.deepEqual(only.leftOut.map(x => x.what), ['NOPE'])
  const any = strategyOf(D(), ALL, BUSY, 'follow the trend on any coin')
  assert.equal(any.strategy.only, undefined)
  assert.equal(any.strategy.markets.length, 5)
  assert.equal(rule(any, 'pairs').from, 'you')
  const none = strategyOf(D({ pairs: ['NOPE'] }), ALL, BUSY)
  assert.equal(none.strategy.only, undefined)
  assert.equal(rule(none, 'pairs').note, 'None of the pairs you named are here.')
  // A pair CoinGecko has no price for: it practises there, and its real orders don't go there, so the rule says so.
  assert.equal(rule(only, 'pairs').note, undefined)
  assert.deepEqual([rule(strategyOf(D({ pairs: ['SOL', 'ANT'] }), ALL, BUSY), 'pairs').from, rule(strategyOf(D({ pairs: ['SOL', 'ANT'] }), ALL, BUSY), 'pairs').note], ['you', 'Practice money only on ANT: its real orders need CoinGecko’s price too.'])
})

test('a pair is found however it’s typed; past eight it keeps the first ones and says so', () => {
  const s = strategyOf(D({ pairs: ['$sol', 'BTC/USD', 'HYPE-PERP', 'eth usdt', 'pepe', 'SOL'] }), ALL, BUSY)
  assert.deepEqual([s.strategy.markets.map(m => m.symbol), s.leftOut], [['SOL', 'BTC', 'HYPE', 'ETH', 'kPEPE'], []])
  // A pair whose own name ends in a currency isn't cut short, and one with a slash is that pair.
  const FX = [...ALL, P('EURUSD'), P('EUR'), P('USDJPY')]
  assert.deepEqual(strategyOf(D({ pairs: ['eur/usd', 'USD-JPY'] }), FX, BUSY).strategy.markets.map(m => m.symbol), ['EURUSD', 'USDJPY'])
  const ten = strategyOf(D({ pairs: ['SOL', 'BTC', 'ETH', 'HYPE', 'ZEC', 'ANT', 'PEPE', 'XRP', 'ENA', 'NEAR'] }), [...ALL, P('XRP'), P('ENA'), P('NEAR')], BUSY)
  assert.equal(ten.strategy.markets.length, 8)
  assert.deepEqual(ten.leftOut, [{ what: 'ENA and NEAR', why: 'It keeps to 8 pairs at most: the first ones you named.' }])
})

test('leverage is never more than you said, and a small day is your money’s, not its practice’s', () => {
  const r = strategyOf(D({ numbers: [{ field: 'leverage', value: 2.5 }, { field: 'tradesADay', value: 2 }] }), ALL, BUSY)
  assert.deepEqual([r.strategy.leverage, rule(r, 'leverage').from, rule(r, 'leverage').note], [2, 'limit', 'You said 2.5×. It uses whole numbers.'])
  assert.deepEqual([rule(r, 'day').from, rule(r, 'day').note], ['you', 'With your money. Its practice takes up to 6 a day.'])
  assert.equal(rule(strategyOf(D({ pairs: ['SOL'], numbers: [{ field: 'tradesADay', value: 2 }] }), ALL, BUSY), 'day').note, undefined, 'kept to its pairs, its practice keeps your day too')
})

test('a way in it can’t read is the closest one, and says so', () => {
  const r = strategyOf(D({ entryIs: 'the closest', leftOut: [{ what: 'the EMA cross.', why: "I can't read  EMAs." }] }), ALL, BUSY)
  assert.deepEqual([rule(r, 'entry').from, rule(r, 'entry').note], ['limit', 'The closest it has to what you said.'])
  assert.deepEqual(r.leftOut, [{ what: 'The EMA cross', why: 'I can’t read EMAs.' }])
})

// ---- giving it, and what follows ----

let next: Draft = D()
teach.teachDeps.readWords = async () => next
const asked: { setup: Record<string, any>; words?: boolean }[] = []
verdictDeps.callTrade = (async (setup: Record<string, any>, o: { words?: boolean }) => {
  asked.push({ setup, words: o.words })
  return { take: true, why: 'It fits your words.' }
}) as typeof verdictDeps.callTrade
const give = async (w: string, words: string, d: Partial<Draft>) => {
  next = D(d)
  const r = await teach.readStrategy(w, words)
  assert.ok('draft' in r)
  return teach.giveStrategy(w, r.draft.id)
}

test('words with no way in are answered with what to add, and nothing is kept', async () => {
  const w = 'TaughtAsk1111111111111111111111111111111111'
  ensureUser(w)
  next = D({ ok: false, ask: 'Tell me when to go in.' })
  assert.deepEqual(await teach.readStrategy(w, 'just make me money'), { ask: 'Tell me when to go in.' })
  assert.equal(taughtOf(w), null)
  await assert.rejects(teach.readStrategy(w, 'hi'), /Say when to go in/)
  await assert.rejects(teach.readStrategy('guest_abcdef', 'buy the dips'), /Connect your Solana wallet/)
})

test('a draft changes nothing until you give it, and a new one replaces it', async () => {
  const w = 'TaughtDraft11111111111111111111111111111111'
  ensureUser(w)
  next = D()
  const a = await teach.readStrategy(w, 'follow the trend')
  const b = await teach.readStrategy(w, 'follow the trend, long only')
  assert.ok('draft' in a && 'draft' in b)
  assert.equal(draftOf(w, a.draft.id), null)
  assert.equal(relearn(w).strategy, null)
  assert.throws(() => teach.giveStrategy(w, a.draft.id), /this one is gone/)
  assert.equal(draftOf('SomeoneElse', b.draft.id), null, 'a draft is its owner’s')
})

test('given with no trades of yours: it practises your words at once, and its record starts there', async () => {
  const w = 'TaughtNew1111111111111111111111111111111111'
  ensureUser(w)
  await give(w, 'follow the trend, long only, on any pair, stop 1%', { numbers: [{ field: 'stopPct', value: 1 }], leftOut: [{ what: 'the news', why: 'I can’t read news.' }] })
  const a = agentOf(w)!
  assert.equal(a.status, 'trading')
  assert.equal(a.learned?.strategy?.by, 'you')
  assert.deepEqual([a.learned?.needed, a.learned?.taught?.keep], [0, 'given'])
  const r = readinessFor(w, null)
  const c = r.checks.find(x => x.key === 'learned')!
  assert.deepEqual([c.ok, c.sv], [true, 'in your words'])
  assert.equal(r.ready, false, 'it isn’t ready on words alone')
  assert.ok(await agentTick(w, 0) > 0)
  assert.equal(asked.at(-1)!.words, true)
  assert.equal(asked.at(-1)!.setup.strategy.inMyWords, 'follow the trend, long only, on any pair, stop 1%')
  assert.deepEqual(asked.at(-1)!.setup.strategy.cantCheck, ['The news'])
  assert.ok(new Set(positionsOf(w, 'agent', 'open').map(p => p.symbol)).size > 1, 'any pair, not one')
  assert.ok(stepsOf(w).some(s => /^You gave me a strategy in your own words/.test(s.text)))
})

test('given once more while it’s on, its practice goes on; read otherwise, or after an edit of yours, it starts anew', async () => {
  const w = 'TaughtTwice1111111111111111111111111111111'
  ensureUser(w)
  const words = 'follow the trend, long only, stop 1%'
  const how = { numbers: [{ field: 'stopPct' as const, value: 1 }] }
  const first = await give(w, words, how)
  db().prepare('UPDATE agent_taught SET made_at = made_at - 5000, since = since - 5000 WHERE wallet = ?').run(w)
  const since = () => givenOf(w)!.since
  const began = since()
  const again = async (text = words, d: Partial<Draft> = how) => {
    next = D(d)
    const r = await teach.readStrategy(w, text)
    assert.ok('draft' in r)
    return teach.shownTaught(w, draftOf(w, r.draft.id)!)
  }
  // Typed again a day later, when other pairs are the busiest: the same rules, told in another sentence.
  const busy = teach.teachDeps.busy
  teach.teachDeps.busy = async () => [...(await busy())].slice(1)
  try {
    const same = await again(words, { ...how, headline: 'Long with the trend.' })
    assert.equal(same.on, true, 'the page says it’s on already')
    assert.equal(teach.giveStrategy(w, same.id).id, first.id)
    assert.equal(since(), began, 'its record goes on')
  } finally {
    teach.teachDeps.busy = busy
  }
  // Other words, or the same ones read otherwise.
  assert.equal((await again(`${words}, please`)).on, false)
  assert.equal((await again(words, { numbers: [{ field: 'stopPct', value: 2 }] })).on, false)
  // You edited what it trades: your words alone are something else again.
  editNow(w, EDIT)
  const back = await again()
  assert.equal(back.on, false)
  assert.notEqual(teach.giveStrategy(w, back.id).id, first.id)
  assert.ok(since()! > began!)
})

test('a rule of yours over what it trades makes the same words something new to give it', async () => {
  const w = 'TaughtRuled1111111111111111111111111111111'
  ensureUser(w)
  const words = 'buy breakouts of the day’s high, stop 1%'
  const how = { entry: 'breakout' as const, numbers: [{ field: 'stopPct' as const, value: 1 }] }
  const first = await give(w, words, how)
  const again = async () => {
    next = D(how)
    const r = await teach.readStrategy(w, words)
    assert.ok('draft' in r)
    return teach.shownTaught(w, draftOf(w, r.draft.id)!)
  }
  const trend = () => coached(w, givenOf(w)!.strategy, 'practice').strategy.withTrendOnly
  // Given a day ago. An hour ago you said: only with the trend.
  db().prepare("UPDATE agent_taught SET made_at = made_at - 86400, since = since - 86400, strategy = json_set(strategy, '$.at', json_extract(strategy, '$.at') - 86400) WHERE wallet = ?").run(w)
  setRule(w, 'trend', true)
  saidAt(w, 'trend', nowSec() - 3_600)
  assert.equal(trend(), true)
  // Typed again now, your words are the newest and that rule steps aside for them: it isn't what your agent goes by.
  const anew = await again()
  assert.deepEqual([anew.on, anew.rules.find(r => r.key === 'trend')!.text], [false, 'With or against the 1-hour trend.'])
  assert.notEqual(teach.giveStrategy(w, anew.id).id, first.id)
  assert.equal(trend(), false)
  assert.equal((await again()).on, true, 'from then on it is')
  // A rule that always stands goes over both of them.
  correct(w, 'leverage', 2, 'real')
  const both = await again()
  assert.deepEqual([both.on, both.rules.find(r => r.key === 'leverage')!.text], [true, '2× leverage.'])
})

test('kept to pairs you named, it never looks elsewhere, and keeps to your own trades a day', async () => {
  const w = 'TaughtOnly111111111111111111111111111111111'
  ensureUser(w)
  await give(w, 'follow the trend on eth only, three a day', { pairs: ['ETH'], numbers: [{ field: 'tradesADay', value: 3 }] })
  for (let look = 0; look < 4; look++) await agentTick(w, look)
  assert.deepEqual(positionsOf(w, 'agent', 'open').map(p => p.symbol), ['ETH'])
})

/** Practice trades it closed: `n` of them, the first `ago` seconds back, each a win. */
const practised = (w: string, n: number, ago: number) => {
  for (let i = 0; i < n; i++)
    db()
      .prepare(
        `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo, context)
         VALUES (?, 'agent', 'pac-ZEC', 'ZEC', 'perp', 'long', 3, 20, 25, 75, 1, 70, 49, 68.6, 72.8, 0.03, 0, ?, 'closed', ?, ?, 72.8, 0.03, 2.94, 'target', 72.8, 70, '{"stopPct":0.02}')`,
      )
      .run(w, nowSec() - ago, nowSec() - ago + i, nowSec() - ago + i + 1)
}

/** Closed real trades of yours, an hour apart, as Pacifica's fills keep them: six write a strategy of your own. */
let fill = 1_000
const traded = (w: string, n = 6) => {
  syncState(w)
  const put = db().prepare("INSERT INTO pac_fills (id, wallet, order_id, symbol, side, amount, price, entry, fee, pnl, cause, at) VALUES (?, ?, ?, 'SOL', ?, 2, ?, 70, 0.06, ?, 'normal', ?)")
  for (let i = 0; i < n; i++) {
    const at = now - 86_400_000 + i * 3_600_000
    const out = i % 3 === 2 ? 69 : 72
    fill += 2
    put.run(fill, w, fill, 'open_long', 70, -0.06, at)
    put.run(fill + 1, w, fill + 1, 'close_long', out, (out - 70) * 2 - 0.06, at + 1_200_000)
  }
}

test('its practice before your words never counts for them, and real money waits until it’s ready on them', async () => {
  const w = 'TaughtLock111111111111111111111111111111111'
  ensureUser(w)
  practised(w, 6, 50_000)
  ensureLive()
  db().prepare("INSERT INTO live_accounts (wallet, agent_wallet, agent_sealed, bound_at, status, limits, created_at, updated_at, unlocked_at) VALUES (?, 'A', 'sealed', 1, 'auto', '{}', 1, 1, 5)").run(w)
  db().prepare("UPDATE agents SET started_at = 1, status = 'trading' WHERE wallet = ?").run(w)
  const g = await give(w, 'follow the trend', {})
  assert.equal(practiceFrom(w), g.since)
  assert.equal(readinessFor(w, null).practice.n, 0)
  assert.deepEqual([accountRow(w)?.status, accountRow(w)?.unlocked_at], ['off', null])
  assert.match(stepsOf(w).find(s => /^You gave me/.test(s.text))!.text, /Until then I trade none of your money\.$/)
})

test('going back with no strategy from your trades: it learns again and practises the basics; your words wait', async () => {
  const w = 'TaughtBack111111111111111111111111111111111'
  ensureUser(w)
  await give(w, 'follow the trend', {})
  assert.equal(teach.keepStrategy(w, 'trades'), 'It learns from your trades again.')
  assert.deepEqual([agentOf(w)?.status, agentOf(w)?.learned?.strategy, practiceFrom(w)], ['learning', null, 0])
  assert.equal(givenOf(w), null)
  assert.equal(teach.keepStrategy(w, 'trades'), 'It trades by what it learned already.')
  assert.equal(teach.keepStrategy(w, 'given'), 'It trades by your words.')
  assert.equal(agentOf(w)?.learned?.strategy?.by, 'you')
})

test('your newest word on how it goes in wins; the rules that only make it more careful always hold', async () => {
  const w = 'TaughtRules11111111111111111111111111111111'
  ensureUser(w)
  correct(w, 'trend', 1, 'real')
  correct(w, 'leverage', 1, 'real')
  correct(w, 'wait-after-loss', 120, 'real')
  setRule(w, 'stop', true)
  db().prepare('UPDATE coach_rules SET at = at - 100 WHERE wallet = ?').run(w)
  // Breakouts go with or against the trend unless you say so.
  const g = await give(w, 'buy breakouts at 3x', { entry: 'breakout', numbers: [{ field: 'leverage', value: 3 }] })
  const c = coached(w, agentOf(w)!.learned!.strategy!, 'practice')
  assert.deepEqual([c.strategy.withTrendOnly, c.strategy.leverage, c.strategy.cooldownMin], [false, 1, 120])
  assert.ok(!c.rules.some(r => /1-hour trend/.test(r)), 'and Claude isn’t told the older rule either')
  const shown = teach.shownRules(w, g)
  assert.deepEqual([shown.find(r => r.key === 'leverage')!.text, shown.find(r => r.key === 'leverage')!.note], ['1× leverage.', 'From a rule you already made.'])
  assert.equal(shown.find(r => r.key === 'wait')!.text, 'After a loss, wait 120 minutes.')
  // Said again after you gave it: it counts.
  db().prepare("UPDATE coach_rules SET at = ? WHERE wallet = ? AND key = 'trend'").run(nowSec() + 5, w)
  assert.equal(coached(w, agentOf(w)!.learned!.strategy!, 'practice').strategy.withTrendOnly, true)
})

const EDIT = { sides: ['long' as const], entry: 'breakout' as const, withTrendOnly: false, stopPct: 0.012, targetPct: 0.03 }
const editNow = (w: string, c: typeof EDIT) => takeChange(w, foundOfEdit(c, { trades: 6, wins: 3, pnl: 1, from: 1, to: 2 }, 'Buy the breakout'))
/** When you last said a rule, moved: everything in a test happens in the same second. */
const saidAt = (w: string, key: string, t: number) => db().prepare('UPDATE coach_rules SET at = ?, moved_at = ? WHERE wallet = ? AND key = ?').run(t, t, w, key)

test('what you say last wins, and every line, switch and number on screen is what it trades', async () => {
  const w = 'TaughtNewest1111111111111111111111111111111'
  ensureUser(w)
  await give(w, 'buy breakouts, stop 1%', { entry: 'breakout', numbers: [{ field: 'stopPct', value: 1 }] })
  const t = nowSec()
  const s = () => coached(w, agentOf(w)!.learned!.strategy!, 'practice')
  const line = (k: string) => (l => [l.text, l.from])(s().strategy.lines!.find(l => l.key === `said-${k}`)!)
  const row = (k: string) => rulesFor(w, agentOf(w)!.learned!.strategy!, t).find(r => r.key === k)!
  assert.deepEqual(line('trend'), ['With or against the 1-hour trend.', undefined])

  // A switch after your words: it trades it, and the line and the switch say so.
  setRule(w, 'trend', true)
  saidAt(w, 'trend', t + 10)
  assert.deepEqual([s().strategy.withTrendOnly, line('trend'), row('trend').active], [true, ['Only with the 1-hour trend.', 'from your own rule'], true])

  // An edit after the switch: its numbers are the ones on every screen.
  editNow(w, EDIT)
  db().prepare('UPDATE agent_change SET at = ? WHERE wallet = ?').run(t + 20, w)
  assert.deepEqual([s().strategy.withTrendOnly, line('trend'), row('trend').active], [false, ['With or against the 1-hour trend.', 'from your edit'], false])
  assert.deepEqual([line('stop'), line('target')], [['Stop 1.2% away, on every trade.', 'from your edit'], ['Take profit 3% away.', 'from your edit']])
  assert.equal(row('stop').text, 'A stop loss on every trade, about 1.2% away.')
  assert.deepEqual(asItTrades(w, agentOf(w)!.learned)!.strategy!.rules, s().strategy.rules, 'what the Agent page reads')

  // The switch again, after the edit: yours once more, and the edit's stop stays.
  setRule(w, 'trend', true)
  saidAt(w, 'trend', t + 30)
  assert.deepEqual([s().strategy.withTrendOnly, line('trend')[1], s().strategy.stopPct, row('trend').active], [true, 'from your own rule', 0.012, true])
})

test('an edit after one of your rules: your agent trades by the edit, the rule says so, and Claude is told the edit', () => {
  const w = 'TaughtEdited1111111111111111111111111111111'
  ensureUser(w)
  const s = { ...strategyOf(D({ entry: 'level' }), ALL, BUSY).strategy, by: 'rules' as const }
  correct(w, 'trend', 1, 'real')
  correct(w, 'leverage', 2, 'real')
  assert.equal(coached(w, { ...s, withTrendOnly: false }, 'practice').strategy.withTrendOnly, true)
  saidAt(w, 'trend', nowSec() - 60)
  editNow(w, EDIT)
  const c = coached(w, s, 'practice')
  assert.deepEqual([c.strategy.withTrendOnly, c.strategy.entry, c.strategy.leverage], [false, 'breakout', 2], 'the leverage rule only makes it safer, so it holds')
  assert.deepEqual(c.rules, ['2× at most.', 'Buy the breakout: your edit to its rules.'])
  const r = rulesFor(w, s, 1)
  assert.match(r.find(x => x.key === 'trend')!.why, /Your edit to its rules came later, so your agent trades by that\.$/)
  assert.deepEqual([r.find(x => x.key === 'stop')!.text, r.find(x => x.key === 'stop')!.from], ['A stop loss on every trade, about 1.2% away.', 'from your edit'])
})

test('a signal you typed stays how it goes in: a rule about levels is for your own orders, and an edit away from it is told to Claude', async () => {
  const w = 'TaughtSignal111111111111111111111111111111'
  ensureUser(w)
  // Price over a long average, on every pair of this file: true at every look, so it always finds a setup.
  await give(w, 'buy when price is above its 20 EMA', { entry: 'own', conditions: [cond(val('close', '15m'), 'above', val('ema', '15m', 20))], numbers: [{ field: 'stopPct', value: 1 }] })
  const s = agentOf(w)!.learned!.strategy!
  assert.equal(s.entry, 'own')
  // Said after the words, and still not its way in.
  correct(w, 'level', 1, 'real')
  saidAt(w, 'level', nowSec() + 5)
  const c = coached(w, s, 'practice')
  assert.deepEqual([c.strategy.entry, c.strategy.own], ['own', s.own])
  assert.match(rulesFor(w, s, 1).find(r => r.key === 'level')!.why, /Your agent goes in on the signal you gave it, so this one is for your own orders\.$/)

  const side = { stopPct: 0.01, targetPct: 0.03 }
  const { verdictFor } = await import('../lib/agent/verdict')
  const { readMarket } = await import('../lib/agent/read')
  const ask = async (st: Strategy, symbol: string) => {
    const read = (await readMarket(`pac-${symbol}`, MARK, [], null, st.own))!
    const n = asked.length
    await verdictFor({ wallet: w, account: 'practice', marketId: `pac-${symbol}`, symbol, side: 'long', mark: MARK, found: 'a setup', strategy: st, read, rules: [], recentTrades: [], money: {} })
    assert.equal(asked.length, n + 1)
    return asked.at(-1)!.setup
  }
  const own = await ask({ ...c.strategy, ...side }, 'SOL')
  assert.deepEqual([own.myConditions?.length, own.read.own], [1, undefined])
  // After an edit to another way in, the old conditions say nothing about the setup it found.
  editNow(w, EDIT)
  db().prepare('UPDATE agent_change SET at = ? WHERE wallet = ?').run(nowSec() + 20, w)
  const after = coached(w, s, 'practice').strategy
  assert.equal(after.entry, 'breakout')
  assert.equal((await ask({ ...after, own: s.own }, 'BTC')).myConditions, undefined)
})

test('the line beside your order says how your conditions stand on that market; past an address’s share of the hour it waits for room', async () => {
  const { GET } = await import('../app/api/agent/now/route')
  const { COOKIE, newChallenge, verifyChallenge } = await import('../lib/session')
  const { noteRate, resetBudget } = await import('../lib/markets/pacbudget')
  const kp = nacl.sign.keyPair()
  const w = bs58.encode(kp.publicKey)
  const { nonce, message } = newChallenge(w, 'nacvik.test')
  const cookie = `${COOKIE}=${verifyChallenge(w, nonce, bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey)))}`
  const ask = async (m: string, ip: string, who = cookie) => {
    const r = await GET(new NextRequest(`http://localhost/api/agent/now?m=${m}`, { headers: { cookie: who, 'x-forwarded-for': ip } }))
    return { status: r.status, own: ((await r.json()) as { own?: { long?: { met: boolean } } | null }).own }
  }
  assert.equal((await ask('pac-SOL', '10.9.0.1', '')).status, 401)
  assert.deepEqual(await ask('pac-SOL', '10.9.0.1'), { status: 200, own: null }, 'without any conditions there is nothing to say')
  await give(w, 'buy when price is above its 20 EMA', { entry: 'own', conditions: [cond(val('close', '15m'), 'above', val('ema', '15m', 20))], numbers: [{ field: 'stopPct', value: 1 }] })
  assert.equal((await ask('pac-SOL', '10.9.0.1')).own!.long!.met, true)
  assert.equal((await ask('pac-NOPE', '10.9.0.1')).own, null)
  for (let i = 0; i < 150; i++) await ask('pac-SOL', '10.9.0.2')
  assert.ok((await ask('pac-SOL', '10.9.0.2')).own, 'with room to spare it still answers')
  noteRate(new Headers({ ratelimit: '"credits";r=300;t=50' }), 200)
  assert.equal((await ask('pac-SOL', '10.9.0.2')).own, null)
  assert.ok((await ask('pac-SOL', '10.9.0.3')).own, 'and anyone else has theirs')
  resetBudget()
})

test('after your edit, every sentence is one it trades by: what Claude is asked, what it answers you, and its public page', async () => {
  const w = 'TaughtAfter1111111111111111111111111111111'
  ensureUser(w)
  traded(w)
  relearn(w)
  const by: Strategy = {
    ...agentOf(w)!.learned!.strategy!,
    sides: ['long'],
    entry: 'trend',
    withTrendOnly: true,
    stopPct: 0.02,
    targetPct: 0.04,
    by: 'claude',
    v: MIND_V,
    headline: 'Buy SOL’s dips in an uptrend.',
    rules: ['Buy a dip while the 1-hour trend is up.', 'Stop 2% under your entry.'],
    lines: [
      { key: 'mind-0', text: 'Buy a dip while the 1-hour trend is up.' },
      { key: 'mind-1', text: 'Stop 2% under your entry.' },
    ],
  }
  keepMind(w, by, 6, by)
  relearn(w)
  setPublic(w, { on: true, name: 'after-edit' })
  const headline = () => publicAgent('after-edit')!.agent.headline
  assert.equal(headline(), by.headline)
  let asked: { strategy?: { headline?: string; rules: string[]; stopPct: number }; yourCorrections?: string[] } = {}
  const was = verdictDeps.callTrade
  verdictDeps.callTrade = (async (x: unknown) => ((asked = x as typeof asked), { take: false, why: 'Not now.' })) as typeof was
  try {
    editNow(w, { ...editOf(by), stopPct: 0.03 } as typeof EDIT)
    await agentTick(w, 0)
    assert.deepEqual(asked.strategy?.rules, ['Stop 3% away, on every trade.', 'Buy a dip while the 1-hour trend is up.'])
    assert.deepEqual([asked.strategy?.stopPct, asked.strategy?.headline, asked.yourCorrections], [0.03, by.headline, ['Buy the breakout: your edit to its rules.']])
    assert.match(recordAnswer(w, 'What is my strategy?'), /Stop 3% away/)
    assert.doesNotMatch(recordAnswer(w, 'What is my strategy?'), /2%/)
    assert.equal(headline(), by.headline, 'how it goes in is the same')
  } finally {
    verdictDeps.callTrade = was
  }
  // Another way in: nothing about the dip is left anywhere.
  editNow(w, { ...editOf(by), entry: 'breakout', withTrendOnly: false } as typeof EDIT)
  assert.equal(headline(), null)
  assert.match(recordAnswer(w, 'What is my strategy?'), /Buy when it closes above its 12-hour high\./)
  const { agent, strategy, playbook } = publicAgent('after-edit')!
  assert.doesNotMatch(`${recordAnswer(w, 'What is my strategy?')} ${JSON.stringify([agent, strategy, playbook])}`, /\bdips?\b/i)
})

test('one passed on to you comes whole: an older rule of yours on how it goes in steps aside; a newer one counts, and the careful ones always stand', () => {
  const w = 'TaughtHanded1111111111111111111111111111111'
  ensureUser(w)
  correct(w, 'trend', 1, 'real')
  correct(w, 'leverage', 2, 'real')
  setRule(w, 'wait-after-loss', false)
  db().prepare('UPDATE coach_rules SET at = 1, moved_at = NULL WHERE wallet = ?').run(w)
  const theirs: Strategy = { ...strategyOf(D({ entry: 'breakout' }), ALL, BUSY).strategy, by: 'claude', withTrendOnly: false, cooldownMin: 45, leverage: 3 }
  passedOn(w, false, theirs)
  const s = () => coached(w, agentOf(w)!.learned!.strategy!, 'practice')
  assert.deepEqual([s().strategy.withTrendOnly, s().strategy.cooldownMin, s().strategy.leverage], [false, 45, 2])
  assert.deepEqual(s().rules, ['2× at most.'], 'and Claude isn’t told the older ones')
  // Said again since it was passed on.
  saidAt(w, 'trend', nowSec())
  assert.equal(s().strategy.withTrendOnly, true)
})

test('worked out from your trades: a side it didn’t trade starts its practice again and says so, a number that moved doesn’t', () => {
  const w = 'TaughtSides11111111111111111111111111111111'
  ensureUser(w)
  traded(w)
  relearn(w)
  db().prepare('UPDATE agents SET started_at = 5 WHERE wallet = ?').run(w)
  assert.deepEqual([agentOf(w)!.learned!.strategy!.sides, practiceFrom(w)], [['long'], 5])
  traded(w, 3)
  relearn(w)
  assert.equal(practiceFrom(w), 5, 'three more longs')
  const put = db().prepare("INSERT INTO pac_fills (id, wallet, order_id, symbol, side, amount, price, entry, fee, pnl, cause, at) VALUES (?, ?, ?, 'SOL', ?, 2, ?, 70, 0.06, ?, 'normal', ?)")
  const at = now - 3_600_000
  fill += 2
  put.run(fill, w, fill, 'open_short', 70, -0.06, at)
  put.run(fill + 1, w, fill + 1, 'close_short', 68, 3.94, at + 1_200_000)
  relearn(w)
  assert.deepEqual(agentOf(w)!.learned!.strategy!.sides, ['long', 'short'])
  assert.ok(practiceFrom(w) > 5)
  assert.ok(stepsOf(w).some(s => s.text === 'Your trades changed my rules (both ways), so my practice counts from here.'))
})

test('a rule switched off is off: it no longer trades as if it were on', () => {
  const w = 'TaughtOff1111111111111111111111111111111111'
  ensureUser(w)
  const s = { ...strategyOf(D({ entry: 'level' }), ALL, BUSY).strategy, by: 'rules' as const, withTrendOnly: true }
  correct(w, 'trend', 1, 'real')
  setRule(w, 'trend', false)
  assert.equal(coached(w, s, 'practice').strategy.withTrendOnly, false)
  assert.equal(rulesFor(w, s, 1).find(r => r.key === 'trend')!.active, false)
})

test('your rules changed while Claude was thinking: nothing opens on the old ones, and the next look trades the new', async () => {
  const w = 'TaughtMidway1111111111111111111111111111111'
  ensureUser(w)
  await give(w, 'follow the trend, long only', {})
  const was = verdictDeps.callTrade
  verdictDeps.callTrade = (async () => (correct(w, 'leverage', 1, 'real'), { take: true, why: 'It fits.' })) as typeof was
  try {
    assert.equal(await agentTick(w, 0), 0)
    assert.equal(positionsOf(w, 'agent', 'open').length, 0)
  } finally {
    verdictDeps.callTrade = was
  }
  assert.ok((await agentTick(w, 0)) > 0)
  assert.ok(positionsOf(w, 'agent', 'open').every(p => p.leverage === 1))
})

test('another strategy starts its own day: what the last one opened this morning doesn’t use it up', async () => {
  const w = 'TaughtDay1111111111111111111111111111111111'
  ensureUser(w)
  await give(w, 'follow the trend', {})
  db().prepare('UPDATE agent_taught SET at = at - 5000, since = since - 5000 WHERE wallet = ?').run(w)
  db().prepare('UPDATE agents SET started_at = started_at - 5000 WHERE wallet = ?').run(w)
  practised(w, 6, 30)
  assert.equal(await agentTick(w, 0), 0, 'six in a day is its most')
  db().prepare("UPDATE positions SET opened_at = opened_at - 600, closed_at = closed_at - 600 WHERE wallet = ? AND who = 'agent'").run(w)
  await give(w, 'follow the trend, long only', {})
  assert.ok((await agentTick(w, 0)) > 0)
})

test('one passed on to you steps aside for your words, and comes back when you choose it', async () => {
  const w = 'TaughtPass111111111111111111111111111111111'
  ensureUser(w)
  ensureInherit()
  const theirs = { ...strategyOf(D({ entry: 'level' }), ALL, BUSY).strategy, by: 'claude' as const }
  const id = Number(db().prepare("INSERT INTO agent_snapshots (wallet, name, at, body) VALUES ('T', 'teacher', 1, ?)").run(JSON.stringify({ strategy: theirs, record: { trades: 9, wins: 5, pnl: 3, since: 1 }, best: [], mistakes: [], trades: [] })).lastInsertRowid)
  // A link made before links carried a ring has its trades alone, oldest first, and no climb.
  const old = { symbol: 'SOL', side: 'short', entry: 100, exit: 98, stop: 101, target: null, reason: 'manual' }
  const early = Number(db().prepare("INSERT INTO agent_snapshots (wallet, name, at, body) VALUES ('T', 'teacher', 1, ?)").run(JSON.stringify({ strategy: theirs, record: { trades: 9, wins: 5, pnl: 3, since: 1 }, best: [], mistakes: [], trades: [{ ...old, opened_at: 50, closed_at: 60, pnl: -1.234 }, { ...old, opened_at: 10, closed_at: 20, pnl: 1.5 }] })).lastInsertRowid)
  db().prepare("INSERT INTO agent_passes (code, snapshot, wallet, made_at) VALUES ('oldlink12345', ?, 'T', 1)").run(early)
  const was = passInfo('oldlink12345')
  assert.deepEqual([was.ring.you.map(x => [x.at, x.pnl, x.path]), was.ring.agent, was.climb], [[[20, 1.5, [0, 2]], [60, -1.23, [0, 2]]], [], null])
  inheritRow(w, id, null)
  relearn(w)
  assert.equal(agentOf(w)?.learned?.strategy?.entry, 'level')
  await give(w, 'buy breakouts', { entry: 'breakout' })
  assert.deepEqual([agentOf(w)?.learned?.strategy?.entry, inheritedOf(w)?.keep], ['breakout', 'mine'])
  setKeep(w, 'theirs')
  relearn(w)
  assert.deepEqual([agentOf(w)?.learned?.strategy?.entry, taughtOf(w)?.keep], ['level', 'trades'])
})

test('what you typed stays yours: a link and a public page show the rules our code wrote', async () => {
  const w = 'TaughtShare11111111111111111111111111111111'
  ensureUser(w)
  await give(w, 'zebrafish dips, long only, 5x', { entry: 'level', headline: 'Zebrafish dips.', numbers: [{ field: 'leverage', value: 5 }] })
  // Two practice trades on it, so the link has a ring and a climb to show.
  const put = db().prepare(
    `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo, context)
     VALUES (?, 'agent', 'pac-SOL', 'SOL', 'perp', 'long', 3, 20, 25, 75, 1, 100, 70, 98, 104, 0.03, 0, ?, 'closed', ?, ?, ?, 0.03, ?, ?, 104, 98, NULL)`,
  )
  const t = Math.floor(Date.now() / 1000)
  put.run(w, t + 10, t + 10, t + 20, 104, 2.94, 'target')
  put.run(w, t + 30, t + 30, t + 40, 98, -1.56, 'stop')
  const pass = makePass(w, 'sam')
  const info = passInfo(pass.code)
  assert.deepEqual(info.ring, {
    you: [],
    agent: [
      { symbol: 'SOL', side: 'long', at: t + 20, pnl: 2.94, path: [0, 2] },
      { symbol: 'SOL', side: 'long', at: t + 40, pnl: -1.56, path: [0, -1] },
    ],
    real: [],
  })
  assert.deepEqual([info.climb!.steps.length, info.climb!.steps.at(-1), info.climb!.need], [2, info.climb!.pot, 20])
  assert.equal(info.headline, 'sam gave it this strategy in their own words.')
  assert.ok(!/zebrafish/i.test(JSON.stringify(info)), 'the link')
  setPublic(w, { on: true, name: 'sam' })
  const page = publicAgent('sam')!
  assert.deepEqual([page.agent.by, page.agent.headline], ['you', 'Buy at a level it has held.'])
  // The numbers it trades by, as its trader's own Rules page has them, on the page and in the link; its headline in neither.
  const own = coached(w, agentOf(w)!.learned!.strategy!, 'practice').strategy
  for (const s of [page.strategy!, info.strategy]) {
    assert.deepEqual([s.sides, s.entry, s.withTrendOnly, s.stopPct, s.targetPct, s.by], [own.sides, own.entry, own.withTrendOnly, own.stopPct, own.targetPct, 'you'])
    assert.ok(!('headline' in s) && !('rules' in s))
  }
  // How much of the balance goes into a trade is only for whoever takes it: beside the trades' sizes, it would say what's in the account.
  const lines = own.lines!.map(l => l.text)
  const open = lines.filter(x => !/of the balance/.test(x))
  assert.equal(open.length, lines.length - 1)
  for (const s of [page.strategy!, info.strategy]) assert.deepEqual(s.lines!.map(l => l.text), open)
  assert.ok(!/zebrafish/i.test(JSON.stringify([page, publicAgents()])), 'the page and the list')
  // Taken by someone else: it reads in the giver's name, and never as words of their own.
  const o = 'TaughtTaker11111111111111111111111111111111'
  ensureUser(o)
  acceptPass(o, pass.code)
  relearn(o)
  const s = agentOf(o)!.learned!.strategy!
  const why = (k: string) => s.lines!.find(l => l.key === `said-${k}`)!.why
  assert.equal(s.by, 'rules')
  assert.deepEqual([why('leverage'), why('wait')], ['sam said 5×. 3× is the most it uses.', 'sam didn’t say, so it’s from the basics.'])
  assert.equal(s.lines!.find(l => l.key === 'said-leverage')!.from, 'from sam’s words')
  assert.equal(readinessFor(o, null).checks.find(c => c.key === 'learned')!.v, 'in their words')
})

test('what it says in public never repeats what you typed: four words in a row, a name, or a handle', () => {
  const typed = 'Bob showed me: buy the retest of the purple line, never on Mondays. Ask @degen_joe'
  const own = ['Buy when it closes above its 24-hour high.']
  for (const s of ['A retest of the purple line on SOL.', 'I think Bob takes this one.', 'degen_joe says no.', 'It’s Monday, and never on Mondays is the rule, as on Mondays.']) assert.equal(repeats(s, typed, own), true, s)
  for (const s of ['It closes above its 24-hour high.', 'The 1-hour trend is up and the pullback held.', 'RSI turned up on SOL.']) assert.equal(repeats(s, typed, own), false, s)
  assert.equal(repeats('Buy when it closes above the high.', 'buy when it closes above the high', own), true, 'yours, where no rule of its says it')
})

test('a visitor with no wallet tries it: every rule and 30 days of prices, and nothing is stored', async () => {
  const tryout = await import('../lib/agent/tryout')
  const { teachDeps } = teach
  const [read, run, realNow] = [teachDeps.readWords, teachDeps.test, Date.now]
  const count = () => ['users', 'agents', 'agent_taught', 'events'].map(t => (db().prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n)
  let heard = ''
  let runs = 0
  const RUN = { trades: 9, wins: 5, pnl: 1.2, days: 30 } as unknown as NonNullable<Awaited<ReturnType<typeof run>>>
  teachDeps.readWords = (async (words: string) => ((heard = words), D({ entry: 'breakout', numbers: [{ field: 'stopPct', value: 1 }] }))) as typeof read
  try {
    const before = count()
    const r = await tryout.tryWords('buy breakouts like 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU, stop 1%')
    assert.ok('id' in r)
    assert.equal(heard, 'buy breakouts like …, stop 1%', 'an address goes no further here either')
    assert.deepEqual([r.rules.find(x => x.key === 'entry')?.from, r.rules.find(x => x.key === 'stop')?.from, r.rules.find(x => x.key === 'wait')?.from], ['you', 'you', 'basics'])
    // The test: worked out once however often it's asked, and asked again only when it couldn't be worked out.
    teachDeps.test = async w => (runs++, assert.equal(w, ''), null)
    assert.equal(await tryout.tryRun(r.id), null)
    teachDeps.test = async () => (runs++, RUN)
    assert.deepEqual(await Promise.all([tryout.tryRun(r.id), tryout.tryRun(r.id)]), [RUN, RUN])
    assert.equal(await tryout.tryRun(r.id), RUN)
    assert.equal(runs, 2)
    assert.deepEqual(count(), before, 'nothing about a visitor is stored')
    // Connecting makes it that wallet's draft, once. A guest has no agent to give it to.
    const w = 'TaughtTried1111111111111111111111111111111'
    ensureUser(w)
    assert.throws(() => tryout.claimTry('guest_abcdef', r.id), /Connect your Solana wallet/)
    const d = tryout.claimTry(w, r.id)
    assert.deepEqual([d.words, d.at, draftOf(w, d.id)?.strategy.entry], [heard, null, 'breakout'])
    assert.equal(taughtOf(w), null, 'it isn’t given until you say so')
    assert.throws(() => tryout.claimTry(w, r.id), /this one is gone/)
    // Half an hour later it's gone, and an id nobody was given opens nothing.
    const late = await tryout.tryWords('buy the breakouts')
    assert.ok('id' in late)
    Date.now = () => realNow() + 31 * 60_000
    assert.throws(() => tryout.tryRun(late.id), /this one is gone/)
    assert.throws(() => tryout.tryRun('nope'), /this one is gone/)
  } finally {
    ;[teachDeps.readWords, teachDeps.test, Date.now] = [read, run, realNow]
  }
})

test('the page a visitor tries it on: a few reads an hour from one address, and plain words when it can’t', async () => {
  const { POST } = await import('../app/api/try/route')
  const { teachDeps } = teach
  const [read, run] = [teachDeps.readWords, teachDeps.test]
  const ask = async (body: unknown, ip = '203.0.113.7') => {
    const r = await POST(new NextRequest('http://localhost/api/try', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body) }))
    return { status: r.status, body: (await r.json()) as Record<string, any> }
  }
  teachDeps.readWords = (async () => D()) as typeof read
  teachDeps.test = async () => ({ trades: 3, wins: 1, pnl: -0.5, days: 30, markets: [], from: 1, to: 2, worstDay: -0.4, curve: [0, -0.5], marginUsd: 10, leverage: 3, list: [], secret: 'x' }) as never
  try {
    // Open unless this server closes it, and that has nothing to do with the day to practise on.
    process.env.WORDS_OPEN = '0'
    assert.deepEqual(await ask({ words: 'follow the trend' }), { status: 403, body: { error: 'Connect a wallet to try your strategy.' } })
    delete process.env.WORDS_OPEN
    delete process.env.STRANGERS_TRY
    assert.equal((await ask({ answers: { sides: ['long'] } })).status, 403, 'the day to practise on has a switch of its own')
    const r = await ask({ words: 'follow the trend' })
    process.env.STRANGERS_TRY = '1'
    assert.equal(r.status, 200)
    assert.deepEqual(Object.keys(r.body.tried).sort(), ['alert', 'headline', 'id', 'leftOut', 'rules'])
    const t = await ask({ run: r.body.tried.id })
    assert.deepEqual([t.body.run.pnl, 'secret' in t.body.run], [-0.5, false], 'a loss is shown like a win, and only what the page needs')
    // Conditions that look far back need older prices first: it says so at once, and the page asks again.
    const real = historyDeps.older
    let go!: () => void
    const gate = new Promise<void>(r => (go = r))
    historyDeps.older = async () => (await gate, [])
    teachDeps.readWords = (async () => D({ entry: 'own', conditions: [cond(val('close', '1d'), 'above', val('ema', '1d', 50))] })) as typeof read
    const far = await ask({ words: 'buy when the daily close is above its 50 EMA' }, '203.0.113.10')
    assert.deepEqual(await ask({ run: far.body.tried.id }, '203.0.113.10'), { status: 200, body: { run: null, reading: true } })
    go()
    for (let i = 0; i < 50 && (await ask({ run: far.body.tried.id }, '203.0.113.11')).body.reading; i++) await new Promise(r => setTimeout(r, 10))
    assert.equal((await ask({ run: far.body.tried.id }, '203.0.113.12')).body.run.pnl, -0.5)
    historyDeps.older = real
    teachDeps.readWords = (async () => D()) as typeof read
    assert.deepEqual(await ask({ words: 'hi' }), { status: 400, body: { error: 'Say when to go in, in a sentence or two.' } })
    for (let i = 0; i < 7; i++) assert.equal((await ask({ words: `follow the trend, stop ${i + 1}%` })).status, 200)
    assert.deepEqual(await ask({ words: 'follow the trend, stop 8%' }), { status: 429, body: { error: 'That’s a lot of strategies for one hour. Try again in a while, or connect a wallet.' } })
    assert.equal((await ask({ words: 'follow the trend, stop 8%' }, '203.0.113.8')).status, 200, 'someone else still can')
    // The page opened again: what was read that day takes none of them.
    for (let i = 0; i < 9; i++) assert.equal((await ask({ words: 'Follow the trend' })).status, 200)
    // Nor can one address fill the room there is for everybody's.
    let more = 0
    while (more < 100 && (await ask({ words: 'Follow the trend' })).status === 200) more++
    assert.ok(more > 20 && more < 60, `${more} more`)
    // Anything that isn't ours to say stays out of the answer.
    teachDeps.readWords = (async () => {
      throw new TypeError('fetch failed: internal host')
    }) as typeof read
    assert.deepEqual(await ask({ words: 'follow another trend' }, '203.0.113.9'), { status: 502, body: { error: 'It couldn’t read that just now. Try again.' } })
    assert.equal((await ask({ run: 'nope' })).body.error, 'Read your words again first: this one is gone.')
  } finally {
    ;[teachDeps.readWords, teachDeps.test] = [read, run]
  }
})

test('the chart you have open and your own clock say what your words leave open, and it says so', async () => {
  const { aroundOf, onYourClock, zoneName } = await import('../lib/agent/around')
  assert.deepEqual(aroundOf({ chart: '4h', ahead: 300 }), { chart: '4h', ahead: 300 })
  // A chart it can't trade by, and a clock nobody has, are left out.
  assert.deepEqual(aroundOf({ chart: '1m', ahead: 1000 }), {})
  assert.deepEqual(aroundOf({ chart: 7, ahead: 'now' }), {})
  assert.deepEqual(aroundOf(null), {})
  assert.deepEqual([300, -210, 0, 345].map(zoneName), ['UTC+5', 'UTC−3:30', 'UTC', 'UTC+5:45'])
  assert.equal(onYourClock([[13, 18]], 300), '18:00 to 23:00')
  assert.equal(onYourClock([[22, 2]], -480), '14:00 to 18:00')
  assert.equal(onYourClock([[8, 11], [13, 16]], 60), '09:00 to 12:00 and 14:00 to 17:00')
  assert.equal(onYourClock([[8, 11]], 0), null)
  assert.equal(onYourClock(undefined, 300), null)

  const all = teach.teachDeps.pairs ? await teach.teachDeps.pairs() : []
  const conditions = [cond(val('ema', '1h', 9), 'crosses-above', val('ema', '1h', 21))]
  const why = (o: Partial<Draft>, around: Parameters<typeof strategyOf>[4], key: string) => strategyOf(D({ entry: 'own', conditions, ...o }), all, all, 'x', around).rules.find(r => r.key === key)
  assert.equal(why({ chart: 'not named' }, { chart: '1h' }, 'entry')?.note, 'You named no chart, so it’s the 1-hour chart you have open.')
  assert.equal(why({ chart: 'named' }, { chart: '1h' }, 'entry')?.note, undefined)
  // Said by the words after all ("up 5% in 4 hours"): it isn't the chart you have open.
  assert.equal(why({ chart: 'not named' }, { chart: '4h' }, 'entry')?.note, undefined)
  const quarter = [cond(val('ema', '15m', 9), 'crosses-above', val('ema', '15m', 21))]
  assert.equal(why({ chart: 'not named', conditions: quarter }, {}, 'entry')?.note, 'You named no chart, so it’s the 15-minute chart.')
  const evening = why({ hours: [13, 18] }, { ahead: 300 }, 'hours')
  assert.match(evening!.text, /13:00 and 18:00 UTC/)
  assert.equal(evening!.note, '18:00 to 23:00 on your clock.')
  assert.equal(why({ hours: [13, 18] }, { ahead: 0 }, 'hours')?.note, undefined)
})

test('a visitor’s words cost one reading a day however often they’re typed, and those of a setup it comes with cost none', async () => {
  const { tryWords } = await import('../lib/agent/tryout')
  const { SETUPS } = await import('../lib/agent/setups')
  const { teachDeps } = teach
  const [read, realNow] = [teachDeps.readWords, Date.now]
  const heard: [string, unknown][] = []
  teachDeps.readWords = (async (words: string, _pairs: string[], o: unknown) => (heard.push([words, o]), D())) as typeof read
  try {
    const a = await tryWords('Buy the dip on SOL, stop 2%')
    const b = await tryWords('  buy the DIP on SOL,  stop 2% ')
    assert.ok('id' in a && 'id' in b && a.id !== b.id, 'each browser has an id of its own')
    assert.deepEqual(heard, [['Buy the dip on SOL, stop 2%', { visitor: true }]])
    // Over another chart, or by another clock, the same words can mean something else.
    await tryWords('Buy the dip on SOL, stop 2%', { chart: '4h', ahead: 300 })
    await tryWords('Buy the dip on SOL, stop 2%', { chart: '4h', ahead: 300 })
    assert.deepEqual(heard.pop(), ['Buy the dip on SOL, stop 2%', { chart: '4h', ahead: 300, visitor: true }])
    assert.equal(heard.length, 1)
    Date.now = () => realNow() + 25 * 3_600_000
    await tryWords('Buy the dip on SOL, stop 2%')
    assert.equal(heard.length, 2, 'the next day it’s read again')
    Date.now = realNow
    // One that couldn’t be read isn’t kept.
    teachDeps.readWords = (async () => (heard.push(['no', null]), Promise.reject(new Error('Try again.')))) as unknown as typeof read
    await assert.rejects(tryWords('short every spike of 5%'))
    await assert.rejects(tryWords('short every spike of 5%'))
    assert.equal(heard.length, 4)
    const its = await tryWords(SETUPS[0].words)
    assert.ok('rules' in its && its.rules.length > 0)
    assert.equal(heard.length, 4, 'what it says is known')
  } finally {
    ;[teachDeps.readWords, Date.now] = [read, realNow]
  }
})

test('what a visitor gave us is gone when the privacy page says so, whether anybody asks again or not', async t => {
  const { goesAfter } = await import('../lib/forget')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const kept = new Map([['one', { words: 'a' }], ['again', { words: 'b' }]])
  for (const k of kept.keys()) goesAfter(kept, k, 1000)
  t.mock.timers.tick(500)
  kept.set('again', { words: 'b' })
  goesAfter(kept, 'again', 1000)
  t.mock.timers.tick(500)
  assert.deepEqual([...kept.keys()], ['again'], 'kept anew, it has a time of its own')
  t.mock.timers.tick(500)
  assert.equal(kept.size, 0)
})

test('a visitor’s own practice trades run on the last 30 days too: once a quarter of an hour, and never past their limits', async () => {
  const tryout = await import('../lib/agent/tryout')
  const { POST } = await import('../app/api/try/route')
  const { teachDeps } = teach
  const [run, realNow] = [teachDeps.test, Date.now]
  const asked: import('../lib/agent/learn').Strategy[] = []
  const LIST = [{ symbol: 'SOL', side: 'long', at: 1, entry: 60, stop: 59, target: 62, exitAt: 2, exit: 59, how: 'stop', pnl: -1.2, why: 'x' }]
  const RUN = { trades: 1, wins: 0, pnl: -1.2, days: 30, markets: ['SOL'], from: 1, to: 2, worstDay: -1.2, curve: [0, -1.2], marginUsd: 25, leverage: 3, list: LIST, open: 0 } as never
  const ask = async (body: unknown) => {
    const r = await POST(new NextRequest('http://localhost/api/try', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.21' }, body: JSON.stringify(body) }))
    return { status: r.status, body: (await r.json()) as Record<string, any> }
  }
  try {
    teachDeps.test = async (w, s) => (assert.equal(w, ''), asked.push(s), RUN)
    const mine = { sides: ['long'], lev: 3, stopPct: 0.018, risk: 0.006, tool: 'level' }
    const r = await ask({ answers: mine })
    assert.deepEqual([r.status, r.body.run.pnl, r.body.run.list, r.body.run.open], [200, -1.2, LIST, 0])
    assert.deepEqual([asked[0].sides, asked[0].leverage, asked[0].stopPct, asked[0].entry, asked[0].markets.map(m => m.symbol)], [['long'], 3, 0.018, 'level', ['SOL']])
    // The same answers, whoever asks and whatever else they send along: the same test.
    await Promise.all([ask({ answers: { ...mine, wallet: 'x' } }), tryout.tryLessons(mine), tryout.tryLessons({ ...mine, stopPct: 0.01801 })])
    assert.equal(asked.length, 1)
    // Numbers past the limits are brought inside them before anything runs.
    await tryout.tryLessons({ ...mine, lev: 40, stopPct: 0.4 })
    assert.deepEqual([asked[1].leverage, asked[1].stopPct], [5, 0.05])
    // A quarter of an hour later there are new prices to run on.
    Date.now = () => realNow() + 16 * 60_000
    await tryout.tryLessons(mine)
    assert.equal(asked.length, 3)
    // Nothing to test yet, and a test that couldn't run is tried again.
    assert.equal(await tryout.tryLessons({ sides: ['long'] }), null)
    assert.deepEqual(await ask({ answers: { lev: 3 } }), { status: 200, body: { run: null } })
    teachDeps.test = async () => {
      throw new Error('no prices')
    }
    const other = { ...mine, lev: 2 }
    assert.equal(await tryout.tryLessons(other), null)
    teachDeps.test = async (_, s) => (asked.push(s), RUN)
    assert.equal(await tryout.tryLessons(other), RUN)
  } finally {
    ;[teachDeps.test, Date.now] = [run, realNow]
  }
})

test('a wallet address typed among your words goes no further', async () => {
  const w = 'TaughtAddr111111111111111111111111111111111'
  ensureUser(w)
  let heard = ''
  const was = teach.teachDeps.readWords
  teach.teachDeps.readWords = (async (words: string) => ((heard = words), D())) as typeof was
  try {
    const r = await teach.readStrategy(w, `${w} buys dips like 7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU does`)
    assert.equal(heard, '… buys dips like … does')
    assert.ok('draft' in r && r.draft.words === heard)
  } finally {
    teach.teachDeps.readWords = was
  }
})

/** A wallet whose agent has one passed on to it, unlocked on real money, with an edit of its own. */
const passedOn = (w: string, trades = true, theirs: Strategy = { ...strategyOf(D({ entry: 'level' }), ALL, BUSY).strategy, by: 'claude' }) => {
  ensureUser(w)
  if (trades) traded(w)
  ensureInherit()
  ensureLive()
  const id = Number(db().prepare("INSERT INTO agent_snapshots (wallet, name, at, body) VALUES ('T', 'teacher', 1, ?)").run(JSON.stringify({ strategy: theirs, record: { trades: 9, wins: 5, pnl: 3, since: 1 }, best: [], mistakes: [], trades: [] })).lastInsertRowid)
  inheritRow(w, id, null)
  relearn(w)
  db().prepare('UPDATE agent_from SET since = 5 WHERE wallet = ?').run(w)
  db().prepare('UPDATE agent_inherits SET at = 5 WHERE wallet = ?').run(w)
}
const unlock = (w: string) => {
  db().prepare("INSERT INTO live_accounts (wallet, agent_wallet, agent_sealed, bound_at, status, limits, created_at, updated_at, unlocked_at) VALUES (?, 'A', 'sealed', 1, 'auto', '{}', 1, 1, 5) ON CONFLICT(wallet) DO UPDATE SET status = 'auto', unlocked_at = 5").run(w)
  editNow(w, EDIT)
}

test('choosing whose strategy it trades by: real money waits, an edit made to the last one goes, and its practice starts there', () => {
  const w = 'TaughtChoose1111111111111111111111111111111'
  passedOn(w)
  unlock(w)
  assert.deepEqual(chooseInherited(w, 'theirs'), { moved: false, locked: false }, 'the one it has: nothing changes')
  assert.deepEqual([accountRow(w)?.status, takenOf(w) != null, practiceFrom(w)], ['auto', true, 5])
  assert.deepEqual(chooseInherited(w, 'mine'), { moved: true, locked: true })
  relearn(w)
  assert.deepEqual([accountRow(w)?.status, accountRow(w)?.unlocked_at, takenOf(w)], ['off', null, null])
  assert.ok(practiceFrom(w) > 5)
  assert.match(stepsOf(w).find(s => /^Back to the strategy from your trades/.test(s.text))!.text, /Until I’m ready on it I trade none of your money\.$/)

  unlock(w)
  db().prepare('UPDATE agent_from SET since = 6 WHERE wallet = ?').run(w)
  db().prepare('UPDATE agents SET started_at = 1 WHERE wallet = ?').run(w)
  assert.deepEqual(chooseInherited(w, 'theirs'), { moved: true, locked: true })
  relearn(w)
  assert.equal(agentOf(w)?.learned?.strategy?.entry, 'level')
  assert.ok(stepsOf(w).some(s => /^Back to teacher’s strategy\. I practise it again\./.test(s.text)))

  unlock(w)
  assert.deepEqual(chooseInherited(w, 'drop'), { moved: true, locked: true })
  assert.deepEqual([inheritedOf(w), accountRow(w)?.status, takenOf(w)], [null, 'off', null])
})

test('the rules of one passed on to you say where its teacher’s came from: never your trades, never your words', () => {
  const w = 'TaughtTheirs1111111111111111111111111111111'
  const lines = [{ key: 'stop', text: 'Stop 1.5% away.', why: 'Two trades without one lost $4.10.', impact: -4.1, from: 'from your SOL trades, 11–13 Dec' }]
  passedOn(w, true, { ...strategyOf(D({ entry: 'level' }), ALL, BUSY).strategy, by: 'claude', lines })
  const rows = (x: string) => rulesFor(x, agentOf(x)!.learned!.strategy!, 1)
  const stop = rows(w).find(r => r.key === 'stop')!
  assert.deepEqual([stop.from, stop.impact], ['from teacher’s SOL trades, 11–13 Dec', -4.1])
  assert.equal(rows(w).find(r => r.key === 'leverage')!.why, 'From teacher’s strategy.')

  const said = 'TaughtTheirWords11111111111111111111111111111'
  passedOn(said, true, { ...strategyOf(D({ entry: 'level', numbers: [{ field: 'stopPct', value: 1 }] }), ALL, BUSY).strategy, by: 'you' })
  assert.equal(rows(said).find(r => r.key === 'stop')!.from, 'from teacher’s words')
  for (const x of [w, said]) for (const r of rows(x)) assert.doesNotMatch(`${r.from ?? ''} ${r.why}`, /\byour?\b/i, r.key)
})

test('one passed on to you stays until your trades write their own, and letting it go early leaves it learning', () => {
  const w = 'TaughtEarly11111111111111111111111111111111'
  passedOn(w, false)
  assert.throws(() => chooseInherited(w, 'mine'), /after 5 more of your trades/)
  assert.equal(inheritedOf(w)?.keep, 'theirs')
  chooseInherited(w, 'drop')
  relearn(w)
  assert.deepEqual([agentOf(w)?.status, agentOf(w)?.learned?.strategy, practiceFrom(w)], ['learning', null, 0])
})

test('findings kept by an older way are worked out again by themselves, once, and nothing else about it changes', () => {
  const w = 'TaughtOlder11111111111111111111111111111111'
  ensureUser(w)
  traded(w)
  relearn(w)
  const is = agentOf(w)!
  const older = (o: object, status = is.status) => db().prepare('UPDATE agents SET learned = ?, status = ? WHERE wallet = ?').run(JSON.stringify({ ...is.learned, v: undefined, ...o }), status, w)
  // Whoever else in here is behind goes first; then nobody is.
  for (let i = 0; i < 50 && relearnOlder(); i++);
  assert.equal(relearnOlder(), null)
  const found = { key: 'gave-back', title: 'Gave back a winner', detail: '', trades: [1, 2], impact: -0.7547 }
  older({ mistakes: [found] })
  const t = nowSec() + 3600
  assert.equal(relearnOlder(t), w)
  assert.deepEqual({ ...agentOf(w), updated_at: 0 }, { ...is, updated_at: 0 })
  assert.equal(relearnOlder(t + 3600), null, 'once is enough')
  // One you paused stays paused, whatever it holds.
  older({ mistakes: [found] }, 'paused')
  assert.equal(relearnOlder(t + 7200), null)
  assert.equal(agentOf(w)!.status, 'paused')
})

test('with words, trades and one passed on, each choice goes to the one it names', async () => {
  const w = 'TaughtThree11111111111111111111111111111111'
  passedOn(w)
  await give(w, 'buy breakouts', { entry: 'breakout' })
  chooseInherited(w, 'theirs')
  relearn(w)
  assert.equal(teach.keepStrategy(w, 'trades'), 'It trades by the strategy from your trades.')
  assert.deepEqual([inheritedOf(w)?.keep, tradesBy(w)], ['mine', 'trades'])
  assert.equal(teach.keepStrategy(w, 'given'), 'It trades by your words.')
  assert.equal(tradesBy(w), 'given')

  const early = 'TaughtThreeEarly111111111111111111111111111'
  passedOn(early, false)
  await give(early, 'buy breakouts', { entry: 'breakout' })
  chooseInherited(early, 'theirs')
  relearn(early)
  assert.throws(() => teach.keepStrategy(early, 'trades'), /after 5 more of your trades\. Until then it trades by teacher’s\.$/)
  assert.equal(agentOf(early)?.learned?.strategy?.entry, 'level')
})

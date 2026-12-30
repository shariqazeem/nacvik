import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Candle } from '../lib/markets/types'
import type { Strategy } from '../lib/agent/learn'

/**
 * Your edit to its rules: kept inside its limits, tested on past prices the way its rules are, nothing kept until you
 * choose; then laid over its strategy as yours, practice and real, with the way back.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-edit-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { cleanEdit, countAfter, editOf, sameEdit, startsOver } = await import('../lib/agent/edit')
const { changeWords } = await import('../lib/agent/adapt')

test('an edit stays inside its limits: a side or both, how it goes in, a stop and a take profit', () => {
  assert.deepEqual(cleanEdit({ sides: ['short', 'up', 'long'], entry: 'level', withTrendOnly: true, stopPct: 0.2, targetPct: 0.0001 }), { sides: ['long', 'short'], entry: 'level', withTrendOnly: true, stopPct: 0.08, targetPct: 0.0075 })
  assert.equal(cleanEdit({ sides: [], entry: 'level', stopPct: 0.01, targetPct: 0.02 }), null, 'a side')
  assert.equal(cleanEdit({ sides: ['long'], entry: 'sideways', stopPct: 0.01, targetPct: 0.02 }), null, 'how it goes in')
  assert.equal(cleanEdit({ sides: ['long'], entry: 'level', stopPct: 'x', targetPct: 0.02 }), null, 'a stop')
  assert.equal(cleanEdit({ sides: ['long'], entry: 'trend', withTrendOnly: false, stopPct: 0.01, targetPct: 0.02 })!.withTrendOnly, true, 'with the trend is with the trend')
  const a = cleanEdit({ sides: ['short', 'long'], entry: 'trend', withTrendOnly: false, stopPct: 0.01, targetPct: 0.02 })!
  assert.ok(sameEdit(a, { ...a, sides: ['long', 'short'], withTrendOnly: false }), 'order of sides, and the trend going in with it, change nothing')
  assert.ok(!sameEdit(a, { ...a, stopPct: 0.015 }))
  assert.ok(!sameEdit({ ...a, entry: 'level', withTrendOnly: true }, { ...a, entry: 'level', withTrendOnly: false }))
})

test('changing one thing moves nothing else: any stop or take profit its strategy can have, and its own RSI in the words', () => {
  const wide: Strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: false, entry: 'reversal', rsi: 35, maxMove1h: 0.05, leverage: 2, marginPct: 0.1, stopPct: 0.07, targetPct: 0.2, cooldownMin: 60, maxPerDay: 4, rules: [] }
  assert.deepEqual(cleanEdit({ ...editOf(wide), sides: ['short'] }), { ...editOf(wide), sides: ['short'] })
  const c = editOf(wide)
  assert.match(changeWords(c, ['SOL'], wide), /\b35\b/)
  assert.match(changeWords(c, ['SOL']), /\b30\b/, 'the usual one, for a strategy that never said')
})

test('with a way out of your own, a change says that ends its trades, not a take profit nobody asked for', () => {
  const at = (of: string) => ({ of, tf: '15m' }) as never
  const short = [[{ a: at('macd'), is: 'crosses-below', b: at('macd-signal') }]] as never
  const s = { markets: [], sides: ['short'], withTrendOnly: false, entry: 'own', own: { short, leave: { short: [[{ a: at('macd'), is: 'crosses-above', b: at('macd-signal') }]] as never } }, maxMove1h: 1, leverage: 3, marginPct: 0.1, stopPct: 0.012, targetPct: 0.3, cooldownMin: 60, maxPerDay: 3, rules: [] } as unknown as Strategy
  const c = { ...editOf(s), entry: 'trend' as const, withTrendOnly: true }
  assert.equal(changeWords(c, ['ETH'], s), 'Short ETH on a bounce in a downtrend, stop 1.2%, closing by your rule')
  assert.equal(changeWords({ ...c, targetPct: 0.02 }, ['ETH'], s), 'Short ETH on a bounce in a downtrend, stop 1.2%, take profit 2%, closing by your rule')
  assert.equal(changeWords(c, ['ETH'], { own: { short } }), 'Short ETH on a bounce in a downtrend, stop 1.2%, take profit 30%', 'without one, its take profit is what ends it')
})

test('a rule of yours over a stop by the chart: how far it may be, and how near its take profit', async () => {
  const { db, now } = await import('../lib/db')
  const { ensureUser } = await import('../lib/practice/book')
  const { coached, rulesFor } = await import('../lib/agent/coach')
  const W = 'EditChart11111111111111111111111111111111111'
  ensureUser(W)
  const at = (of: string) => ({ of, tf: '1h', n: 10 }) as never
  const given = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], only: true, by: 'you', sides: ['long', 'short'], withTrendOnly: false, entry: 'trend', own: { stop: { long: at('lowest'), short: at('highest'), pad: 0.1, r: 1 } }, maxMove1h: 1, leverage: 3, marginPct: 0.1, stopPct: 0.08, targetPct: 0.08, cooldownMin: 60, maxPerDay: 3, rules: [], lines: [{ key: 'said-stop', text: 'Stop 0.1% under the 10-hour low for a long, 0.1% over the 10-hour high for a short, 8% away at most.', why: null }] } as unknown as Strategy
  const s = () => coached(W, given, 'practice').strategy
  assert.deepEqual([s().stopPct, s().own], [0.08, given.own])
  const rule = (key: string, value: number) => db().prepare("INSERT INTO coach_rules (wallet, key, source, value, text, active, account, at) VALUES (?, ?, 'correction', ?, ?, 1, NULL, ?)").run(W, key, value, `${key} ${value}`, now())
  rule('stop-max', 0.02)
  assert.deepEqual([s().stopPct, s().own!.stop], [0.02, given.own!.stop], 'the same place, and the far ones aren’t taken')
  assert.equal(s().lines!.find(l => l.key === 'said-stop')!.text, 'Stop 0.1% under the 10-hour low for a long, 0.1% over the 10-hour high for a short, 2% away at most.')
  rule('fees', 20)
  // Twenty times the fees both ways: 1.6%.
  assert.deepEqual([s().own!.stop!.least, s().own!.stop!.r], [0.016, 1])
  assert.ok(!rulesFor(W, given, now()).some(r => /came later/.test(r.why ?? '')), 'both hold')
  assert.equal(rulesFor(W, given, now()).find(r => r.key === 'stop')!.text, 'Stop 0.1% under the 10-hour low for a long, 0.1% over the 10-hour high for a short, 2% away at most.')
  // A take profit on the chart has to be that far too, or there's no trade.
  const placed = { ...given, targetPct: 0.3, own: { target: { long: at('highest'), short: at('lowest') } } }
  const by = coached(W, placed, 'practice').strategy
  assert.deepEqual([by.own!.target, by.targetPct, by.stopPct], [{ ...placed.own.target, least: 0.016 }, 0.3, 0.02])
})

test('its practice says nothing about another way in, a side it didn’t trade, or a stop or target far from its own', () => {
  const from = { sides: ['long' as const], entry: 'level' as const, withTrendOnly: true, stopPct: 0.02, targetPct: 0.04 }
  const over = (c: Partial<ReturnType<typeof editOf>>) => startsOver(from, from, { ...from, ...c })
  assert.deepEqual([over({ entry: 'breakout' }), over({ sides: ['long', 'short'] }), over({ sides: ['short'] }), over({ withTrendOnly: false }), over({ stopPct: 0.03 }), over({ stopPct: 0.01 }), over({ targetPct: 0.02 })], Array(7).fill(true))
  assert.deepEqual([over({}), over({ stopPct: 0.017 }), over({ targetPct: 0.045 })], [false, false, false], 'a number that moved a little')
  // Some of the trades it practised, left out: what it did on the rest still stands.
  const both = { ...from, sides: ['long' as const, 'short' as const], withTrendOnly: false }
  assert.deepEqual([startsOver(both, both, { ...both, sides: ['long'] }), startsOver(both, both, { ...both, withTrendOnly: true })], [false, false])

  // Going back to all of it is no other strategy either: it still counts for the rules it was made on.
  const some = { ...both, sides: ['long' as const], withTrendOnly: true }
  assert.deepEqual([startsOver(both, some, both), startsOver(some, some, both)], [false, true])
  // Little by little is as far as all at once.
  assert.deepEqual([startsOver(from, from, { ...from, stopPct: 0.024 }), startsOver(from, { ...from, stopPct: 0.024 }, { ...from, stopPct: 0.03 })], [false, true])
  // What it learned to do otherwise by itself since is no change of yours: only what you moved is looked at.
  const learned = { ...from, stopPct: 0.04 }
  assert.deepEqual([startsOver(from, learned, { ...learned, targetPct: 0.045 }), startsOver(from, learned, { ...learned, targetPct: 0.08 })], [false, true])
})

test('what a change does to its count: it starts again, goes back to where it stood, or just goes on', () => {
  const on = { sides: ['long' as const], entry: 'level' as const, withTrendOnly: true, stopPct: 0.02, targetPct: 0.04 }
  const other = { ...on, entry: 'breakout' as const }
  assert.deepEqual([countAfter(null, on, other), countAfter({ on, back: null }, on, other), countAfter(undefined, on, { ...on, stopPct: 0.021 })], ['again', 'again', null])
  // Until it has practised by the new ones, what you left is there to go back to, a little changed too.
  const left = { on: other, back: { on, left: on } }
  assert.deepEqual([countAfter(left, other, on), countAfter(left, other, { ...on, stopPct: 0.021 }), countAfter(left, other, { ...on, entry: 'trend' })], ['back', 'back', 'again'])
})

test('whatever starts its count again by how it goes in is a change your money waits for too', async () => {
  const { diffRules } = await import('../lib/agent/proven')
  const s: Strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: true, entry: 'level', maxMove1h: 0.05, leverage: 3, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 60, maxPerDay: 4, rules: [] }
  const all: Strategy[] = []
  for (const sides of [['long'], ['short'], ['long', 'short']] as Strategy['sides'][])
    for (const entry of ['level', 'trend', 'breakout', 'reversal'] as const) for (const withTrendOnly of [true, false]) if (entry !== 'trend' || withTrendOnly) all.push({ ...s, sides, entry, withTrendOnly })
  let again = 0
  for (const a of all)
    for (const b of all) {
      const over = startsOver(editOf(a), editOf(a), editOf(b))
      if (over) again++
      assert.equal(over, diffRules(a, b).some(d => !d.safer), JSON.stringify([editOf(a), editOf(b)]))
    }
  assert.ok(again > 200)
})

const M15 = 900_000
const H1 = 3_600_000
/** 40 days of a seeded walk that trends and pulls back, to the minute before now. */
function candles(seed = 7): { m15: Candle[]; h1: Candle[] } {
  let x = seed
  const rnd = () => ((x = (x * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648)
  const end = Math.floor(Date.now() / M15) * M15
  const m15: Candle[] = []
  let p = 100
  for (let ts = end - 40 * 86_400_000; ts <= end; ts += M15) {
    const o = p
    const c = o * (1 + 0.0004 + Math.sin(ts / (6 * H1)) * 0.003 + (rnd() - 0.5) * 0.008)
    m15.push({ ts, o, h: Math.max(o, c) * (1 + rnd() * 0.004), l: Math.min(o, c) * (1 - rnd() * 0.004), c, v: 1 })
    p = c
  }
  const h1: Candle[] = []
  for (const c of m15) {
    const ts = Math.floor(c.ts / H1) * H1
    const last = h1[h1.length - 1]
    if (last && last.ts === ts) Object.assign(last, { h: Math.max(last.h, c.h), l: Math.min(last.l, c.l), c: c.c })
    else h1.push({ ts, o: c.o, h: c.h, l: c.l, c: c.c, v: 1 })
  }
  return { m15, h1 }
}

test('tried on past prices with nothing kept; kept, it trades by your edit, said in its work; undone, it doesn’t', async ctx => {
  // One moment for all of it: the candles end at the quarter hour, and one that turns in between would change them all.
  ctx.mock.timers.enable({ apis: ['Date'], now: Math.floor(Date.now() / M15) * M15 + 60_000 })
  const { db } = await import('../lib/db')
  const past = await import('../lib/agent/past')
  const { coached } = await import('../lib/agent/coach')
  const { takenOf } = await import('../lib/agent/change')
  const wallet = 'EditTestWallet1111111111111111111111111111'
  const learned: Strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long'], withTrendOnly: true, entry: 'level', maxMove1h: 0.05, leverage: 3, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 60, maxPerDay: 4, rules: [] }
  db().prepare('CREATE TABLE IF NOT EXISTS agents (wallet TEXT PRIMARY KEY, status TEXT, learned TEXT, trained_on INTEGER, version INTEGER, started_at INTEGER, updated_at INTEGER)').run()
  db().prepare('INSERT INTO agents (wallet, status, learned, trained_on, version, updated_at) VALUES (?, ?, ?, 5, 1, 1)').run(wallet, 'learning', JSON.stringify({ strategy: learned }))
  past.pastDeps.candlesOf = async () => candles()

  assert.deepEqual(past.editNow(wallet), editOf(learned))
  const mine = { sides: ['long', 'short'] as ('long' | 'short')[], entry: 'trend' as const, withTrendOnly: true, stopPct: 0.01, targetPct: 0.02 }
  let runs = 0
  const once = past.pastDeps.run
  past.pastDeps.run = i => (runs++, once(i))
  const run = await past.tryEdit(wallet, mine)
  past.pastDeps.run = once
  assert.ok(run && run.days === 30 && run.markets[0] === 'SOL')
  assert.equal(runs, 1, 'one rerun, not a search')
  // Each of its trades is there as it went: 0 where it opened, and where it closed in units of what it risked.
  const over = run!.list.filter(x => x.pnl != null)
  assert.ok(over.length > 3 && over.every(x => x.path!.length >= 2 && x.path![0] === 0 && (x.how === 'stop' ? x.path!.at(-1)! < 0 : x.path!.at(-1)! > 0)))
  assert.ok(run!.list.filter(x => x.pnl == null).every(x => x.path === undefined))
  // A rule's other values side by side: each answers for itself, in the order they were asked.
  const other = { ...mine, stopPct: 0.03, targetPct: 0.045 }
  const both = await past.tryEdits(wallet, [other, mine])
  assert.deepEqual([both.length, both[1]?.trades, both[1]?.pnl], [2, run!.trades, run!.pnl])
  assert.notEqual(both[0]?.pnl, run!.pnl)
  assert.equal(takenOf(wallet), null, 'trying keeps nothing')

  await assert.rejects(past.keepEdit(wallet, editOf(learned), () => {}), /how it trades now/)
  let retested = 0
  assert.deepEqual(await past.keepEdit(wallet, mine, () => retested++), { said: 'It practises your edit now.', count: 'again' })
  assert.equal(retested, 1)
  const t = takenOf(wallet)!
  assert.equal(t.found.by, 'you')
  assert.equal(t.words, 'Buy SOL on a dip in an uptrend, and short SOL on a bounce in a downtrend, stop 1%, take profit 2%')
  assert.deepEqual([t.found.all.trades, t.found.all.pnl], [run!.trades, run!.pnl])
  for (const account of ['practice', 'real'] as const) {
    const s = coached(wallet, learned, account).strategy
    assert.deepEqual([s.sides, s.entry, s.stopPct, s.targetPct], [['long', 'short'], 'trend', 0.01, 0.02])
  }
  assert.deepEqual(past.editNow(wallet), mine, 'the editor starts from your edit')
  assert.equal(past.pastStateOf(wallet).state, 'testing', 'its rules changed, so their test runs again')
  const said = (db().prepare('SELECT text FROM agent_steps WHERE wallet = ? ORDER BY id').all(wallet) as { text: string }[]).map(s => s.text)
  assert.ok(said.some(s => s.startsWith('You edited my rules: Buy SOL on a dip in an uptrend') && s.endsWith('My practice counts from here. I’m ready when my practice and past prices both hold up.')), said.join(' | '))

  // Before it has practised by your edit, putting it back loses nothing.
  assert.deepEqual(past.answerChange(wallet, 'back', () => retested++), { said: 'Back to your rules.', count: 'back' })
  assert.equal(takenOf(wallet), null)
  assert.deepEqual(coached(wallet, learned, 'practice').strategy.sides, ['long'])
})

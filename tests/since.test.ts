import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Strategy } from '../lib/agent/learn'

/**
 * What its practice counts for (lib/agent/since.ts): the rules it was made on. A strategy written again with another way
 * in starts the count again and says why; a number that drifts, or a change that's only safer, never does. The same for
 * what you change yourself, which costs nothing if you put it back before it has practised by it. Claude is off here:
 * what it would have written is handed over.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-since-'))
process.env.DB_FILE = path.join(dir, 'test.db')
delete process.env.ANTHROPIC_API_KEY
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { db, now } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { isWriting, keepMind, mindOf, MIND_V, olderMinds } = await import('../lib/agent/mind')
const { countFromNow, countedFrom } = await import('../lib/agent/since')
const { practiceFrom } = await import('../lib/agent/pairs')
const { relearnOlder } = await import('../lib/agent/trader')
const { dropChange, takeChange } = await import('../lib/agent/change')
const { countAfter, editOf, foundOfEdit } = await import('../lib/agent/edit')
const { changing, correct, setRule, standsOn } = await import('../lib/agent/coach')
const { readinessFor } = await import('../lib/agent/gates')
const { stepsOf } = await import('../lib/agent/steps')
const { giveDraft, saveDraft } = await import('../lib/agent/taught')

const S: Strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long', 'short'], withTrendOnly: false, entry: 'reversal', rsi: 35, maxMove1h: 0.03, leverage: 3, marginPct: 0.1, stopPct: 0.019, targetPct: 0.028, cooldownMin: 60, maxPerDay: 3, rules: [], by: 'claude', v: MIND_V }
const wallet = (n: string) => {
  const w = `Since${n}`.padEnd(43, '1')
  ensureUser(w)
  return w
}
// First here: nothing has made its table yet.
test('a table made inside a write that fails is made again', () => {
  const w = 'SinceTable1'.padEnd(43, '1')
  const write = db().transaction(() => {
    countFromNow(w, 5)
    throw new Error('something after it failed')
  })
  assert.throws(() => write.immediate(), /after it failed/)
  assert.equal(countedFrom(w), 0)
  countFromNow(w, 7)
  assert.equal(countedFrom(w), 7)
})

/** The count as it was before, so a restart in the same second still shows. */
const back = (w: string) => db().prepare('UPDATE agent_from SET since = 5 WHERE wallet = ?').run(w)

test('written again: a number that moved keeps the count, and only another way in starts it again', () => {
  const w = wallet('Again')
  assert.deepEqual(keepMind(w, S, 7, S), [], 'the first writing of the same rules')
  assert.deepEqual(keepMind(w, { ...S, rsi: 30, stopPct: 0.018, targetPct: 0.03, maxPerDay: 2 }, 8, S), [], 'RSI from 35 to 30, and the rest within a quarter')
  assert.deepEqual(keepMind(w, { ...S, sides: ['long'] }, 9, S), [], 'one side fewer is only safer')
  assert.equal(countedFrom(w), 0)

  assert.deepEqual(keepMind(w, S, 10, S), ['both ways'], 'a side it didn’t trade')
  assert.ok(countedFrom(w) > 0)
  back(w)
  assert.deepEqual(keepMind(w, { ...S, entry: 'level', withTrendOnly: true }, 11, S), ['in at a level'])
  assert.ok(countedFrom(w) > 5)
  back(w)
  assert.deepEqual(keepMind(w, { ...S, entry: 'level', withTrendOnly: false }, 12, S), ['with or against the 1-hour trend'])
  assert.ok(countedFrom(w) > 5)
  back(w)
  assert.deepEqual(keepMind(w, { ...S, entry: 'level', withTrendOnly: true }, 13, S), [], 'waiting for the trend is only safer')
  assert.equal(countedFrom(w), 5)
  assert.equal(mindOf(w)?.trades, 13, 'and each writing is kept')
})

test('one from older writing rules starts again on any change that isn’t only safer', () => {
  const w = wallet('Older')
  keepMind(w, { ...S, v: undefined }, 7, S)
  assert.deepEqual(olderMinds(), [w])
  assert.deepEqual(keepMind(w, { ...S, v: undefined, maxPerDay: 2, leverage: 2 }, 7, S), [])
  assert.deepEqual(keepMind(w, { ...S, stopPct: 0.03 }, 7, S), ['stop 3%', '3×', '3 trades a day'])
  assert.ok(countedFrom(w) > 0)
  assert.deepEqual(olderMinds(), [], 'written under today’s rules now')
})

test('what isn’t traded doesn’t restart anything: under your edit, your rule, or a strategy in your words', () => {
  const edited = wallet('Edit')
  keepMind(edited, S, 7, S)
  takeChange(edited, foundOfEdit({ sides: ['long'], entry: 'level', withTrendOnly: true, stopPct: 0.01, targetPct: 0.02 }, { trades: 6, wins: 3, pnl: 1, from: 1, to: 2 }, 'Buy at support'))
  assert.deepEqual(keepMind(edited, { ...S, entry: 'breakout', rangeH: 24 }, 8, S), [], 'your edit says the way in either way')

  const ruled = wallet('Rule')
  keepMind(ruled, { ...S, withTrendOnly: true }, 7, S)
  correct(ruled, 'trend', 1, 'real')
  assert.deepEqual(keepMind(ruled, S, 8, S), [], 'your rule keeps it with the trend')

  const given = wallet('Given')
  keepMind(given, S, 7, S)
  giveDraft(given, saveDraft(given, 'buy breakouts', { strategy: { ...S, entry: 'breakout', by: 'you' }, rules: [], leftOut: [] }).id)
  assert.deepEqual(keepMind(given, { ...S, entry: 'trend' }, 8, S), [], 'the one from your trades isn’t in use')
  assert.equal(countedFrom(given), 0)
})

/** An agent that has practised `S` at a level with the trend since long ago. */
const LEVEL: Strategy = { ...S, entry: 'level', withTrendOnly: true }
const agent = (n: string, s: Strategy = LEVEL) => {
  const w = wallet(n)
  db().prepare("UPDATE agents SET learned = ?, status = 'trading', started_at = 100 WHERE wallet = ?").run(JSON.stringify({ strategy: s }), w)
  return w
}
const edit = (w: string, c: Partial<ReturnType<typeof editOf>>, of = LEVEL) => changing(w, () => takeChange(w, foundOfEdit({ ...editOf(of), ...c }, { trades: 6, wins: 3, pnl: 1, from: 1, to: 2 }, 'Your edit'))).count
const putBack = (w: string) => changing(w, () => dropChange(w)).count
const practise = (w: string, at: number, context: string | null = null) =>
  db()
    .prepare("INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funded_at, status, opened_at, closed_at, pnl, reason, hi, lo, context) VALUES (?, 'agent', 'pac-SOL', 'SOL', 'perp', 'long', 3, 20, 20, 60, 0.6, 100, 67, 98.5, 103, 0.024, ?, 'closed', ?, ?, 1, 'target', 103, 100, ?)")
    .run(w, at, at, at + 1, context)

test('you change its rules: another strategy starts its count again, and putting it back before it has practised by it costs nothing', () => {
  const w = agent('Yours')
  for (let i = 0; i < 3; i++) practise(w, 200 + i)
  const counted = () => readinessFor(w, null).practice.n
  // A side fewer, then both again: it practised them, so nothing starts over, however long it went by the one.
  assert.deepEqual([edit(w, { sides: ['long'] }), practiceFrom(w), counted()], [null, 100, 3], 'a side fewer keeps it')
  assert.deepEqual([putBack(w), practiceFrom(w), counted()], [null, 100, 3])
  assert.equal(edit(w, { sides: ['long'] }), null)
  practise(w, now() - 1)
  assert.deepEqual([putBack(w), practiceFrom(w), counted()], [null, 100, 4])
  db().prepare('DELETE FROM positions WHERE wallet = ? AND opened_at > 1000').run(w)
  assert.deepEqual([edit(w, { entry: 'breakout', withTrendOnly: false, stopPct: 0.03 }), counted()], ['again', 0])
  assert.ok(practiceFrom(w) > 1000)
  assert.deepEqual([putBack(w), practiceFrom(w), counted()], ['back', 100, 3])

  // Changed twice before it practised: it still goes back to where it stood.
  assert.deepEqual([edit(w, { entry: 'breakout' }), edit(w, { entry: 'trend' })], ['again', 'again'])
  assert.deepEqual([putBack(w), practiceFrom(w)], ['back', 100])

  // The basics aren't its strategy's practice; one trade by the new rules is, and then there's no going back.
  edit(w, { entry: 'breakout' })
  practise(w, now(), '{"basics":true}')
  assert.equal(putBack(w), 'back')
  edit(w, { entry: 'breakout' })
  practise(w, now())
  assert.equal(putBack(w), 'again')
  assert.ok(practiceFrom(w) > 1000)
})

test('what a change does is known before you make it, and little by little is as far as all at once', () => {
  const w = agent('Before')
  const at = (stopPct: number) => ({ ...editOf(LEVEL), stopPct })
  const would = (from: number, to: number) => countAfter(standsOn(w), at(from), at(to))
  assert.deepEqual([would(0.019, 0.023), would(0.019, 0.027), would(0.023, 0.027)], [null, 'again', null])
  assert.equal(edit(w, { stopPct: 0.023 }), null)
  assert.equal(would(0.023, 0.027), 'again', 'it counts for the stop it was made on')
  assert.equal(edit(w, { stopPct: 0.027 }), 'again')
  assert.deepEqual([standsOn(w).on, standsOn(w).back], [at(0.027), { on: at(0.019), left: at(0.023) }])
  assert.deepEqual([would(0.027, 0.019), would(0.027, 0.021)], ['back', 'back'])
  practise(w, now())
  assert.deepEqual([standsOn(w).back, would(0.027, 0.019)], [null, 'again'])
})

test('another strategy altogether, in between, is another count: nothing from before it is gone back to', () => {
  const w = agent('Between')
  assert.equal(edit(w, { entry: 'breakout' }), 'again')
  const t = practiceFrom(w)
  db().prepare('UPDATE agent_from SET stands = json_set(stands, \'$.start\', ?) WHERE wallet = ?').run(t - 60, w)
  // As it is once you gave it words, or took someone's: its count began somewhere else.
  assert.deepEqual(standsOn(w), { on: null, back: null })
  assert.equal(putBack(w), 'again')
  countFromNow(w)
  assert.deepEqual(standsOn(w), { on: null, back: null })
})

test('a rule of yours does the same, and its work says so; one that only makes it more careful never does', () => {
  const w = agent('YourRule')
  const said = () => stepsOf(w).map(s => s.text)
  correct(w, 'leverage', 2, 'practice')
  correct(w, 'wait-after-loss', 120, 'practice')
  correct(w, 'trend', 1, 'practice')
  assert.deepEqual([practiceFrom(w), said()], [100, []])
  assert.equal(setRule(w, 'trend', false), 'again')
  assert.ok(practiceFrom(w) > 100)
  assert.deepEqual(said(), ['My rules changed (with or against the 1-hour trend), so my practice counts from here.'])
  assert.equal(setRule(w, 'trend', true), 'back')
  assert.equal(practiceFrom(w), 100)
  assert.ok(said().includes('My rules are what they were, so my practice goes on from where it stood.'))
})

test('its practice counts from the latest of them all, and never from earlier than that', () => {
  const w = wallet('Latest')
  db().prepare("UPDATE agents SET learned = ?, status = 'trading', started_at = 100 WHERE wallet = ?").run(JSON.stringify({ strategy: S }), w)
  assert.equal(practiceFrom(w), 100)
  countFromNow(w, 5000)
  countFromNow(w, 4000)
  assert.deepEqual([countedFrom(w), practiceFrom(w)], [5000, 5000])
  db().prepare('UPDATE agents SET learned = ? WHERE wallet = ?').run(JSON.stringify({ strategy: null }), w)
  assert.equal(practiceFrom(w), 0, 'without a strategy there’s nothing to count for')
})

test('the engine writes the older ones again one at a time, tries again after half an hour, and leaves those trading your words', () => {
  db().prepare('DELETE FROM agent_minds').run()
  // What the tests above wrote by hand counts as kept by an older way, and would be worked out again too.
  db().prepare('UPDATE agents SET learned = NULL').run()
  const [a, b, c] = ['One', 'Two', 'Words'].map(wallet)
  for (const [w, at] of [[a, 300], [b, 200], [c, 100]] as const) {
    keepMind(w, { ...S, v: undefined }, 7, S)
    db().prepare('UPDATE agent_minds SET written_at = ? WHERE wallet = ?').run(at, w)
  }
  giveDraft(c, saveDraft(c, 'buy breakouts', { strategy: { ...S, entry: 'breakout', by: 'you' }, rules: [], leftOut: [] }).id)
  const t = now()
  // Claude is off, so none of them is written: each is asked for once, then again half an hour later.
  assert.deepEqual([relearnOlder(t), relearnOlder(t + 60), relearnOlder(t + 120)], [a, b, null])
  assert.deepEqual([relearnOlder(t + 1799), relearnOlder(t + 1800), relearnOlder(t + 1860)], [null, a, b])
  assert.deepEqual([isWriting(a), isWriting(b)], [false, false], 'and the log claims nothing of it')
})

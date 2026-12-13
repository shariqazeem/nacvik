import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Change } from '../lib/agent/adapt'
import type { Strategy } from '../lib/agent/learn'
import type { Position } from '../lib/practice/book'

/**
 * Under your edit it keeps learning from your trades. When the ones since your edit go against it, with what it
 * learned leaning the same way, it tells you once, and you keep your edit or trade what it learned.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-drift-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { driftOf, DRIFT_TRADES } = await import('../lib/agent/edit')
type S = import('../lib/agent/edit').Since

const edit: Change = { sides: ['long'], entry: 'level', withTrendOnly: true, stopPct: 0.01, targetPct: 0.04 }
const learned: Change = { sides: ['long', 'short'], entry: 'level', withTrendOnly: true, stopPct: 0.02, targetPct: 0.04 }
const t = (o: Partial<S> = {}): S => ({ side: 'long', stopPct: 0.01, targetPct: 0.04, withTrend: true, atLevel: true, ...o })

test('nothing to say before three trades since your edit', () => {
  assert.equal(DRIFT_TRADES, 3)
  assert.equal(driftOf(edit, learned, [t({ stopPct: 0.02 }), t({ stopPct: 0.02 })]), null)
})

test('you kept using a 2% stop under a 1% edit, and it learned 2%: it says so', () => {
  const d = driftOf(edit, learned, [t({ stopPct: 0.02 }), t({ stopPct: 0.02 }), t({ stopPct: 0.018 })])
  assert.ok(d)
  assert.deepEqual(d.fields, ['stop'])
  assert.equal(d.n, 3)
  assert.equal(d.used, 'used a 2% stop')
  assert.equal(d.yours, 'stop 1%')
  assert.equal(d.its, 'stop 2%')
})

test('your trades since follow your edit: nothing, even while what it learned still lags', () => {
  assert.equal(driftOf(edit, learned, [t(), t(), t()]), null)
})

test('what it learned leans the other way from your trades: nothing, since trading it would not follow you', () => {
  assert.equal(driftOf(edit, { ...learned, stopPct: 0.005 }, [t({ stopPct: 0.02 }), t({ stopPct: 0.02 }), t({ stopPct: 0.02 })]), null)
})

test('which way: most trades since went short under a long-only edit, and it learned both ways', () => {
  const d = driftOf(edit, learned, [t({ side: 'short' }), t({ side: 'short' }), t()])
  assert.deepEqual(d?.fields, ['sides'])
  assert.equal(d?.used, 'went short')
  assert.equal(d?.yours, 'long only')
  assert.equal(d?.its, 'both ways')
  // It learned long only: trading what it learned wouldn't go short, so there's nothing to offer.
  assert.equal(driftOf(edit, { ...learned, sides: ['long'] }, [t({ side: 'short' }), t({ side: 'short' }), t()]), null)
})

test('the 1-hour trend and how it goes in', () => {
  const either = { ...learned, sides: edit.sides, withTrendOnly: false }
  const d = driftOf(edit, either, [t({ withTrend: false }), t({ withTrend: false }), t()])
  assert.deepEqual(d?.fields, ['trend'])
  assert.equal(d?.used, 'went against the 1-hour trend')
  assert.equal(d?.yours, 'only with the 1-hour trend')
  const trend = { ...learned, sides: edit.sides, entry: 'trend' as const }
  const e = driftOf(edit, trend, [t({ atLevel: false }), t({ atLevel: false }), t({ atLevel: false })])
  assert.deepEqual(e?.fields, ['entry'])
  assert.equal(e?.used, 'went in away from levels')
  assert.equal(e?.its, 'with the trend')
})

test('two at once read as one sentence', () => {
  const d = driftOf(edit, learned, [t({ side: 'short', stopPct: 0.02 }), t({ side: 'short', stopPct: 0.02 }), t({ stopPct: 0.02 })])
  assert.deepEqual(d?.fields, ['sides', 'stop'])
  assert.equal(d?.used, 'went short and used a 2% stop')
  assert.equal(d?.yours, 'long only and stop 1%')
  assert.equal(d?.its, 'both ways and stop 2%')
})

test('under your edit: said once in its work, Keep my edit counts from there, Trade what it learned drops the edit', async () => {
  const { db, now } = await import('../lib/db')
  const past = await import('../lib/agent/past')
  const { takeChange, takenOf } = await import('../lib/agent/change')
  const { foundOfEdit } = await import('../lib/agent/edit')
  const wallet = 'DriftTestWallet1111111111111111111111111111'
  const s: Strategy = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['long', 'short'], withTrendOnly: true, entry: 'level', maxMove1h: 0.04, leverage: 3, marginPct: 0.1, stopPct: 0.02, targetPct: 0.04, cooldownMin: 60, maxPerDay: 4, rules: [] }
  db().prepare('CREATE TABLE IF NOT EXISTS agents (wallet TEXT PRIMARY KEY, status TEXT, learned TEXT, trained_on INTEGER, version INTEGER, started_at INTEGER, updated_at INTEGER)').run()
  db().prepare('INSERT INTO agents (wallet, status, learned, trained_on, version, updated_at) VALUES (?, ?, ?, 6, 1, 1)').run(wallet, 'trading', JSON.stringify({ strategy: s, trades: 6 }))
  takeChange(wallet, foundOfEdit(edit, { trades: 4, wins: 2, pnl: 1.2, from: 0, to: 1 }, 'Long SOL at a level, stop 1%, take profit 4%'))
  // The edit was made a while ago; your trades came after it.
  db().prepare('UPDATE agent_change SET at = at - 1000 WHERE wallet = ?').run(wallet)
  const at = takenOf(wallet)!.at
  let trades: Position[] = []
  const pos = (opened: number, side: 'long' | 'short', stopPct: number) => ({ opened_at: opened, side, context: JSON.stringify({ side, stopPct, targetPct: 0.04, withTrend: true, atLevel: true }) }) as unknown as Position
  past.pastDeps.lessonsOf = () => trades
  const lines = () => db().prepare("SELECT text FROM agent_steps WHERE wallet = ? AND key LIKE 'drift:%' ORDER BY id").all(wallet) as { text: string }[]

  // One trade before the edit never counts; two after it aren't enough.
  trades = [pos(at + 200, 'short', 0.02), pos(at + 100, 'short', 0.02), pos(at - 50, 'short', 0.02)]
  assert.equal(past.editDrift(wallet), null)
  trades = [pos(at + 300, 'long', 0.02), ...trades]
  const d = past.editDrift(wallet)
  assert.deepEqual(d?.fields, ['sides', 'stop'])
  assert.equal(d?.n, 3)

  // Said once in its work, however often the engine looks.
  past.driftAll()
  past.driftAll()
  assert.equal(lines().length, 1)
  assert.equal(lines()[0].text, 'Since your edit, your 3 trades went short and used a 2% stop. You set long only and stop 1%; from all your trades I learned both ways and stop 2%. I still trade by your edit. Keep it, or trade what I learned, on the Agent page.')

  // Keep my edit: it trades by your edit, and counts your trades from there.
  assert.equal(past.stayWithEdit(wallet), 'It keeps your edit.')
  assert.deepEqual(takenOf(wallet)?.change, edit)
  assert.equal(past.editDrift(wallet), null)
  const kept = takenOf(wallet)!.found.kept!
  assert.ok(kept >= now() - 1)
  trades = [pos(kept + 3, 'short', 0.02), pos(kept + 2, 'short', 0.02), pos(kept + 1, 'long', 0.02), ...trades]
  assert.deepEqual(past.editDrift(wallet)?.fields, ['sides', 'stop'])
  past.driftAll()
  assert.equal(lines().length, 2)

  // Trade what it learned: your edit goes, and there's nothing left to compare.
  past.answerChange(wallet, 'back', () => {})
  assert.equal(takenOf(wallet), null)
  assert.equal(past.editDrift(wallet), null)
})

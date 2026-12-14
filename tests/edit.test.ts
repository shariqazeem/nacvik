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

const { cleanEdit, editOf, sameEdit } = await import('../lib/agent/edit')

test('an edit stays inside its limits: a side or both, how it goes in, a stop and a take profit', () => {
  assert.deepEqual(cleanEdit({ sides: ['short', 'up', 'long'], entry: 'level', withTrendOnly: true, stopPct: 0.2, targetPct: 0.0001 }), { sides: ['long', 'short'], entry: 'level', withTrendOnly: true, stopPct: 0.05, targetPct: 0.005 })
  assert.equal(cleanEdit({ sides: [], entry: 'level', stopPct: 0.01, targetPct: 0.02 }), null, 'a side')
  assert.equal(cleanEdit({ sides: ['long'], entry: 'breakout', stopPct: 0.01, targetPct: 0.02 }), null, 'how it goes in')
  assert.equal(cleanEdit({ sides: ['long'], entry: 'level', stopPct: 'x', targetPct: 0.02 }), null, 'a stop')
  assert.equal(cleanEdit({ sides: ['long'], entry: 'trend', withTrendOnly: false, stopPct: 0.01, targetPct: 0.02 })!.withTrendOnly, true, 'with the trend is with the trend')
  const a = cleanEdit({ sides: ['short', 'long'], entry: 'trend', withTrendOnly: false, stopPct: 0.01, targetPct: 0.02 })!
  assert.ok(sameEdit(a, { ...a, sides: ['long', 'short'], withTrendOnly: false }), 'order of sides, and the trend going in with it, change nothing')
  assert.ok(!sameEdit(a, { ...a, stopPct: 0.015 }))
  assert.ok(!sameEdit({ ...a, entry: 'level', withTrendOnly: true }, { ...a, entry: 'level', withTrendOnly: false }))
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

test('tried on past prices with nothing kept; kept, it trades by your edit, said in its work; undone, it doesn’t', async () => {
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
  const t0 = Date.now()
  const run = await past.tryEdit(wallet, mine)
  assert.ok(run && run.days === 30 && run.markets[0] === 'SOL')
  // One run, not a search: a few hundred ms on its own, with headroom for a machine running every test file at once.
  assert.ok(Date.now() - t0 < 3000, 'one rerun, not a search')
  assert.equal(takenOf(wallet), null, 'trying keeps nothing')

  await assert.rejects(past.keepEdit(wallet, editOf(learned), () => {}), /how it trades now/)
  let retested = 0
  assert.equal(await past.keepEdit(wallet, mine, () => retested++), 'It practises your edit now.')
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
  assert.ok(said.some(s => s.startsWith('You edited my rules: Buy SOL on a dip in an uptrend') && s.endsWith('I’m ready when my practice and past prices both hold up.')), said.join(' | '))

  past.answerChange(wallet, 'back', () => retested++)
  assert.equal(takenOf(wallet), null)
  assert.deepEqual(coached(wallet, learned, 'practice').strategy.sides, ['long'])
})

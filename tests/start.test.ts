import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Start here: seven steps for a newcomer whose answers write the agent's starting strategy. Answers stay inside your
 * limits, the strategy follows them, and it's what the agent practises until your trades write one.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-start-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { cleanAnswers, cleanState, hasLessons, learnedLines, lessonsStrategy, lessonsWords, START_N } = await import('../lib/course/start')
const { rulesOf } = await import('../components/screens/rules/rules')
const { saveStart, startOf, startingFor } = await import('../lib/agent/start')

const SOL = [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }]

test('answers stay inside your limits, and anything else is dropped', () => {
  assert.deepEqual(cleanAnswers({ sides: ['short', 'up', 'long'], lev: 20, stopPct: 0.2, risk: 0.5, tool: 'zone', extra: 1 }), { sides: ['long', 'short'], lev: 5, stopPct: 0.05, risk: 0.02, tool: 'zone' })
  assert.deepEqual(cleanAnswers({ lev: 0, stopPct: 0.0001, risk: 0, tool: 'note' }), { lev: 1, stopPct: 0.005, risk: 0.0025 })
  assert.deepEqual(cleanAnswers('nope'), {})
  assert.deepEqual(cleanState({ step: 12, answers: { lev: 3 } }), { step: START_N, answers: { lev: 3 }, skipped: false })
  assert.equal(hasLessons({ sides: ['long'], lev: 3 }), false, 'the stop is needed too')
  assert.equal(hasLessons({ sides: ['long'], lev: 3, stopPct: 0.02 }), true)
})

test('your answers write its starting strategy, and say where it came from', () => {
  const a = { sides: ['long', 'short'] as ('long' | 'short')[], lev: 3, stopPct: 0.02, risk: 0.01, tool: 'level' as const }
  const s = lessonsStrategy(a, SOL)
  assert.deepEqual([s.sides, s.leverage, s.stopPct, s.targetPct, s.entry, s.withTrendOnly], [['long', 'short'], 3, 0.02, 0.04, 'level', true])
  assert.equal(s.marginPct, 0.167, '1% at a 2% stop at 3×')
  assert.equal(s.by, 'rules')
  assert.ok(s.lines!.every(l => l.from === 'from your lessons'))
  assert.deepEqual(
    learnedLines(a).map(l => l.text),
    ['Both ways, long and short.', '3× or less.', 'A stop on every trade, about 2% away, like yours.', 'At most 1% of the account at the stop.', 'Your levels first, then its own.'],
  )
  assert.equal(lessonsWords(a), 'both ways, 3×, a stop about 2% away, at most 1% of the account at the stop')
  // On its rules' page each thing is said once: as a setting, or as a rule of its own.
  const { settings, extras } = rulesOf(s, 'basics', { best: [], mistakes: [] }, [])
  assert.deepEqual(
    [...settings.map(x => x.said.join('').replace(/\u00a0/g, ' ').replace(/\u2060/g, '')), ...extras.map(x => x.text)],
    [
      'It goes long and short.',
      'It goes in at a level that has held.',
      'It goes only with the 1-hour trend.',
      'Its stop is 2% away.',
      'Its target is 4% away.',
      'It uses 3× at most.',
      'After a loss it waits an hour.',
      'SOL first, 3 trades a day at most.',
      'It loses 1% of the account or less at its stop.',
      'It trades at your own marks first.',
    ],
  )
  // A line drawn first joins the trend; a margin share stays inside its limits.
  assert.equal(lessonsStrategy({ tool: 'trend' }, SOL).entry, 'trend')
  assert.equal(lessonsStrategy({ lev: 1, stopPct: 0.005, risk: 0.02 }, SOL).marginPct, 0.2)
})

test('kept per wallet: answers merge, and it practises your lessons once there are enough, the basics before and if you skip', () => {
  const w = 'StartWallet1111111111111111111111111111111'
  assert.equal(startOf(w), null)
  assert.equal(startingFor(w, SOL).lessons, false)
  saveStart(w, { step: 1, skipped: false, answers: { sides: ['short'] } })
  saveStart(w, { step: 3, skipped: false, answers: { lev: 2, stopPct: 0.015 } })
  assert.deepEqual(startOf(w), { step: 3, skipped: false, answers: { sides: ['short'], lev: 2, stopPct: 0.015 } })
  const on = startingFor(w, SOL)
  assert.equal(on.lessons, true)
  assert.deepEqual([on.s.sides, on.s.leverage, on.s.stopPct], [['short'], 2, 0.015])
  saveStart(w, { step: 3, skipped: true, answers: {} })
  assert.equal(startingFor(w, SOL).lessons, false, 'skipped: the basics')
})

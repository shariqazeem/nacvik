import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readyOf, STATES } from '../lib/agent/ready'
import { PRACTICE_TO_READY, readinessOf, type PracticeTrade, type ReadinessIn } from '../lib/agent/readiness'

const inn = (over: Partial<ReadinessIn>): ReadinessIn => ({ strategy: false, yours: 0, need: 5, marks: 0, practice: [], open: 0, ...over })
const trades = (...pnl: number[]): PracticeTrade[] => pnl.map(p => ({ pnl: p, reason: p > 0 ? 'target' : 'stop' }))
const won = (n: number, pnl = 0.4) => trades(...Array.from({ length: n }, () => pnl))
const learning = (over: Partial<ReadinessIn>) => readyOf({ readiness: readinessOf(inn(over)), mode: 'off', stranger: false })

test('a visitor is learning: no checks, nothing counted, and the line says it reads your history first', () => {
  const r = readyOf({ readiness: readinessOf(inn({ strategy: true, yours: 9, need: 0, practice: won(12) })), mode: 'auto', stranger: true })
  assert.equal(r.state, 'learning')
  assert.equal(r.mode, 'Learning')
  assert.deepEqual(r.checks, [])
  assert.equal(r.count, '0 of 5 trades')
  assert.equal(r.next, 'Connect, and it reads your trading history first.')
})

test('learning: your trades count toward your strategy, and it says how many more in its own words', () => {
  const none = learning({})
  assert.equal(none.count, '0 of 5 trades')
  assert.match(none.next, /^I learn from your trades and the marks you draw\. I write your strategy after your first 5 trades\.$/)
  const two = learning({ yours: 2, need: 3, marks: 4 })
  assert.equal(two.count, '2 of 5 trades')
  assert.equal(two.next, 'I write your strategy after 3 more trades of yours.')
  assert.equal(two.checks[0].v, '2 of 5 trades')
  assert.equal(two.checks[0].s, 'and 4 marks you drew')
  assert.equal(learning({ yours: 4, need: 1 }).next, 'I write your strategy after 1 more trade of yours.')
})

test('with your strategy it practises: ten practice trades closed, counted in its line', () => {
  const r = learning({ strategy: true, yours: 6, need: 0, practice: won(3), open: 1 })
  assert.equal(r.state, 'learning')
  assert.equal(r.count, '3 of 10 practice trades')
  assert.equal(r.next, 'I’m practising your strategy: 7 more practice trades, then I’ll tell you if I’m ready.')
  const p = r.checks.find(c => c.key === 'practised')!
  assert.equal(p.ok, false)
  assert.equal(p.v, '3 of 10')
  assert.equal(p.s, 'practice money · 1 open now')
})

test('ready only when every check holds: its last ten at $0 or better after fees, none liquidated', () => {
  const ok = readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: trades(0.76, -0.48, 1.2, -0.7, 1.2, 0.92, -0.8, 1.1, 1.2, -0.34) }))
  assert.equal(ok.ready, true)
  assert.equal(ok.next, null)
  assert.deepEqual(ok.practice.recent, { n: 10, wins: 6, pnl: 4.06, liquidated: 0 })
  const r = readyOf({ readiness: ok, mode: 'off', stranger: false })
  assert.equal(r.state, 'ready')
  assert.equal(r.count, 'Ready to unlock')
  assert.equal(r.next, 'Unlock, and it trades your balance on its own, inside your limits.')
  assert.equal(r.done, r.total)
  // Down after fees: not yet, and it says by how much.
  const down = readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: won(10, -0.12) }))
  assert.equal(down.ready, false)
  assert.equal(down.next, 'Not yet: my last 10 practice trades are −$1.20 after fees. I keep practising.')
  assert.equal(readyOf({ readiness: down, mode: 'off', stranger: false }).count, 'Practice −$1.20')
  // Only the last ten count: an old loss doesn't hold it back for ever.
  assert.equal(readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: [...won(10, 0.2), ...won(5, -3)] })).ready, true)
})

test('a liquidation in its last ten keeps it learning, whatever the total', () => {
  const p = [...won(9, 2), { pnl: -0.3, reason: 'liquidated' }]
  const r = readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: p }))
  assert.equal(r.ready, false)
  assert.equal(r.next, 'Not yet: one of my last practice trades was liquidated. I keep practising.')
  assert.equal(r.checks.find(c => c.key === 'holds')!.s, 'a liquidation in its last trades')
})

test('past prices count once tested: a failed test holds it back, too few trades to judge does not', () => {
  const base = { strategy: true, yours: 5, need: 0, practice: won(10) }
  assert.equal(readinessOf(inn(base)).checks.length, 3)
  const untested = readinessOf(inn({ ...base, past: null }))
  assert.equal(untested.ready, false)
  assert.equal(untested.checks[3].v, 'testing now')
  assert.equal(untested.next, 'Almost: I’m testing my rules on the last 30 days of prices.')
  const failed = readinessOf(inn({ ...base, past: null, pastNote: 'failed' }))
  assert.equal(failed.checks[3].v, 'couldn’t test')
  assert.equal(failed.next, 'Not yet: I couldn’t test my rules on past prices. I’ll try again.')
  assert.equal(readinessOf(inn({ ...base, strategy: false, past: null })).checks[3].v, 'not tested yet')
  const past = { days: 30, wins: 2, worstDay: -1, markets: ['SOL'], from: 0, to: 0 }
  assert.equal(readinessOf(inn({ ...base, past: { ...past, trades: 3, pnl: -2 } })).ready, true)
  assert.equal(readinessOf(inn({ ...base, past: { ...past, trades: 3, pnl: -2 } })).checks[3].s, 'too few in 30 days to judge')
  const lost = readinessOf(inn({ ...base, past: { ...past, trades: 12, pnl: -2.5 } }))
  assert.equal(lost.ready, false)
  assert.equal(lost.next, 'Not yet: on the last 30 days of prices my rules made −$2.50 after fees. I keep practising and look for a change that holds up, and your next trades rewrite my rules.')
  assert.equal(lost.checks[3].s, '12 trades · 2 won · last 30 days')
  assert.equal(readinessOf(inn({ ...base, past: { ...past, trades: 12, pnl: 0.8 } })).ready, true)
})

test('a strategy passed on to you shows whose it is', () => {
  const r = readinessOf(inn({ strategy: true, yours: 0, need: 0, practice: won(2), from: { name: 'maya', trades: 31 } }))
  assert.equal(r.checks[0].ok, true)
  assert.deepEqual([r.checks[0].text, r.checks[0].v], ['Learned maya’s strategy', '31 trades'])
  assert.equal(r.checks[0].s, 'passed on to you')
})

test('unlocked is trading, asking first included; taken back, it is ready or learning again on its evidence', () => {
  const rd = readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: won(10) }))
  const auto = readyOf({ readiness: rd, mode: 'auto', stranger: false })
  assert.equal(auto.state, 'trading')
  assert.equal(auto.asks, false)
  assert.equal(auto.count, 'Inside your limits')
  assert.equal(auto.next, 'One tap takes it back.')
  const ask = readyOf({ readiness: rd, mode: 'ask', stranger: false })
  assert.equal(ask.state, 'trading')
  assert.equal(ask.asks, true)
  assert.equal(ask.verb, 'It asks you before each real trade.')
  assert.equal(readyOf({ readiness: rd, mode: 'off', stranger: false }).state, 'ready')
  const worse = readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: won(10, -0.1) }))
  assert.equal(readyOf({ readiness: worse, mode: 'off', stranger: false }).state, 'learning')
})

test('its words never promise, never score, and never use the old steps', () => {
  const cases: Partial<ReadinessIn>[] = [
    {},
    { yours: 3, need: 2, marks: 1 },
    { strategy: true, yours: 5, need: 0, practice: won(4), open: 2 },
    { strategy: true, yours: 5, need: 0, practice: won(10, -0.2) },
    { strategy: true, yours: 5, need: 0, practice: won(PRACTICE_TO_READY) },
    { strategy: true, yours: 5, need: 0, practice: won(10), past: null },
  ]
  for (const c of cases)
    for (const mode of ['off', 'ask', 'auto'] as const) {
      const rd = readinessOf(inn(c))
      const r = readyOf({ readiness: rd, mode, stranger: false })
      assert.ok(STATES.includes(r.mode))
      const words = [r.count, r.next, r.verb, rd.next ?? '', ...rd.checks.flatMap(k => [k.text, k.v, k.s ?? ''])]
      for (const w of words) {
        assert.doesNotMatch(w, /%|\bscore\b|\bXP\b|thirteen|graduat|guarantee|will make|profit/i)
        assert.doesNotMatch(w, /Shadow mode|Supervised|On its own/)
      }
    }
})

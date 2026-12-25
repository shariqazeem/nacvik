import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readyOf, STATES } from '../lib/agent/ready'
import { LUCK_ODDS, luckOf, PRACTICE_TO_READY, readinessOf, type PracticeTrade, type Readiness, type ReadinessIn } from '../lib/agent/readiness'

const inn = (over: Partial<ReadinessIn>): ReadinessIn => ({ strategy: false, yours: 0, need: 5, marks: 0, practice: [], open: 0, ...over })
// Each risked $0.20 when it went in, so a $0.40 win is twice what it risked.
const trades = (...pnl: number[]): PracticeTrade[] => pnl.map(p => ({ pnl: p, reason: p > 0 ? 'target' : 'stop', risk: 0.2 }))
const won = (n: number, pnl = 0.4) => trades(...Array.from({ length: n }, () => pnl))
/** Where an agent like this is while nobody has unlocked it. */
const stateOf = (r: Readiness, mode: 'off' | 'ask' | 'auto' = 'off') => readyOf({ readiness: r, mode, stranger: false })

test('a visitor’s agent is learning, whatever the record behind the page', () => {
  const r = readyOf({ readiness: readinessOf(inn({ strategy: true, yours: 9, need: 0, practice: won(12) })), mode: 'auto', stranger: true })
  assert.deepEqual(r, { state: 'learning', mode: 'Learning', asks: false })
})

test('learning: your trades count toward your strategy, and it says how many more in its own words', () => {
  const none = readinessOf(inn({}))
  assert.equal(none.checks[0].v, '0 of 5 trades')
  assert.match(none.next!, /^I learn from your trades and the marks you draw\. I write your strategy after your first 5 trades, or give me one in your own words\.$/)
  const two = readinessOf(inn({ yours: 2, need: 3, marks: 4 }))
  assert.equal(two.next, 'I write your strategy after 3 more trades of yours, or give me one in your own words.')
  assert.equal(two.checks[0].v, '2 of 5 trades')
  assert.equal(two.checks[0].s, 'and 4 marks you drew')
  assert.equal(readinessOf(inn({ yours: 4, need: 1 })).next, 'I write your strategy after 1 more trade of yours, or give me one in your own words.')
})

test('with your strategy it practises: ten practice trades closed, counted in its line', () => {
  const r = readinessOf(inn({ strategy: true, yours: 6, need: 0, practice: won(3), open: 1 }))
  assert.equal(stateOf(r).state, 'learning')
  assert.equal(r.next, 'I’m practising your strategy: 7 more practice trades, then I’ll tell you if I’m ready.')
  const p = r.checks.find(c => c.key === 'practised')!
  assert.equal(p.ok, false)
  assert.equal(p.v, '3 of 10')
  assert.equal(p.s, 'practice money · 1 open now')
})

test('ready only when its practice beats luck: luck alone takes it that far at most 1 time in 20', () => {
  // Ten wins of twice what each risked: luck alone gets that far far less often than 1 time in 20.
  const ok = readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: won(10) }))
  assert.equal(ok.ready, true)
  assert.equal(ok.next, null)
  assert.ok(ok.luck.pot >= LUCK_ODDS)
  assert.equal(ok.luck.counted, 10)
  const holds = ok.checks.find(c => c.key === 'holds')!
  assert.deepEqual([holds.short, holds.text, holds.s], ['Beats luck', 'Practice beats luck', 'luck alone gets this far at most 1 time in 79 · ready at 1 in 20'])
  assert.match(holds.sv, /^1 in \d+$/)
  assert.deepEqual(stateOf(ok), { state: 'ready', mode: 'Ready', asks: false })
  assert.ok(ok.checks.every(c => c.ok))
  // What the old rule called ready (its last ten at $0 or better: six won, +$4.06, each risking $0.50) is luck's level.
  const old = readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: trades(0.76, -0.48, 1.2, -0.7, 1.2, 0.92, -0.8, 1.1, 1.2, -0.34).map(t => ({ ...t, risk: 0.5 })) }))
  assert.equal(old.ready, false)
  assert.equal(old.practice.recent.pnl, 4.06)
  assert.equal(old.next, 'Not yet: luck alone could take my practice this far 1 time in 2. I’m ready at 1 in 20. I keep practising.')
  // Down after fees: it hasn't beaten luck at all.
  const down = readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: won(10, -0.12) }))
  assert.equal(down.next, 'Not yet: my practice hasn’t beaten luck. I’m ready when luck alone would get this far at most 1 time in 20. I keep practising.')
  // On its way: it says how far luck alone would get, and where ready is.
  const half = readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: [...won(5), ...won(5, -0.1)] }))
  assert.equal(half.ready, false)
  assert.match(half.next!, /^Not yet: luck alone could take my practice this far 1 time in \d+\. I’m ready at 1 in 20\. I keep practising\.$/)
  // Every trade counts, not only the last ten: losses before a good run stay in the bet, so luck can't wait them out.
  assert.equal(readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: [...won(10, 0.2), ...won(5, -0.4)] })).ready, false)
  // A trade with nothing to measure what it risked isn't bet on.
  assert.equal(luckOf([{ pnl: 5, reason: 'target' }, { pnl: 5, reason: 'target', risk: 0 }]).counted, 0)
})

test('luck alone reaches ready at most 1 time in 20, checked after every trade', () => {
  // Coin flips with no edge at all, no fees either: win or lose what was risked, half the time each. Checked after
  // every trade for 200 trades, as the engine checks it all day.
  let seed = 7
  const rand = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296)
  const runs = 1500
  let ever = 0
  for (let k = 0; k < runs; k++) {
    const p: PracticeTrade[] = []
    for (let n = 0; n < 200; n++) {
      p.unshift({ pnl: rand() < 0.5 ? 1 : -1, reason: 'stop', risk: 1 })
      if (luckOf(p).pot >= LUCK_ODDS) {
        ever++
        break
      }
    }
  }
  assert.ok(ever / runs <= 1 / LUCK_ODDS, `${ever} of ${runs} coin flips reached ready`)
  assert.ok(ever > 0, 'the test can see luck at all')
})

test('trades open together share the bet: what is riding on one can’t be bet on another', () => {
  // Five longs open at once and closed at once, each a win of twice what it risked: one lucky morning, not five.
  const five = (gap: number): PracticeTrade[] => Array.from({ length: 5 }, (_, i) => ({ pnl: 2, reason: 'target', risk: 1, at: 1000 + i * gap, closed: 1000 + i * gap + 500 })).reverse()
  const apart = luckOf(five(600)).pot
  const together = luckOf(five(1)).pot
  assert.ok(together < apart, `${together} together, ${apart} one after another`)
  // One after another it is the same bet as when no times are kept.
  assert.ok(Math.abs(apart - luckOf(five(600).map(({ pnl, reason, risk }) => ({ pnl, reason, risk }))).pot) < 1e-9)
  // The pot never goes below 0, even when every trade of a full house gaps through its stop.
  const crash: PracticeTrade[] = Array.from({ length: 40 }, (_, i) => ({ pnl: -5, reason: 'stop', risk: 1, at: 1000 + i, closed: 5000 }))
  assert.ok(luckOf(crash).pot > 0)
  // An open trade counts as lost until it closes, so opening one can only lower the pot, and closing it gives it back.
  const before = luckOf(five(600)).pot
  const riding = luckOf(five(600), [9000]).pot
  assert.ok(riding < before)
  assert.ok(luckOf([{ pnl: 0, reason: 'manual', risk: 1, at: 9000, closed: 9100 }, ...five(600)]).pot > riding)
  const c = readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: five(600), open: 1, opens: [9000] })).checks.find(x => x.key === 'holds')!
  assert.match(c.s ?? '', /open trades count as lost until they close$/)
})

test('its climb is the same bet, step by step: where it stood after each practice trade closed', () => {
  const results = [2, -1, 2, 2, -1, 0.5]
  const trades = (gap: number, open = 500): PracticeTrade[] => results.map((pnl, i) => ({ id: 100 + i, pnl, reason: 'target', risk: 1, at: 1000 + i * gap, closed: 1000 + i * gap + open })).reverse()
  const { steps, pot } = luckOf(trades(600))
  assert.deepEqual(steps.map(s => s.id), [100, 101, 102, 103, 104, 105], 'oldest first')
  assert.equal(steps.at(-1)!.pot, pot)
  // Each step is what the whole rule said on the day, with only the trades that had closed by then.
  steps.forEach((s, k) => assert.ok(Math.abs(s.pot - luckOf(trades(600).slice(results.length - 1 - k)).pot) < 1e-9))
  // Trades open together: the picture still goes up on a win and down on a loss, and the last step has nothing riding.
  const over = luckOf(trades(100))
  over.steps.forEach((s, k) => assert.equal(Math.sign(s.pot - (over.steps[k - 1]?.pot ?? 1)), Math.sign(results[k])))
  assert.equal(over.steps.at(-1)!.pot, over.pot)
  // With enough won and the rest still riding, the rule isn't met: the step waits just under the mark until it is.
  const won = Array.from({ length: 24 }, (_, i): PracticeTrade => ({ id: i, pnl: 2, reason: 'target', risk: 1, at: 1000 + i * 600, closed: 1500 + i * 600 }))
  const riding = Array.from({ length: 30 }, (_, i): PracticeTrade => ({ id: 100 + i, pnl: 0, reason: 'manual', risk: 1, at: 900 + i, closed: 90_000 + i }))
  const wait = luckOf([...riding].reverse().concat([...won].reverse()))
  const alone = luckOf([...won].reverse())
  assert.ok(alone.steps.some(s => s.pot >= 20))
  const strict = won.map((_, k) => luckOf([...won.slice(0, k + 1)].reverse(), riding.map(r => r.at!)).pot)
  wait.steps.slice(0, won.length).forEach((s, k) => assert.equal(s.pot >= 20, strict[k] >= 20, `step ${k}`))
  // A trade it can't bet on is no step.
  assert.equal(luckOf([{ id: 9, pnl: 5, reason: 'target', risk: 0 }]).steps.length, 0)
})

test('pairs that move as one can’t make luck look like skill: at most 1 time in 20, checked at every close', () => {
  // Eight pairs, always long, opened together and closed together: a coin decides the whole house at once.
  let seed = 11
  const rand = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296)
  const runs = 400
  let ever = 0
  let before = 0
  for (let k = 0; k < runs; k++) {
    const p: PracticeTrade[] = []
    let hit = false
    let hitBefore = false
    for (let day = 0; day < 40 && !(hit && hitBefore); day++) {
      const up = rand() < 0.5
      for (let i = 0; i < 8; i++) p.unshift({ pnl: up ? 1 : -1, reason: 'stop', risk: 1, at: day * 1000 + i, closed: day * 1000 + 900 })
      hit ||= luckOf(p).pot >= LUCK_ODDS
      hitBefore ||= luckOf(p.map(({ pnl, reason, risk }) => ({ pnl, reason, risk }))).pot >= LUCK_ODDS
    }
    if (hit) ever++
    if (hitBefore) before++
  }
  assert.ok(ever / runs <= 1 / LUCK_ODDS, `${ever} of ${runs} reached ready`)
  assert.ok(before / runs > 1 / LUCK_ODDS, `counted one after another, ${before} of ${runs} would have`)
})

test('a liquidation in its last 30 keeps it learning, whatever the total', () => {
  const p = [...won(29, 2), { pnl: -0.3, reason: 'liquidated', risk: 0.2 }]
  const r = readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: p }))
  assert.equal(r.ready, false)
  assert.equal(r.next, 'Not yet: one of my last 30 practice trades was liquidated. I keep practising.')
  assert.equal(r.checks.find(c => c.key === 'holds')!.s, 'a liquidation in its last 30 practice trades')
  assert.equal(r.checks.find(c => c.key === 'holds')!.v, 'a liquidation')
  // Thirty trades later it no longer holds it back on its own.
  assert.equal(readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: [...won(30, 2), { pnl: -0.3, reason: 'liquidated', risk: 0.2 }] })).ready, true)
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
  assert.deepEqual(stateOf(rd, 'auto'), { state: 'trading', mode: 'Trading', asks: false })
  assert.deepEqual(stateOf(rd, 'ask'), { state: 'trading', mode: 'Trading', asks: true })
  assert.equal(stateOf(rd).state, 'ready')
  const worse = readinessOf(inn({ strategy: true, yours: 5, need: 0, practice: won(10, -0.1) }))
  assert.equal(stateOf(worse).state, 'learning')
  assert.equal(stateOf(worse, 'auto').state, 'trading', 'only you take it back')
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
  for (const c of cases) {
    const rd = readinessOf(inn(c))
    for (const mode of ['off', 'ask', 'auto'] as const) assert.ok(STATES.includes(stateOf(rd, mode).mode))
    for (const w of [rd.next ?? '', ...rd.checks.flatMap(k => [k.text, k.v, k.s ?? ''])]) {
      assert.doesNotMatch(w, /%|\bscore\b|\bXP\b|thirteen|graduat|guarantee|will make|profit/i)
      assert.doesNotMatch(w, /Shadow mode|Supervised|On its own/)
    }
  }
})

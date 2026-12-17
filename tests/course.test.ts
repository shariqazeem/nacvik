import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cents, courseLine, debriefOf, habitOf, lessonShort, numbered, offerOf, signedCents, usualLeverage, type DebriefTrade } from '../lib/course/debrief'
import { insideOutside, keptCount, keptRule, ruleText, sourceWords, type PlayRule } from '../lib/course/rules'

const T0 = 1_800_000_000
let id = 1
/** A closed $20 long SOL at 3× with a 2% stop, an hour long, opened `at`. */
function trade(o: Partial<DebriefTrade> & { at?: number } = {}): DebriefTrade {
  const at = o.at ?? T0
  return {
    id: id++,
    symbol: 'SOL',
    side: 'long',
    leverage: 3,
    margin: 20,
    size: 60,
    entry: 100,
    exit: 99,
    stop: 98,
    target: null,
    pnl: -0.65,
    fees: 0.048,
    opened_at: at,
    closed_at: at + 3600,
    reason: 'manual',
    context: { trend: 'up', support: 98.5, resistance: 103, withTrend: true, chased: false, atLevel: false, sinceLastMin: null, lastResult: null, move1h: 0.004, stopPct: 0.02 },
    ...o,
  }
}
const base = { earlier: [], all: [], rules: [] as PlayRule[] }

test('the course: five trades, five basics, named before each one', () => {
  assert.equal(courseLine(0), 'Trade 1 of 5. This one is about the stop.')
  assert.equal(courseLine(1), 'Trade 2 of 5. This one is about leverage.')
  assert.equal(courseLine(4), 'Trade 5 of 5. This one is about the exit.')
  assert.equal(courseLine(5), null)
})

test('lesson 1 is the stop, on the trade’s own worst case, and offers a rule', () => {
  const d = debriefOf(trade(), { ...base, n: 1 })
  assert.equal(d.label, 'Lesson 1 of 5 · The stop')
  // $60 with a 2% stop, half a percent of slippage and both fees: the ticket’s own worst case.
  assert.equal(d.you, 'The most this trade could lose was $1.55. You chose that number before you opened.')
  assert.equal(d.agent, 'I set my stop before I open, and I leave it there.')
  assert.equal(d.state, 'new')
  assert.deepEqual(d.rule, { key: 'stop-max', value: 0.02, text: 'A stop no wider than 2%.' })
})

test('a stop that closes past the entry kept a gain, and the lesson says so instead of calling it a loss', () => {
  const won = trade({ stop: 101, exit: 101, reason: 'stop', pnl: 0.55 })
  assert.equal(debriefOf(won, { n: 1, ...base, all: [won] }).you, 'Your stop closed it at +$0.55. It sat past your entry, so it kept a gain.')
  const lost = trade({ exit: 98, reason: 'stop', pnl: -1.25 })
  assert.match(debriefOf(lost, { n: 1, ...base, all: [lost] }).you, /^Your stop closed it at −\$1\.25, inside the \$[\d.]+ you chose before you opened\.$/)
})

test('lessons 2 and 3: leverage and cost, in the trade’s dollars', () => {
  const lev = debriefOf(trade({ exit: 99.2, pnl: -0.53 }), { ...base, n: 2 })
  assert.equal(lev.label, 'Lesson 2 of 5 · Leverage')
  assert.equal(lev.you, 'At 3×, SOL moved 0.8% and your $20 moved 2.4%: −$0.48 before fees.')
  const cost = debriefOf(trade(), { ...base, n: 3 })
  assert.equal(cost.you, '$0.048 in fees on $60 of SOL. SOL had to rise 0.08% before you made anything.')
  assert.equal(cost.rule.text, 'A take profit worth 5× the fees.')
})

test('a habit overrides the course: a trade six minutes after a loss is about that', () => {
  const t = trade({ context: { trend: 'up', withTrend: true, lastResult: 'loss', sinceLastMin: 6, chased: false, atLevel: false } })
  assert.equal(habitOf(t, null), 'after-loss')
  const d = debriefOf(t, { ...base, n: 2 })
  assert.equal(d.label, 'Habit · After a loss')
  assert.equal(d.you, 'You opened 6 minutes after a loss. This one cost $0.65.')
  assert.equal(d.agent, 'I wait an hour after a loss.')
  assert.equal(d.rule.text, 'After a loss, wait an hour.')
})

test('chasing: the run in the trade’s direction, and a rule rounded down to the half percent', () => {
  const t = trade({ pnl: -1.25, context: { trend: 'up', withTrend: true, chased: true, atLevel: false, move1h: 0.025 } })
  const d = debriefOf(t, { ...base, n: 9 })
  assert.equal(d.you, 'You opened 2.5% into a run. That entry cost $1.25.')
  assert.equal(d.agent, 'I skip a market that just ran 2.5% in an hour.')
  assert.equal(d.rule.key, 'chase')
  assert.equal(d.rule.value, 0.025)
})

test('a rule you made comes back: kept, then broken, each with its count', () => {
  const rule: PlayRule = { key: 'wait-after-loss', text: ruleText('wait-after-loss', 60), value: 60, source: 'lesson', fromTrade: 3, tradeId: 3, at: T0, active: true }
  const waited = trade({ at: T0 + 100, context: { trend: 'up', withTrend: true, lastResult: 'loss', sinceLastMin: 75 } })
  const jumped = trade({ at: T0 + 200, pnl: -0.41, context: { trend: 'up', withTrend: true, lastResult: 'loss', sinceLastMin: 6 } })
  const all = [waited, jumped]
  assert.equal(keptRule('wait-after-loss', 60, waited), true)
  assert.equal(keptRule('wait-after-loss', 60, jumped), false)
  assert.deepEqual(keptCount(rule, all), { kept: 1, of: 2 })
  // Waiting at the ticket counts as keeping it.
  assert.deepEqual(keptCount(rule, all, 2), { kept: 3, of: 4 })
  const broken = debriefOf(jumped, { n: 8, earlier: [waited], all, rules: [rule] })
  assert.equal(broken.state, 'broken')
  assert.equal(broken.stateLine, 'You broke your rule: after a loss, wait an hour. It cost $0.41. Broken 1 of 2.')
  const kept = debriefOf(waited, { n: 7, earlier: [], all, rules: [rule], waits: { 'wait-after-loss': 2 } })
  // The habit isn’t there (it waited 75 minutes), so the lesson is the move; the rule it kept still has its line when it is that lesson’s.
  assert.notEqual(kept.state, 'broken')
})

test('a broken rule decides before anything else, and a rule made later never judges an older trade', () => {
  const lev: PlayRule = { key: 'leverage', text: '3× at most.', value: 3, source: 'lesson', fromTrade: 2, tradeId: 2, at: T0 + 50, active: true }
  const older = trade({ at: T0, leverage: 5, size: 100 })
  const newer = trade({ at: T0 + 100, leverage: 5, size: 100 })
  const a = debriefOf(newer, { n: 12, earlier: [], all: [older, newer], rules: [lev] })
  assert.equal(a.label, 'Habit · Leverage')
  assert.equal(a.state, 'broken')
  const b = debriefOf(older, { n: 11, earlier: [], all: [older, newer], rules: [lev] })
  assert.notEqual(b.state, 'broken')
})

test('your usual leverage is the middle of your earlier trades, once there are three', () => {
  assert.equal(usualLeverage([{ leverage: 3 }, { leverage: 2 }]), null)
  assert.equal(usualLeverage([{ leverage: 3 }, { leverage: 2 }, { leverage: 3 }, { leverage: 10 }]), 3)
  const t = trade({ leverage: 5 })
  assert.equal(habitOf(t, 3), 'leverage')
  assert.equal(habitOf(trade({ leverage: 10 }), null), 'leverage')
})

test('inside your rules and outside them, priced; and where each rule came from', () => {
  const rules: PlayRule[] = [{ key: 'trend', text: 'Trade with the 1-hour trend.', source: 'lesson', fromTrade: 3, at: 0, active: true }]
  const withIt = trade({ pnl: 0.3, context: { withTrend: true, trend: 'up' } })
  const against = trade({ pnl: -1.1, context: { withTrend: false, trend: 'down' } })
  const io = insideOutside(rules, [withIt, against])!
  assert.deepEqual(io.inside, { n: 1, pnl: 0.3 })
  assert.deepEqual(io.outside, { n: 1, pnl: -1.1 })
  assert.equal(sourceWords({ source: 'lesson', fromTrade: 3 }), 'from trade 3')
  assert.equal(sourceWords({ source: 'correction' }), 'from you')
  assert.equal(sourceWords({ source: 'trades' }), 'from your trades')
})

test('trades are numbered from your first', () => {
  const a = trade({ at: T0 + 10 })
  const b = trade({ at: T0 })
  const n = numbered([a, b])
  assert.equal(n[0].t, b)
  assert.equal(n[1].n, 2)
})

test('the tuition cap: five times your per-trade limit, at their stops', async () => {
  const { tuitionLine } = await import('../lib/course/debrief')
  assert.equal(tuitionLine(25, 0.02, 0), 'Your first five trades are the course. With your limits they can lose at most $2.50 at their stops.')
  assert.equal(tuitionLine(0, 0.02, 0, 25), 'Your first five trades are the course. With your limits on $25 they can lose at most $2.50 at their stops.')
  assert.equal(tuitionLine(40, 0.02, 3), 'Two trades left in the course. With your limits they can lose at most $1.60 at their stops.')
  assert.equal(tuitionLine(25, 0.02, 5), null)
})

test('a trade’s own result reads as its result card shows it: to the cent, three places under a cent', () => {
  assert.equal(signedCents(-0.037), '−$0.04')
  assert.equal(cents(-0.037), '$0.04')
  assert.equal(signedCents(0.016), '+$0.02')
  assert.equal(signedCents(-0.375), '−$0.37')
  assert.equal(signedCents(-0.008), '−$0.008')
  assert.equal(cents(-0.005), '$0.005')
  assert.equal(signedCents(-0.0003), '$0.00')
  assert.equal(cents(0.12), '$0.12')
})

test('each of the five in one line, with the figure it puts on the trade’s chart', () => {
  const t = trade()
  assert.deepEqual(lessonShort(1, t), { name: 'The stop', line: 'Your stop set the most this trade could lose.', tag: { price: 98, text: 'Stop $98.00 · −$1.55 at most', tone: 'down', at: 'line' } })
  const lev = lessonShort(2, t)!
  assert.equal(lev.line, 'At 3×, liquidation was 33% away.')
  assert.equal(lev.tag?.text, 'Liquidation $66.67 · −33%')
  assert.equal(lessonShort(3, t)!.line, 'This trade paid $0.05 to open and close.')
  assert.equal(lessonShort(4, t)!.line, 'You went in 1.5% from the nearest level.')
  assert.equal(lessonShort(4, t)!.tag?.text, 'level $98.50')
  assert.equal(lessonShort(5, t)!.line, 'You lost 42% of what you risked.')
  assert.equal(lessonShort(5, trade({ exit: 104, pnl: 2.48 }))!.line, 'You closed at 1.6 times what you risked.')
  assert.equal(lessonShort(1, trade({ stop: null }))!.line, 'No stop on this one, so all $20 was at risk.')
  assert.equal(lessonShort(6, t), null)
  // One line each: short enough to read at a glance.
  for (let n = 1; n <= 5; n++) assert.ok(lessonShort(n, t)!.line.split(' ').length <= 12)
})

test('the rule a lesson offers, said about the agent in one line', () => {
  assert.equal(offerOf('Next time I’ll measure your stop against the nearest level before you place it.'), 'Next time, it measures your stop against the nearest level.')
  assert.equal(offerOf('Next time I’ll check the 1-hour trend before you place it.'), 'Next time, it checks the 1-hour trend.')
  assert.equal(offerOf('Next time I’ll show where your leverage liquidates you before you place it.'), 'Next time, it shows where your leverage liquidates you.')
  assert.equal(offerOf('Next time I’ll measure your stop against the level before you place it, so it doesn’t need moving.'), 'Next time, it measures your stop against the level, so it doesn’t need moving.')
  // Every lesson the course and the habits can give turns into the short form.
  for (let n = 1; n <= 5; n++) assert.match(offerOf(debriefOf(trade(), { ...base, n }).next), /^Next time, it [a-z]+s /)
})

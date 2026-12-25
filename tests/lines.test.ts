import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Rule, Strategy } from '../lib/agent/learn'
import { rewritten, stillTrue, type Step } from '../lib/agent/lines'

/**
 * Its sentences stay true (lib/agent/lines.ts). Your rules and your edits move the numbers it trades by, and whatever was
 * written about them before is said again from those numbers, whoever wrote it. What nothing moved stands as it was.
 */

const N: Omit<Strategy, 'rules' | 'lines'> = { markets: [{ id: 'pac-SOL', symbol: 'SOL', maxLeverage: 20 }], sides: ['short'], withTrendOnly: true, entry: 'level', maxMove1h: 0.03, leverage: 3, marginPct: 0.1, stopPct: 0.015, targetPct: 0.023, cooldownMin: 60, maxPerDay: 6 }
/** As plain arithmetic writes it (lib/agent/learn.ts). */
const ARITHMETIC: Strategy = {
  ...N,
  rules: ['Only goes short.', 'Every trade gets a stop loss 1.5% away and a take profit 2.3% away.'],
  lines: [
    { key: 'sides', text: 'Short only.', why: '6 longs lost $9.22.', impact: -9.22 },
    { key: 'trend', text: 'Trade with the 1-hour trend.', impact: -8.37 },
    { key: 'take', text: 'Take the profit at 2.3%.' },
    { key: 'wait', text: 'After a loss, wait an hour.' },
    { key: 'stop', text: 'Always set a stop loss, about 1.5% away.' },
    { key: 'leverage', text: '3× or less.' },
    { key: 'entry', text: 'Short rallies into a level that turned price down before.' },
    { key: 'where', text: 'SOL first. 6 trades a day at most.' },
    { key: 'stop-hold', text: 'Never move a stop further away.' },
  ],
}
/** As Claude writes it: free words, several settings in one sentence. */
const CLAUDE: Strategy = {
  ...N,
  sides: ['long'],
  by: 'claude',
  headline: 'Buy SOL dips into support, with the trend.',
  rules: ['Buy SOL near support while the 1-hour trend is up.'],
  lines: [
    { key: 'mind-0', text: 'Buy SOL near support while the 1-hour trend is up.', trades: [3, 5] },
    { key: 'mind-1', text: 'Stop about 1.5% under the level; never widen it.' },
    { key: 'mind-2', text: 'Never chase a candle that already ran 3%.' },
    { key: 'mind-3', text: 'After a loss, sit out an hour.' },
  ],
}
const after = (s: Strategy, change: Partial<Strategy>, by: Step['by'] = 'edit') => rewritten(s, [{ to: { ...s, ...change }, by }])
const texts = (r: { lines?: Rule[] }) => r.lines!.map(l => l.text)

test('nothing moved: every sentence stands as it was written', () => {
  for (const s of [ARITHMETIC, CLAUDE]) assert.deepEqual(after(s, {}), { lines: s.lines, rules: s.rules, headline: s.headline })
  // Moved and put back is nothing moved.
  assert.deepEqual(rewritten(ARITHMETIC, [{ to: { ...ARITHMETIC, stopPct: 0.03 }, by: 'rule' }, { to: ARITHMETIC, by: 'edit' }]).lines, ARITHMETIC.lines)
})

test('a stop you moved is said from its number, and says whose it is; your habits and the rest stand', () => {
  const r = after(ARITHMETIC, { stopPct: 0.03 })
  assert.deepEqual(r.lines![0], { key: 'stop', text: 'Stop 3% away, on every trade.', from: 'from your edit' })
  assert.deepEqual(texts(r).slice(1), ARITHMETIC.lines!.filter(l => l.key !== 'stop').map(l => l.text))
  assert.ok(texts(r).includes('Never move a stop further away.'), 'a habit of yours is no setting')
  assert.deepEqual(r.rules, texts(r), 'and the long sentences aren’t left behind')

  // Claude put the old number and "never widen it" in one sentence.
  const c = after(CLAUDE, { stopPct: 0.03 })
  assert.ok(!texts(c).some(x => /1\.5%/.test(x)), texts(c).join(' | '))
  assert.equal(c.lines![0].text, 'Stop 3% away, on every trade.')
  assert.equal(c.headline, CLAUDE.headline, 'its headline is about how it goes in')
})

test('another way in: the sentence on the old one goes, and what else it said is said again', () => {
  const r = after(ARITHMETIC, { entry: 'breakout' })
  assert.deepEqual(r.lines![0], { key: 'entry', text: 'Short when it closes below its 12-hour low.', from: 'from your edit' })
  assert.ok(texts(r).includes('Trade with the 1-hour trend.') && !texts(r).some(x => /level/.test(x)))

  const c = after(CLAUDE, { entry: 'breakout' })
  assert.deepEqual(c.lines, [
    { key: 'entry', text: 'Buy when it closes above its 12-hour high.', from: 'from your edit' },
    // Neither of these moved: they stood in a sentence about the level.
    { key: 'trend', text: 'Only with the 1-hour trend.' },
    { key: 'stop', text: 'Stop 1.5% away, on every trade.' },
    CLAUDE.lines![2],
    CLAUDE.lines![3],
  ])
  assert.equal(c.headline, undefined)
})

test('a side more: “Short only” goes, wherever it was said', () => {
  const s = { ...ARITHMETIC, lines: ARITHMETIC.lines!.map(l => (l.key === 'where' ? { ...l, text: 'SOL first, short only. 6 trades a day at most.' } : l)) }
  const r = after(s, { sides: ['long', 'short'] })
  assert.equal(r.lines![0].text, 'Buy at a level it has held, and short at a level it has turned down from.')
  assert.ok(texts(r).includes('SOL first. 6 trades a day at most.'))
  assert.ok(!texts(r).some(x => /\bonly\b.*\bshort|short only/i.test(x)), texts(r).join(' | '))
})

test('your own rules: the trend, the leverage, the wait and the chase, each said as yours', () => {
  const [trend, leverage, wait] = [after(ARITHMETIC, { withTrendOnly: false }, 'rule'), after(ARITHMETIC, { leverage: 2 }, 'rule'), after(ARITHMETIC, { cooldownMin: 120 }, 'rule')].map(r => r.lines![0])
  assert.deepEqual([trend.text, leverage.text, wait.text], ['With or against the 1-hour trend.', '2× leverage.', 'After a loss, wait 120 minutes.'])
  assert.ok([trend, leverage, wait].every(l => l.from === 'from your own rule'))

  // "Never chase a big move" is about the move, not about how it goes in.
  const chase: Strategy = { ...ARITHMETIC, entry: 'trend', lines: [{ key: 'entry', text: 'Never chase a big move.' }, ...ARITHMETIC.lines!.filter(l => l.key !== 'entry')] }
  assert.ok(texts(after(chase, { entry: 'breakout' })).includes('Never chase a big move.'))
  const yours = after(chase, { maxMove1h: 0.02 }, 'rule')
  assert.equal(yours.lines![0].text, 'Skip a pair that already moved 2% that way in the last hour.')
  assert.ok(!texts(yours).includes('Never chase a big move.'))
})

test('several laid over it: each says who moved it last', () => {
  const r = rewritten(ARITHMETIC, [
    { to: { ...ARITHMETIC, stopPct: 0.01, leverage: 2 }, by: 'rule' },
    { to: { ...ARITHMETIC, stopPct: 0.03, leverage: 2 }, by: 'edit' },
    { to: { ...ARITHMETIC, stopPct: 0.03, leverage: 2 }, by: 'rule' },
  ])
  assert.deepEqual(r.lines!.slice(0, 2).map(l => [l.text, l.from]), [['Stop 3% away, on every trade.', 'from your edit'], ['2× leverage.', 'from your own rule']])
})

test('what’s still true of the sentences it was given', () => {
  assert.deepEqual(stillTrue(CLAUDE, { ...CLAUDE, stopPct: 0.03 }).map(l => l.key), ['mind-0', 'mind-2', 'mind-3'])
  assert.deepEqual(stillTrue(CLAUDE, CLAUDE), CLAUDE.lines)
})

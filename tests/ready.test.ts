import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readyOf, MODES } from '../lib/agent/ready'
import type { Gates } from '../lib/agent/gates'

const gates = (over: Partial<Gates>): Gates => ({ strategy: false, need: 5, calls: 0, callsToAsk: 5, toJudge: 0, judgedFrom: 0, approved: 0, approvedToAuto: 3, canAsk: false, canAuto: false, ...over })

test('a stranger’s line is empty, whatever an example shows, and says history is read first', () => {
  const r = readyOf({ gates: gates({ strategy: true, need: 0, calls: 9, approved: 4, canAsk: true, canAuto: true }), strategy: true, step: 0, stranger: true })
  assert.deepEqual([r.you, r.calls, r.yes], [0, 0, 0])
  assert.equal(r.mode, 'Watching')
  assert.equal(r.next, 'Connect, and it reads your history first')
  assert.equal(r.open, null)
})

test('watching: each closed trade is a dot, and the words count down to the strategy', () => {
  const r = readyOf({ gates: gates({ need: 3 }), strategy: false, step: 0, stranger: false })
  assert.equal(r.you, 2)
  assert.equal(r.count, '2 of 5 trades closed')
  assert.equal(r.next, '3 more trades, then it writes your strategy')
  const one = readyOf({ gates: gates({ need: 1 }), strategy: false, step: 0, stranger: false })
  assert.equal(one.you, 4)
  assert.equal(one.next, '1 more trade, then it writes your strategy')
})

test('history counts: a trader whose fills wrote the strategy has all five dots and is in shadow mode', () => {
  const r = readyOf({ gates: gates({ strategy: true, need: 0, calls: 0 }), strategy: true, step: 1, stranger: false })
  assert.equal(r.you, 5)
  assert.equal(r.mode, 'Shadow mode')
  assert.equal(r.count, '0 of 5 calls judged · no money')
  assert.equal(r.next, '5 more calls, then it can ask you first')
})

test('shadow mode opens supervised only at five closed calls, and says so in words', () => {
  const four = readyOf({ gates: gates({ strategy: true, need: 0, calls: 4 }), strategy: true, step: 1, stranger: false })
  assert.equal(four.open, null)
  assert.equal(four.next, '1 more call, then it can ask you first')
  const five = readyOf({ gates: gates({ strategy: true, need: 0, calls: 5, canAsk: true }), strategy: true, step: 1, stranger: false })
  assert.equal(five.open, 'ask')
  assert.equal(five.next, 'Ready to ask you first')
  // More calls than the line holds stay five marks.
  assert.equal(readyOf({ gates: gates({ strategy: true, need: 0, calls: 41, canAsk: true }), strategy: true, step: 1, stranger: false }).calls, 5)
})

test('supervised counts closed real yeses toward on its own; on its own keeps the off switch in words', () => {
  const two = readyOf({ gates: gates({ strategy: true, need: 0, calls: 7, approved: 2, canAsk: true }), strategy: true, step: 2, stranger: false })
  assert.equal(two.mode, 'Supervised')
  assert.equal(two.yes, 2)
  assert.equal(two.next, '1 more yes, then it can trade on its own')
  assert.equal(two.short, '1 more, then on its own')
  const three = readyOf({ gates: gates({ strategy: true, need: 0, calls: 7, approved: 3, canAsk: true, canAuto: true }), strategy: true, step: 2, stranger: false })
  assert.equal(three.open, 'auto')
  const own = readyOf({ gates: gates({ strategy: true, need: 0, calls: 7, approved: 6, canAsk: true, canAuto: true }), strategy: true, step: 3, stranger: false })
  assert.equal(own.mode, 'On its own')
  assert.equal(own.yes, 3)
  assert.equal(own.next, 'One tap takes it back')
  assert.equal(own.open, null)
})

test('taking it back steps the mode down and keeps every mark it earned', () => {
  const back = readyOf({ gates: gates({ strategy: true, need: 0, calls: 7, approved: 3, canAsk: true, canAuto: true }), strategy: true, step: 1, stranger: false })
  assert.equal(back.mode, 'Shadow mode')
  assert.deepEqual([back.you, back.calls, back.yes], [5, 5, 3])
  assert.equal(back.open, 'ask')
})

test('an example not yet let ask has said yes to nothing', () => {
  const r = readyOf({ gates: gates({ strategy: true, need: 0, calls: 9, approved: 3, canAsk: true, canAuto: true }), strategy: true, step: 1, stranger: false, example: true })
  assert.equal(r.yes, 0)
})

test('the line never shows a percentage, a timer or a score, and never promises thirteen', () => {
  for (let step = 0 as 0 | 1 | 2 | 3; step <= 3; step = (step + 1) as 0 | 1 | 2 | 3) {
    for (const g of [gates({}), gates({ strategy: true, need: 0, calls: 3 }), gates({ strategy: true, need: 0, calls: 5, approved: 1, canAsk: true })]) {
      const r = readyOf({ gates: g, strategy: g.strategy, step, stranger: false })
      for (const words of [r.count, r.next, r.short, r.countBrief, r.nextBrief]) assert.doesNotMatch(words, /%|\bscore\b|\bXP\b|13|thirteen|seconds|minutes/i)
      assert.equal(r.mode, MODES[step])
    }
    if (step === 3) break
  }
})

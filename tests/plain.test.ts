import { test } from 'node:test'
import assert from 'node:assert/strict'
import { asSentence, minus, plainStream } from '../lib/agent/plain'

/** What the model writes, as the app shows it: plain sentences without markdown, and a loss with a real minus sign. */

test('a loss in its own words has the minus sign the app writes', () => {
  assert.equal(minus('Trade 5 closed at -$0.01.'), 'Trade 5 closed at −$0.01.')
  assert.equal(minus('Left to the stop or target: 3 trades, -$0.95 (-2.4%).'), 'Left to the stop or target: 3 trades, −$0.95 (−2.4%).')
  assert.equal(minus('-$3.18 in all'), '−$3.18 in all')
  for (const s of ['RSI 51-66 lost or scratched', 'the 1-hour trend, 2-3 trades', 'a re-entry - too quick', '+$0.66 on a 15-minute candle', 'on 2026-12-20'])
    assert.equal(minus(s), s)
})

test('a sentence of its own ends as the app’s do', () => {
  assert.equal(asSentence('Buy SOL dips near oversold, skip mid-range longs'), 'Buy SOL dips near oversold, skip mid-range longs.')
  assert.equal(asSentence(' Trade 5 closed at -$0.01 '), 'Trade 5 closed at −$0.01.')
  for (const s of ['After a loss, wait an hour.', 'Is it at a level?', 'It said “no.”', '3× or less…', '']) assert.equal(asSentence(s), s)
})

test('Ask streams plain sentences: markdown is taken out whatever the chunks', () => {
  const run = (chunks: string[]) => {
    const p = plainStream()
    return chunks.map(c => p.push(c)).join('') + p.end()
  }
  assert.equal(run(['Your **best** move ', 'was `SOL`.']), 'Your best move was SOL.')
  assert.equal(run(['## What costs you\n', '- Jumping back in after a loss\n', '• Moving your stop\n']), 'What costs you\nJumping back in after a loss\nMoving your stop\n')
  assert.equal(run(['#', '# Split\n-', ' item\n*', '*bold*', '*']), 'Split\nitem\nbold')
  assert.equal(run(['-5% in an hour is a chase.']), '−5% in an hour is a chase.', 'a minus sign is not a bullet')
  assert.equal(run(['Down to\n', '-']), 'Down to\n-')
  assert.equal(run(['A range of 2-3 trades.']), 'A range of 2-3 trades.')
  assert.equal(run(['You closed at ', '-', '$0.95 (', '-1', '.2%), a re-entry - too quick.']), 'You closed at −$0.95 (−1.2%), a re-entry - too quick.')
})

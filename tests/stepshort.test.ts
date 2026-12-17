import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shortOf } from '../lib/agent/stepshort'

// Real sentences from the agent's log (17 Dec), each with the row the Agent page's log shows for it.
const cases: [string, string, string?][] = [
  ['I opened a practice trade: short BTC, $3.43 at 3×, stop $45,229. Practice money. The basics: price rose to $44,636.00.', 'Opened BTC short', 'practice'],
  ['I opened my SOL long: $60 at 4×, stop $65.84. You said place it.', 'Opened SOL long'],
  ['I placed my ETH long on Pacifica: $14.68 at 3×, stop $1598.9.', 'Placed ETH long', 'real USDC'],
  ['The stop on my BTC short practice trade filled: −$0.18.', 'BTC short, stop filled'],
  ['Took profit on my SOL short practice trade: +$0.30.', 'SOL short, took profit'],
  ['You closed your SOL long: +$0.09.', 'You closed SOL long'],
  ['I passed on HYPE: Your strategy is SOL only, and this setup is HYPE.', 'Passed on HYPE', 'skipped'],
  ['I read ZEC: the 1-hour trend is up, and price dipped to its recent average and held.', 'Read ZEC'],
  ['SOL $53.66 on Nacvik, $53.80 on CoinGecko.', 'Checked SOL price', 'two sources'],
  ['My rules made −$13.81 on the last 30 days of SOL. I tested 54 changes: one held up on the 10 days I didn’t pick it from.', '54 changes tested', 'one held'],
  ['My rules made −$11.57 on the last 30 days of SOL. I tested 53 changes, and none held up on the 10 days I didn’t pick from, so I keep yours.', '53 changes tested', 'none held'],
  ['You edited my rules: Buy SOL at a level it has held, stop 2%, take profit 1.6%. On the last 30 days of SOL they made −$12.74 after fees.', 'Your edit, tested'],
  ['Back to your rules. I practise them again, and test them on past prices.', 'Back to your rules'],
  ['I wrote your strategy from your 5 trades.', 'Wrote your strategy', '5 trades'],
  // The labelled example's sentences.
  ['Holding. Stop $54.41, take profit $59.73.', 'Holding', 'stop $54.41'],
  ['Holding. My stop is at $54.41, just under the level.', 'Holding', 'stop $54.41'],
  ['Long SOL near $54.74. It matches your strategy.', 'SOL long near $54.74'],
  ['SOL came back to $54.74, a level it has held.', 'SOL back at $54.74'],
  ['Placed: $20 at 3×, with the stop in the order. Inside your limits.', 'Placed it', '$20 at 3×'],
  ['You said yes. Placed: $20 at 3×, with the stop in the order.', 'Placed it', '$20 at 3×'],
  ['Placed a SOL long: $20 at 3×, stop in the order.', 'Placed SOL long', '$20 at 3×'],
  ['Skipped a long 6 minutes after a loss. That habit is yours, not mine.', 'Skipped a long', 'after a loss'],
  ['Skipped a long after SOL ran 2.4% in an hour. Your record says chasing loses.', 'Skipped a long', 'SOL ran 2.4%'],
  ['Take profit filled on the second SOL long.', 'SOL long, took profit'],
  ['Stop filled on a SOL long.', 'SOL long, stop filled'],
  ['You said skip. I’ll remember this one.', 'You said skip'],
  ['Moved nothing. The stop stayed where I set it.', 'Moved nothing'],
  ['I’m leaving BTC until 24 Dec: my last 3 practice trades there made −$0.53 after fees.', 'Off BTC until 24 Dec'],
  ['You said you’d have taken my ETH short.', 'You’d take ETH short'],
  ['You said too big, so I cut it to $60 and I’ll size the next ones the same.', 'You said too big'],
  ['You said wait for the trend, so I only trade with the 1-hour trend now.', 'You corrected it'],
  ['My BTC short hit its stop, which did its job: you lost 5% of the margin, not all of it.', 'The stop did its job', 'BTC short'],
  ['Your SOL long: It went against the 1-hour trend.', 'Against the 1-hour trend', 'your SOL long'],
  ['I asked you first about my SOL long: $60 at 4×, at most −$5.00.', 'Asked you: SOL long'],
]

test('each kind of log sentence has a short row of four or five words, and a note when it has no figure', () => {
  for (const [text, short, note] of cases) {
    const s = shortOf(text)
    assert.equal(s.short, short, text)
    assert.equal(s.note, note, text)
    assert.ok(s.short.split(' ').length <= 5, s.short)
  }
})

test('a sentence of a kind it doesn’t know shows its first words, never the whole sentence', () => {
  assert.equal(shortOf('I lowered the size of my next practice trades after two losses in a row.').short, 'Lowered the size')
  assert.equal(shortOf('').short, 'A step')
})

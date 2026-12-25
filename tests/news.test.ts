import { test } from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../lib/example'
import { newsOf } from '../lib/client/newsof'

/** What's new when you come back (lib/client/newsof.ts), on the example agent's own trades. */

const { me } = example('trading')
const [yours, real, practice] = [me.you.closed, me.agent.real.closed!, me.agent.closed]
const all = { yours, real, practice }
const none = { yours: [], real: [], practice: [] }
const at = (l: { closed_at: number | null }[], i: number) => l[i].closed_at!

test('a trade with your money in it that ended comes first, newest first, and says how many more there are', () => {
  const one = newsOf({ ...all, real: [real[3]] }, at(real, 3) - 1)
  assert.ok(one?.kind === 'closed')
  assert.deepEqual([one.by, one.trade.id, one.more], ['agent', real[3].id, 0])
  assert.match(one.words, /^Its [A-Z]+ short closed at its (stop|target), [+−]\$\d+\.\d\d$/)
  // Three of them ended at the same moment.
  const three = newsOf(all, at(real, 3))
  assert.ok(three?.kind === 'closed' && three.more === 2)
  assert.match(three.words, /, and 2 more$/)
  // Yours and its own together, whichever ended last.
  const mine = { ...yours[0], closed_at: at(real, 0) + 60, reason: 'stop' as const, side: 'long' as const, symbol: 'SOL', pnl: -0.41 }
  assert.equal(newsOf({ ...all, yours: [mine, ...yours] }, at(real, 3))?.words, 'Your SOL long closed at its stop, −$0.41, and 3 more')
})

test('one you closed yourself is no news, nor one you have seen', () => {
  const mine = { ...yours[0], closed_at: 5_000, reason: 'manual' as const }
  assert.equal(newsOf({ ...none, yours: [mine] }, 1_000), null)
  assert.equal(newsOf({ ...none, real }, at(real, 2), at(real, 0)), null)
  const liquidated = { ...mine, reason: 'liquidated' as const, pnl: -4.1 }
  assert.match(newsOf({ ...none, yours: [liquidated] }, 1_000)!.words, /^Your [A-Z]+ (long|short) was liquidated, −\$4\.10$/)
})

test('otherwise what it practised since, added up, whether or not you’ve seen a trade close', () => {
  const since = at(practice, 2)
  const sum = Math.round((practice[0].pnl! + practice[1].pnl!) * 100) / 100
  const news = newsOf({ ...none, practice }, since, at(practice, 0))
  assert.ok(news?.kind === 'practised')
  assert.deepEqual([news.n, news.pnl], [2, sum])
  assert.match(news.words, /^2 practice trades since you left, [+−]\$\d+\.\d\d$/)
  assert.match(newsOf({ ...none, practice }, at(practice, 1))!.words, /^1 practice trade since you left/)
  assert.equal(newsOf({ ...none, practice }, at(practice, 0)), null)
})

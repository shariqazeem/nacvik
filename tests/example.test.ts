import { test } from 'node:test'
import assert from 'node:assert/strict'
import { example, type ExampleState } from '../lib/example'
import { exampleRing, exampleSteps } from '../lib/example/ring'
import { editOf, sameEdit } from '../lib/agent/edit'
import { PATH_N } from '../lib/agent/path'
import { oddsWords } from '../lib/agent/readiness'
import { FIRST_TRADE, homeLook } from '../lib/example/home'
import { DEEP } from '../lib/markets/served'
import { TF_MS } from '../lib/markets/types'

const STATES: ExampleState[] = ['learning', 'ready', 'trading']
const sum = (l: { pnl: number | null }[]) => Math.round(l.reduce((s, p) => s + p.pnl!, 0) * 100) / 100

test('the example is ready on its last practice trade, and not one trade before', () => {
  const { me, paths } = example('ready')
  assert.equal(me.readiness!.ready, true)
  const climb = paths.climb!
  assert.equal(climb.steps.length, me.agent.closed.length)
  assert.deepEqual(climb.steps.filter(s => s.pot >= climb.need).map(s => s.id), [climb.steps.at(-1)!.id])
  assert.ok(climb.pot >= climb.need)

  const before = example('learning')
  assert.equal(before.me.readiness!.ready, false)
  assert.equal(oddsWords(before.paths.climb!.pot), '1 in 6')
  // The same practice, only less of it.
  assert.deepEqual(before.paths.climb!.steps, climb.steps.slice(0, before.me.agent.closed.length))
  assert.deepEqual(before.me.readiness!.checks.filter(c => !c.ok).map(c => c.key), ['holds'])
})

test('the home’s candles go back to before its first trade, however long ago that is', () => {
  assert.equal(Math.min(...example('ready').me.you.closed.map(p => p.opened_at)) * 1000, FIRST_TRADE)
  for (const now of [Date.UTC(2026, 11, 24), Date.UTC(2027, 0, 16), Date.UTC(2027, 0, 25), Date.UTC(2027, 2, 1), Date.UTC(2027, 8, 1)]) {
    const { tf, since } = homeLook(now)
    assert.ok(since <= FIRST_TRADE - 4 * 86_400_000 && (now - since) / TF_MS[tf] < DEEP, new Date(now).toISOString())
  }
  assert.deepEqual([Date.UTC(2027, 0, 17), Date.UTC(2027, 1, 1)].map(t => homeLook(t).tf), ['4h', '1d'])
})

test('what it learned is what its trader’s trades say, worked out by the app', () => {
  const L = example('ready').me.agent.learned!
  assert.deepEqual(L.strategy!.lines!.map(l => l.text), [
    'Short only.',
    'Trade with the 1-hour trend.',
    'Take the profit at 2.3%.',
    'Always set a stop loss, about 1.5% away.',
    '3× or less.',
    'After a loss, wait an hour.',
    'SOL first. 6 trades a day at most.',
  ])
  assert.equal(L.strategy!.lines![0].why, 'Your 6 longs lost $9.22. Your 8 shorts made $6.80.')
  // Both losses it made a rule of are more than luck. Going straight back in after a loss isn't: seven of them lost, and any seven might have.
  const luck = (key: string) => L.mistakes.find(m => m.key === key)!.luck!
  assert.ok(luck('side') <= 1 / 20 && luck('against-trend') <= 1 / 20 && luck('revenge') > 1 / 20, ['side', 'against-trend', 'revenge'].map(luck).join(' '))
  for (const line of L.strategy!.lines!) assert.ok(line.why, `a rule without a reason: ${line.text}`)
})

test('its practice keeps to its rules, and every number adds up', () => {
  for (const state of STATES) {
    const { me, paths, past } = example(state)
    const { strategy } = me.agent.learned!
    for (const book of [me.you, me.agent, { closed: me.agent.real.closed!, stats: me.agent.real }]) {
      assert.equal(book.stats.trades, book.closed.length)
      assert.equal(book.stats.wins, book.closed.filter(p => p.pnl! > 0).length)
      assert.equal(book.stats.pnl, sum(book.closed))
      book.closed.forEach((p, i) => assert.ok(i === 0 || book.closed[i - 1].closed_at! >= p.closed_at!, 'newest first'))
    }
    for (const p of [...me.agent.closed, ...me.agent.real.closed!]) {
      assert.ok(strategy!.sides.includes(p.side))
      assert.ok(p.leverage <= strategy!.leverage)
      assert.ok(Math.abs(Math.abs(p.entry - p.stop!) / p.entry - strategy!.stopPct) < 0.001, `${p.symbol} ${p.id}: its stop is as far away as its rules say`)
      assert.ok(p.why)
    }
    assert.equal(sum(me.agent.pairs!), me.agent.stats.pnl)
    assert.equal(past.curve.at(-1), past.pnl)
    assert.equal(sum(past.list), past.pnl)
    assert.deepEqual([past.trades, past.wins], [past.list.length, past.list.filter(t => t.pnl! > 0).length])
    // Real ones only once it trades; and no two trades share an id.
    assert.equal(me.agent.real.closed!.length > 0, state === 'trading')
    const ids = [...me.you.closed, ...me.agent.closed, ...me.agent.real.closed!].map(p => p.id)
    assert.equal(new Set(ids).size, ids.length)
    // Every one of them can be drawn as it went, in the direction it went.
    for (const [key, book] of [['you', me.you.closed], ['agent', me.agent.closed], ['real', me.agent.real.closed!]] as const) {
      assert.deepEqual(Object.keys(paths[key]).sort(), book.map(p => String(p.id)).sort())
      for (const p of book) {
        const path = paths[key][String(p.id)]
        assert.equal(path.length, PATH_N)
        const r = ((p.side === 'long' ? 1 : -1) * (p.exit! - p.entry)) / Math.abs(p.entry - p.stop!)
        assert.ok(Math.abs(path.at(-1)! - r) < 0.02, `${p.symbol} ${p.id} ends at ${path.at(-1)}, not ${r.toFixed(2)}`)
      }
    }
  }
})

test('its ring alone is the same trades, oldest first', () => {
  const { me, paths } = example('trading')
  for (const [key, book] of [['you', me.you.closed], ['agent', me.agent.closed], ['real', me.agent.real.closed!]] as const)
    assert.deepEqual(
      exampleRing[key].map(s => ({ ...s })),
      [...book].reverse().map(p => ({ symbol: p.symbol, side: p.side, at: p.closed_at, pnl: p.pnl, path: paths[key][String(p.id)] })),
    )
})

test('its climb, small enough for a first page, is the one its practice made', () => {
  assert.deepEqual(exampleSteps, example('ready').paths.climb!.steps.map(s => s.pot))
})

test('every other value of its rules was run on the same 30 days as its own', () => {
  const { past, tries, me } = example('ready')
  const now = tries.filter(t => sameEdit(t.change, editOf(me.agent.learned!.strategy!)))
  assert.equal(now.length, 1)
  const { trades, wins, pnl, worstDay, days, curve } = past
  // Its own trades say when they closed; the others keep the times beside their curves.
  const at = past.list!.flatMap(t => (t.exitAt && t.pnl != null ? [t.exitAt] : [])).sort((a, b) => a - b)
  assert.deepEqual(now[0].run, { trades, wins, pnl, worstDay, days, curve, at })
  for (const { run } of tries) {
    assert.equal(run.curve.length, run.trades + 1)
    assert.equal(run.at.length, run.trades)
    assert.equal(run.curve[run.trades], run.pnl)
  }
  // No value twice, or a page would find the first one only.
  tries.forEach((a, i) => tries.slice(i + 1).forEach(b => assert.ok(!sameEdit(a.change, b.change))))
})

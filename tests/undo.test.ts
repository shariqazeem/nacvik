import assert from 'node:assert/strict'
import { test } from 'node:test'
import { shapeOf, Undo, type Shape } from '../components/screens/trade/undo'
import { cleanMarks, type ChartMark, type MarkMove } from '../lib/client/marks'

/** Taking back what you did on the chart. An account gives a mark a new id each time it's moved or comes back. */

function account(o: { sameId?: boolean } = {}) {
  let id = 0
  let fails = 0
  const all = new Map<number, Shape>()
  const answer = async <T,>(f: () => T) => {
    await new Promise(r => setTimeout(r, 1))
    if (fails > 0 && fails-- > 0) throw new Error('Busy')
    return f()
  }
  const hands = {
    add: (m: Shape) => answer(() => (all.set(++id, shapeOf(m)), { id })),
    move: (was: number, to: MarkMove) =>
      answer(() => {
        const m = all.get(was)
        if (!m) throw new Error('That mark is gone.')
        const next = o.sameId ? was : ++id
        all.delete(was)
        all.set(next, { ...m, ...to })
        return next
      }),
    remove: (was: number) => answer(() => void all.delete(was)),
  }
  const undo = new Undo(() => hands)
  return {
    hands,
    undo,
    prices: () => [...all.values()].map(m => m.price).sort((a, b) => a - b),
    fail: (n: number) => (fails = n),
    draw: async (m: Shape) => {
      const made = await hands.add(m)
      undo.did({ id: made.id, was: null, now: m })
      return made.id
    },
    drag: async (at: number, price: number) => {
      const was = all.get(at)!
      const now = await hands.move(at, { price })
      undo.renamed(at, now)
      undo.did({ id: now, was, now: { ...was, price } })
      return now
    },
    drop: async (at: number) => {
      const was = all.get(at)!
      await hands.remove(at)
      undo.did({ id: at, was, now: null })
    },
  }
}
const level = (price: number): Shape => ({ kind: 'level', price, price2: null, t1: null, t2: null, text: null })

for (const sameId of [false, true])
  test(`each step is taken back, and done again${sameId ? ', in this browser' : ''}`, async () => {
    const a = account({ sameId })
    const first = await a.draw(level(60))
    await a.draw(level(70))
    const moved = await a.drag(first, 61)
    await a.drag(moved, 62)
    await a.drop(a.undo.now(moved))
    const states = [[70], [62, 70], [61, 70], [60, 70], [60], []]
    assert.deepEqual(a.prices(), states[0])
    for (let round = 0; round < 3; round++) {
      for (const s of states.slice(1)) {
        await a.undo.undo()
        assert.deepEqual(a.prices(), s)
      }
      assert.equal(a.undo.back, false)
      for (const s of states.slice(0, -1).reverse()) {
        await a.undo.redo()
        assert.deepEqual(a.prices(), s)
      }
      assert.equal(a.undo.again, false)
    }
  })

test('pressed quickly, one after another; something new ends what could be done again', async () => {
  const a = account()
  for (const p of [60, 61, 62]) await a.draw(level(p))
  await Promise.all([a.undo.undo(), a.undo.undo(), a.undo.redo(), a.undo.undo()])
  assert.deepEqual(a.prices(), [60])
  await a.draw(level(80))
  assert.equal(a.undo.again, false)
  await a.undo.undo()
  await a.undo.undo()
  await a.undo.undo()
  assert.deepEqual(a.prices(), [])
})

test('all of them at once come back at once, and what didn’t go through can be tried again', async () => {
  const a = account()
  const ids = []
  for (const p of [60, 61, 62]) ids.push(await a.draw(level(p)))
  for (const id of ids) await a.hands.remove(id)
  a.undo.did(...ids.map((id, i) => ({ id, was: level(60 + i), now: null })))
  await a.undo.undo()
  assert.deepEqual(a.prices(), [60, 61, 62])
  await a.undo.redo()
  assert.deepEqual(a.prices(), [])
  a.fail(1)
  await assert.rejects(a.undo.undo())
  assert.deepEqual(a.prices(), [])
  assert.equal(a.undo.back, true)
  await a.undo.undo()
  assert.deepEqual(a.prices(), [60, 61, 62])
  a.undo.clear()
  assert.deepEqual([a.undo.back, a.undo.again], [false, false])
})

test('what this browser kept is read again, as far as it makes sense', () => {
  const t = 1_798_000_000
  const good: ChartMark[] = [
    { id: 1, symbol: 'SOL', kind: 'level', price: 60, price2: null, t1: null, t2: null, text: null, at: 5 },
    { id: 2, symbol: 'SOL', kind: 'zone', price: 60, price2: 61, t1: null, t2: null, text: null, at: 5 },
    { id: 3, symbol: 'BTC', kind: 'trend', price: 60, price2: 61, t1: t, t2: t + 60, text: null, at: 5 },
    { id: 4, symbol: 'BTC', kind: 'fib', price: 60, price2: 50, t1: t + 60, t2: t, text: null, at: 5 },
    { id: 5, symbol: 'BTC', kind: 'note', price: 60, price2: null, t1: t, t2: null, text: 'Bounced', at: 5 },
  ]
  assert.deepEqual(cleanMarks(JSON.parse(JSON.stringify(good))), good)
  const bad = [null, 7, { ...good[0], id: 1 }, { ...good[0], id: 0 }, { ...good[0], id: 9, price: 'x' }, { ...good[0], id: 9, kind: 'circle' }, { ...good[1], id: 9, price2: null }, { ...good[2], id: 9, t2: null }, { ...good[4], id: 9, text: '' }, { ...good[0], id: 9, symbol: '' }]
  assert.deepEqual(cleanMarks([...good, ...bad]), good)
  assert.deepEqual(cleanMarks({ a: 1 }), [])
  assert.equal(cleanMarks(Array.from({ length: 700 }, (_, i) => ({ ...good[0], id: i + 1 }))).length, 500)
})

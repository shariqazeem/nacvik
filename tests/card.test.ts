import { test } from 'node:test'
import assert from 'node:assert/strict'
import { onRing } from '../lib/agent/path'
import type { Strand } from '../lib/client/agent'
import { cardOf, type AgentCard } from '../lib/og/agent'
import { OG_SIZE } from '../lib/og/card'
import { pictureOf } from '../lib/og/picture'

// The card an agent's public link shows on X or Telegram (lib/og): what it says, and that it can always be drawn.

const strands = (n: number, pnl: number, from = 0): Strand[] => Array.from({ length: n }, (_, i) => ({ symbol: 'SOL', side: i % 2 ? 'long' : 'short', at: 1_790_000_000 + (from + i) * 3600, pnl, path: [0, i % 3 ? 0.8 : -1] }))
const steps = (n: number) => Array.from({ length: n }, (_, i) => 1.06 ** (i + 1))
type Seen = Parameters<typeof cardOf>[0]
const agent = (o: Partial<Seen> = {}): Seen => ({
  name: 'night-owl',
  agent: { mode: 'off', ready: false },
  test: null,
  real: { agent: { trades: 0, pnl: 0 } },
  ring: { you: strands(6, -0.5), agent: strands(12, 0.5, 10), real: [] },
  climb: { steps: steps(12), pot: 2.01, need: 20 },
  strategy: {} as never,
  ...o,
})
const said = (c: AgentCard) => [c.state, ...c.facts.map(f => (f.pnl == null ? f.words : `${f.words} ${f.pnl}`))]

test('it says where the agent stands and what its trades made, real money first', () => {
  assert.deepEqual(said(cardOf(agent())), ['Learning', '12 trades in practice, 6'])
  assert.deepEqual(said(cardOf(agent({ agent: { mode: 'off', ready: true } }))), ['Ready', '12 trades in practice, 6'])
  assert.deepEqual(said(cardOf(agent({ agent: { mode: 'ask', ready: true }, real: { agent: { trades: 1, pnl: -0.42 } } }))), ['Trading', '1 trade with real USDC, -0.42', '12 trades in practice, 6'])
  const live = { running: true, startedAt: 1, trades: 1, open: 1, closed: 0, wins: 0, pnl: 0 }
  assert.deepEqual(said(cardOf(agent({ test: live }))), ['Learning', 'Live test with real USDC, 1 of 10 trades', '12 trades in practice, 6'])
  assert.deepEqual(said(cardOf(agent({ test: { ...live, trades: 3, closed: 2, pnl: -0.42 } }))), ['Learning', 'Live test with real USDC, 3 of 10 trades, -0.42', '12 trades in practice, 6'])
  // Before it has rules there's only its trader.
  assert.deepEqual(said(cardOf(agent({ strategy: null, climb: { steps: [], pot: 1, need: 20 }, ring: { you: strands(3, -1), agent: [], real: [] } }))), ['Learning', '3 trades of its trader’s, -3'])
})

test('once it has rules, only the practice its climb counts is on it', () => {
  const c = cardOf(agent({ climb: { steps: steps(4), pot: 1.26, need: 20 } }))
  assert.equal(c.ring.loops.filter(l => l.by === 'agent').length, 4)
  assert.equal(c.climb.steps.length, 4)
  assert.deepEqual(c.climb.steps.map(s => s.id), c.ring.loops.filter(l => l.by === 'agent').map(l => l.id))
  assert.equal(said(c)[1], '4 trades in practice, 2')
  // New rules a moment ago: nothing it did before counts.
  const none = cardOf(agent({ climb: { steps: [], pot: 1, need: 20 } }))
  assert.deepEqual(said(none), ['Learning', '6 trades of its trader’s, -3'])
  assert.deepEqual(onRing([1, 2, 3], 0, false), [1, 2, 3])
  assert.deepEqual(onRing([1, 2, 3], 5, true), [1, 2, 3])
})

test('there’s a picture for every agent: with no trade yet, with one, and with hundreds', () => {
  const at = { w: OG_SIZE.width, h: OG_SIZE.height, room: { x: 48, w: 716, y0: 152, y1: 322 }, x: 968, reach: 142, top: 56, foot: 476 }
  for (const [you, its] of [[0, 0], [1, 0], [0, 1], [5, 0], [6, 1], [100, 100]]) {
    const c = cardOf(agent({ strategy: its ? ({} as never) : null, ring: { you: strands(you, 0.1), agent: strands(its, -0.1, 200), real: strands(you, 0.2, 400) }, climb: { steps: steps(its).map(x => 1 / x), pot: 0.4, need: 20 } }))
    const p = pictureOf(c, at)
    assert.ok(!/NaN|undefined|Infinity/.test(p.svg), `${you} and ${its}`)
    assert.ok(p.svg.startsWith('<svg') && p.svg.endsWith('</svg>'))
    // Its state stands on the card, under the ring.
    assert.ok(p.under.y > at.top + at.reach && p.under.y <= at.foot, `${you} and ${its}: ${p.under.y}`)
    assert.ok(p.luck < 360, `${you} and ${its}: ${p.luck}`)
  }
})

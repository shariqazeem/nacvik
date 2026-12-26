import { example, type ExampleState } from '@/lib/example'
import { SAYS } from '@/lib/agent/lines'
import type { Own } from '@/lib/agent/own'
import type { PublicAgent, PublicOrder, Step } from '@/lib/client/agent'
import type { PositionView } from '@/lib/views'

/** The example agent as if its trader had made it public, for looking at the public pages while they're built. Development only. */

export const STATES: Record<string, ExampleState> = { example: 'trading', ready: 'ready', learning: 'learning', little: 'learning', test: 'learning', none: 'learning', wallet: 'trading', own: 'trading' }

/** A way in of its trader's own, in the words our code gives it. */
const OWN: Own = { long: [[{ a: { of: 'ema', tf: '1h', n: 9 }, is: 'crosses-above', b: { of: 'ema', tf: '1h', n: 21 } }, { a: { of: 'close', tf: '1h' }, is: 'above', b: { of: 'ema', tf: '1h', n: 200 } }]] }

const order = (p: PositionView, who: 'you' | 'agent', test = false): PublicOrder => ({
  who, symbol: p.symbol, side: p.side, marginUsd: p.margin, leverage: p.leverage, stop: p.stop, target: p.target, fill: p.entry, exit: p.exit, pnl: p.pnl,
  how: p.reason === 'manual' ? who : p.reason, why: who === 'you' ? (['trend', 'level', 'dip'][p.id % 3] ?? null) : (p.why ?? null), at: p.opened_at, closedAt: p.closed_at, ...(test ? { test: true } : {}),
})
const sum = (l: PositionView[]) => ({ trades: l.length, wins: l.filter(p => p.pnl! > 0).length, pnl: Math.round(l.reduce((s, p) => s + p.pnl!, 0) * 100) / 100, best: null, worst: null, curve: [] })

export function madeOf(name: string): PublicAgent {
  const { me, paths } = example(STATES[name] ?? 'trading')
  // Its days moved up to today, by whole weeks.
  const all = [...me.you.closed, ...me.agent.closed, ...(me.agent.real.closed ?? [])]
  const by = Math.floor((Date.now() / 1000 - 3600 - Math.max(...all.map(p => p.closed_at!))) / 14400) * 14400
  const up = (p: PositionView): PositionView => ({ ...p, opened_at: p.opened_at + by, closed_at: p.closed_at! + by })
  const none = name === 'none'
  // Its first days: six trades of its trader's, and seven of its own.
  const little = name === 'little'
  const you = me.you.closed.map(up).slice(none ? -2 : little ? -6 : 0)
  const practice = none ? [] : me.agent.closed.map(up).slice(little ? -7 : 0)
  const steps = none ? [] : paths.climb!.steps.map(x => x.pot).slice(0, little ? 7 : undefined)
  let real = (me.agent.real.closed ?? []).map(up)
  // A live test: the newest of its practice, as if they'd been the smallest orders.
  if (name === 'test') real = practice.slice(0, 4).map(p => ({ ...p, id: p.id + 500, margin: p.margin * 0.142, size: p.size * 0.142, pnl: Math.round(p.pnl! * 14.2) / 100 }))
  const strand = (key: 'you' | 'agent' | 'real') => (p: PositionView) => ({ symbol: p.symbol, side: p.side, at: p.closed_at!, pnl: p.pnl!, path: (paths[key][p.id] ?? paths.agent[p.id - 500])! })
  const old = <T,>(l: T[]) => [...l].reverse()
  // As the server gives them: its orders stand as they went in, its practice as it ended (lib/agent/public.ts).
  const asIn = (l: PositionView[]) => [...l].sort((a, b) => a.opened_at - b.opened_at)
  const was = none ? null : (me.agent.learned?.strategy ?? null)
  const s = was && name === 'own' ? { ...was, by: 'you' as const, entry: 'own' as const, own: OWN, sides: ['long' as const], withTrendOnly: false, markets: [], only: undefined, lines: undefined } : was
  const said = s?.own ? [{ key: 'said-entry', text: SAYS.entry(s) }, { key: 'said-stop', text: SAYS.stop(s) }, { key: 'said-target', text: SAYS.target(s) }, { key: 'said-leverage', text: SAYS.leverage(s) }] : null
  const t = Date.now() / 1000
  const step = (n: number, text: string, more: Partial<Step> = {}): Step => ({ id: `s${n}`, at: Math.floor(t - n * 2100), account: 'practice', job: 'propose', text, ...more })
  const orders = [...you.map(p => order(p, 'you')), ...real.map(p => order(p, 'agent', name === 'test'))].sort((a, b) => b.at - a.at)
  const mode = STATES[name] === 'trading' || !STATES[name] ? 'auto' : 'off'
  return {
    name,
    url: `https://nacvik.xyz/r/${name}`,
    wallet: name === 'wallet' ? '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU' : null,
    publicSince: Math.floor(t - 11 * 86400),
    agent: { status: mode === 'auto' ? 'trading' : STATES[name] === 'ready' ? 'ready' : 'learning', mode, ready: STATES[name] !== 'learning', startedAt: null, headline: said?.[0].text ?? null, by: said ? 'you' : 'rules' },
    test: name === 'test' ? { running: true, startedAt: Math.floor(t - 2 * 86400), open: 0, closed: 4, ...(({ trades, wins, pnl }) => ({ trades, wins, pnl }))(sum(real)) } : null,
    calls: sum(practice),
    real: { agent: sum(real), you: sum(you) },
    ring: { you: asIn(you).map(strand('you')), agent: old(practice).map(strand('agent')), real: asIn(real).map(strand('real')) },
    climb: { steps, pot: little ? steps[6] : none ? 1 : paths.climb!.pot, need: paths.climb!.need },
    practice: old(practice).map(p => order(p, 'agent')),
    strategy: s && { markets: s.markets, only: s.only, sides: s.sides, withTrendOnly: s.withTrendOnly, entry: s.entry, own: s.own, maxMove1h: s.maxMove1h, leverage: Math.min(s.leverage, 2), stopPct: s.stopPct, targetPct: s.targetPct, cooldownMin: s.cooldownMin, maxPerDay: s.maxPerDay, by: s.by, lines: s.lines },
    // The first is in the numbers above already, as the server lays it there. The second is in none of them.
    playbook: none
      ? []
      : said
      ? said.map(l => ({ ...l, why: '', source: 'trades' as const, at: Math.floor(t - 3 * 86400), active: true, from: 'from your words' }))
      : [
          { key: 'leverage', text: '2× at most.', why: 'Your 5× trades lost $6.20 more than the rest.', source: 'lesson', at: Math.floor(t - 4 * 86400), active: true, value: 2, fromTrade: 9 },
          { key: 'stop-hold', text: 'Never move the stop wider.', why: 'From your correction, 20 Dec.', source: 'correction', at: Math.floor(t - 3 * 86400), active: true, fromTrade: 4 },
        ],
    steps: none
      ? []
      : [
          step(0.4, 'I passed on ZEC: Price is still falling fast, and there’s no level near it that has held twice.', { skipped: true }),
          step(1, 'I passed on LINK: The 1-hour trend turned up in the last hour, and you only short with it down.', { skipped: true }),
          step(4, 'Took profit on my HYPE short practice trade: +$1.62.', { job: 'close', money: 1.62 }),
          step(4.6, 'I passed on ZEC: Funding is −0.03% an hour, so a short pays for every hour it’s open.', { skipped: true }),
          step(50, 'I passed on SOL: It just ran 2.4% in an hour, and you wait after a run like that.', { skipped: true }),
        ],
    orders,
    deposits: name === 'wallet' || name === 'example' ? [{ amount: 25, at: Math.floor(t - 9 * 86400), tx: name === 'wallet' ? '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW' : null }] : [],
  }
}

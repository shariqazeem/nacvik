'use client'

import type { PairRecord } from '@/lib/agent/pairrecord'
import { signed, tone } from '../bits'
import { exPairs, useHx } from '../state'
import { Hd, Open, RuleRow } from './kit'

const day = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`

/**
 * Its practice by pair: yours, the busiest it practises on in turn, any it left for a week after a loss, and the
 * ones it earned: it can trade them for real once you unlock it, because its practice there holds up.
 */
export function PairsSec() {
  const h = useHx()
  const ex = h.example
  const strategy = h.learned?.strategy ?? null
  const recs: PairRecord[] = ex ? exPairs(h.readiness?.practice.n ?? 10) : (h.v.me?.agent.pairs ?? [])
  if (!recs.length) return null
  const own = new Set((strategy?.markets ?? []).map(m => m.symbol))
  const stateOf = (p: PairRecord) => (p.resting ? 'left' : own.has(p.symbol) ? 'yours' : p.earned && strategy ? 'earned' : 'trying')
  const shown = recs.slice(0, 6)
  const states = new Set(shown.map(stateOf))
  return (
    <div data-agent-pairs>
      <Hd l="By pair" r={strategy ? 'its practice, after fees' : 'before your strategy, after fees'} />
      <div role="list">
        {shown.map(p => {
          const st = stateOf(p)
          const tag = st === 'left' && p.until ? `left until ${day(p.until)}` : st === 'trying' ? null : st
          return (
            <div role="listitem" key={p.symbol} data-pair={p.symbol} data-pair-state={st}>
              <RuleRow
                r={
                  <>
                    {p.symbol}
                    {tag && <span style={{ color: st === 'earned' ? 'var(--agent-ink)' : 'var(--ink-3)', fontWeight: 400 }}> · {tag}</span>}
                  </>
                }
                f={st === 'left' ? `its last ${p.recentTrades} there made ${signed(p.recent)}` : `${plural(p.trades, 'trade')}, ${p.wins} won`}
                v={signed(p.pnl)}
                tone={tone(p.pnl)}
              />
            </div>
          )
        })}
      </div>
      {(states.has('earned') || states.has('left')) && (
        <Open
          data="pairs-key"
          head={<span className="flex-1 k-small">{states.has('earned') ? 'How it earns a pair' : 'Why it left a pair'}</span>}
          words={`${states.has('earned') ? 'Earned: 5 practice trades or more there, at $0 or better after fees. Once you unlock it, it trades your pairs and the ones it earned. ' : ''}${states.has('left') ? 'Left: a loss took its last trades there below $0, so it stays off that pair for a week.' : ''}`}
        />
      )}
    </div>
  )
}

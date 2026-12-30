import { useMemo } from 'react'
import type { CoachRule } from '@/lib/agent/coach'
import { AGENT_LIMITS } from '@/lib/agent/limits'
import { leastTarget } from '@/lib/agent/own'
import type { PublicAgent, PublicStrategy } from '@/lib/client/agent'
import { TAKER_FEE } from '@/lib/practice/math'
import { inOrder, rulesOf, YOURS, type Key } from '../rules/rules'
import { toAnyone, type Theirs } from './theirs'

/** One rule as anyone reads it: a sentence, and the reason for it. */
export type Told = { key: string; words: string; why: string | null }
/** `rules`: what it trades by. `own`: what its trader added that none of those sentences says. */
export type TheirRules = { rules: Told[]; own: Told[]; n: number }

/** Where a rule of its trader's comes from. */
const from = (r: CoachRule) => (r.fromTrade ? `From its trader’s trade ${r.fromTrade}.` : (toAnyone(r.why) ?? 'Its trader’s own rule.'))
const same = (a: number, b: number) => Math.abs(a - b) < 1e-6
/** The number it goes by is this rule's: the server has laid its trader's rules over what it learned (lib/agent/coach.ts, coached). */
function set(key: Key, r: CoachRule, s: PublicStrategy): boolean {
  if (key === 'entry') return s.entry === 'level'
  if (key === 'trend') return s.withTrendOnly
  if (r.value == null) return false
  if (key === 'target') return same(s.own?.target ? leastTarget(s.own.target) : s.own?.stop?.r ? leastTarget(s.own.stop) : s.targetPct, Math.min(AGENT_LIMITS.targetPct[1], r.value * 2 * TAKER_FEE))
  return same(r.value, key === 'stop' ? s.stopPct : key === 'leverage' ? s.leverage : key === 'wait' ? s.cooldownMin : s.maxMove1h)
}

/**
 * What somebody's agent trades by: the same sentences your own rules page has, from the numbers alone. A rule its trader
 * added is the reason under the sentence it changed, or stands after them where there's none. Nothing anyone typed is in them.
 */
export function toldOf(strategy: PublicStrategy | null, a: Pick<PublicAgent, 'playbook'> | null): TheirRules {
  const on = (a?.playbook ?? []).filter(r => r.active)
  const added = on.filter(r => r.source !== 'trades')
  const told = (r: CoachRule): Told => ({ key: `own-${r.key}`, words: r.text, why: from(r) })
  if (!strategy) {
    const rules = on.filter(r => r.source === 'trades').map((r): Told => ({ key: r.key, words: r.text, why: toAnyone(r.why) }))
    return { rules, own: added.map(told), n: rules.length + added.length }
  }
  const { settings, extras } = rulesOf({ ...strategy, rules: [] }, 'theirs', { best: [], mistakes: [] }, [])
  const rules = inOrder(
    settings,
    extras,
    (s): Told => {
      const r = added.find(x => x.key === YOURS[s.key])
      return { key: s.key, words: s.said.join(''), why: r && set(s.key, r, strategy) ? from(r) : s.why }
    },
    x => ({ key: x.key, words: x.text, why: x.why }),
  )
  const said = new Set(settings.map(s => YOURS[s.key]))
  const own = added.filter(r => !said.has(r.key)).map(told)
  return { rules, own, n: rules.length + own.length }
}

export const useRulesOf = (t: Theirs & { a: PublicAgent | null }) => useMemo(() => toldOf(t.strategy, t.a), [t.strategy, t.a])

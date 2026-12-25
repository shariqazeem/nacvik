'use client'

import { useMemo } from 'react'
import type { Change, Found } from '@/lib/agent/adapt'
import { basicsOn } from '@/lib/agent/basics'
import type { PastRun } from '@/lib/agent/backtest'
import type { Taken } from '@/lib/agent/change'
import { editOf, sameEdit, type Drift } from '@/lib/agent/edit'
import type { Inherited } from '@/lib/agent/inherit'
import type { Learned, Strategy } from '@/lib/agent/learn'
import { MIN_TRADES, PAST_TO_JUDGE } from '@/lib/agent/readiness'
import type { CountsFor } from '@/lib/agent/since'
import type { TaughtInfo } from '@/lib/agent/taught'
import { useCoach, usePast, useTryEdits, type CoachRule } from '@/lib/client/agent'
import { failed } from '@/lib/client/failed'
import { useStart } from '@/lib/client/start'
import { hasLessons, lessonsStrategy } from '@/lib/course/start'
import type { Example } from '@/lib/example'
import { useMine, type Mine } from '../agent/mine'
import { runOf, type Run } from './run'
import { asTraded, rulesOf, sinceOf, type Extra, type Setting, type Since, type Whose } from './rules'

/**
 * What your agent trades by now, whoever it's from, and what that did on the last 30 days: one shape for yours, the
 * example's, and the basics it practises until it has any.
 */
export type RulesView = Pick<Mine, 'state' | 'example' | 'name' | 'its'> & {
  whose: Whose
  /** Whose, by name, when they were passed on to you. */
  theirs: Inherited | null
  taught: TaughtInfo | null
  /** As it trades them now. */
  s: Strategy
  settings: (Setting & { since: Since | null })[]
  extras: Extra[]
  headline: string | null
  /** Until then it practises what you showed it, in the lessons or in your first practice trades. Else the basics. */
  shown: boolean
  /** Your trades until it writes its own from them. None, and it's writing them. */
  needed: number
  /** Your trades they come from. */
  from: number
  /** The ones you made from a trade or an answer. The newest first. */
  own: CoachRule[]
  /** Its own rules that can be switched off: what it uses at most, and how long it waits. */
  flips: Partial<Record<Setting['key'], CoachRule>>
  /** The five things that can be changed here, as it trades them and as it learned them. Null while it has none of its own. */
  now: Change | null
  learned: Change | null
  /** The rules its practice counts for, so what changing them does to it can be said before you do. */
  counts: CountsFor<Change> | null
  taken: Taken | null
  drift: Drift | null
  /** The one change it found that held up, until you've said yes or no; and how many it tried when none did. */
  found: Found | null
  tried: { n: number; best: Found | null } | null
  /** Its test on past prices: its result, or why there's none yet. */
  test: 'here' | 'testing' | 'failed' | 'none' | 'loading'
  past: PastRun | null
  run: Run | null
  /** When it was tested, Unix seconds. */
  testedAt: number | null
  ex: Example | null
}

const NONE: CoachRule[] = []
const NOTHING: Pick<Learned, 'best' | 'mistakes'> = { best: [], mistakes: [] }

export function useRules(): RulesView {
  const mine = useMine()
  const { me, ex, example } = mine
  const past = usePast()
  const coach = useCoach()
  const start = useStart()
  const mineRules = ex ? NONE : (coach.data?.rules ?? NONE)
  // Its rules wait for what you changed about them, so none of them says one thing and then another.
  const untested = failed(past)
  const told = Boolean(ex) || (past.data !== undefined || untested) && (!coach.isPlaceholderData || failed(coach))

  const learned = me?.agent.learned ?? null
  const inherited = learned?.inherited ?? null
  const taught = learned?.taught ?? null
  const kept = past.data ?? null
  const view = ex ? null : kept

  return useMemo((): RulesView => {
    const s0 = learned?.strategy ?? null
    const whose: Whose = !s0 ? 'basics' : inherited?.keep === 'theirs' && taught?.keep !== 'given' ? 'theirs' : s0.by === 'you' ? 'words' : 'trades'
    const was = s0 ? editOf(s0) : null
    const now = s0 ? (view?.now ?? was) : null
    const shown = !s0 && !start.skipped && hasLessons(start.answers)
    const s = s0 ? asTraded(s0, now, mineRules) : shown ? lessonsStrategy(start.answers, []) : basicsOn([])
    const closed = me?.you.closed ?? []
    const { settings, extras } = rulesOf(s, whose, learned ?? NOTHING, closed)
    const taken = view?.taken ?? null
    const run = ex ? ex.past : view?.state === 'ok' ? view.run : null
    const adapt = view?.state === 'ok' ? view.adapt : null
    const lost = run != null && run.trades >= PAST_TO_JUDGE && run.pnl < 0
    return {
      state: mine.state === 'here' && !told ? 'loading' : mine.state,
      example,
      name: mine.name,
      its: mine.its,
      whose,
      theirs: inherited,
      taught,
      s,
      settings: settings.map(x => ({ ...x, since: s0 ? sinceOf(x.key, s0, s, taken, mineRules) : null })),
      extras,
      headline: whose === 'trades' ? (s0?.headline ?? null) : null,
      shown,
      needed: s0 ? 0 : Math.max(0, MIN_TRADES - closed.length),
      from: learned?.trades ?? closed.length,
      own: mineRules.filter(r => r.source !== 'trades'),
      flips: Object.fromEntries((['leverage', 'wait'] as const).flatMap(k => {
        const r = mineRules.find(x => x.source === 'trades' && x.key === (k === 'wait' ? 'wait-after-loss' : k))
        return r ? [[k, r]] : []
      })),
      now,
      learned: was,
      counts: me?.agent.counts ?? null,
      taken,
      drift: view?.drift ?? null,
      found: lost && view?.state === 'ok' && view.answer !== 'kept' ? (adapt?.found ?? null) : null,
      tried: lost && adapt && !adapt.found ? { n: adapt.tried, best: adapt.best } : null,
      test: ex ? 'here' : !s0 ? 'none' : view == null ? (untested ? 'failed' : 'loading') : view.state === 'ok' ? 'here' : view.state,
      past: run,
      run: run && runOf(run),
      testedAt: view?.state === 'ok' ? view.at : null,
      ex,
    }
  }, [me, ex, example, learned, inherited, taught, view, mineRules, told, mine.state, mine.name, mine.its, start.skipped, start.answers, untested])
}

/** Several of its possible rules on the same 30 days: a run for each that's here, why there's none, or nothing yet. */
export type Tries = { of: (c: Change) => Run | null | undefined; why: string | null; busy: boolean }
export function useRuns(ex: Example | null, asked: Change[]): Tries {
  const q = useTryEdits(ex || !asked.length ? null : asked)
  const { data, isPlaceholderData, isError, error } = q
  return useMemo(() => {
    if (ex) return { of: c => (sameEdit(c, editOf(ex.me.agent.learned!.strategy!)) ? runOf(ex.past) : (t => (t ? runOf({ ...t.run, from: ex.past.from, to: ex.past.to }) : null))(ex.tries.find(t => sameEdit(t.change, c)))), why: null, busy: false }
    const here = isPlaceholderData || !data ? [] : data
    const at = (c: Change) => here[asked.findIndex(a => sameEdit(a, c))]
    return {
      of: c => {
        const r = at(c)
        return r ? (r.run ? runOf(r.run) : null) : isError ? null : undefined
      },
      why: isError ? error.message : (here.find(r => !r.run)?.words ?? null),
      busy: !isError && !here.length && asked.length > 0,
    }
  }, [ex, data, isPlaceholderData, isError, error, asked])
}

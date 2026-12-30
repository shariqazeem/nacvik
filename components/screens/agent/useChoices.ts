'use client'

import { useMemo } from 'react'
import { useAccount } from '@/components/app/account'
import { useHx } from '@/components/app/state'
import { MIN_TRADES } from '@/lib/agent/least'
import { setupBy, setupOf } from '@/lib/agent/setups'
import { useKeepInherited, useKeepTaught, useTaught, useTestWords, type WordsRun } from '@/lib/client/agent'
import { failed } from '@/lib/client/failed'
import { useGiveSetup, useSetup, useSetups, useTestOther } from '@/lib/client/setups'
import type { ChartKey } from '@/lib/agent/chartsetup'
import { useReading } from '../money/reading'
import { useRules } from '../rules/useRules'
import { useMine, type Mine } from './mine'
import { chartKeyOf, choicesOf, keyOf, nameOf, NOBODYS, waysOf, type Choice, type FromChart, type Key, type Stands, type Yours } from './setups'

/** What your agent goes by now. One you've just given it counts at once: the account itself says so a moment later. */
export type On = { state: Mine['state']; key: Key | null; name: string; /** On one from your chart, what has to agree with it. */ plus?: string; /** Who passed it on to you, when that's the one. */ from: string | null }

export function useOn(): On {
  const { v, demo } = useHx()
  const account = useAccount()
  const mine = useMine()
  const rules = useRules()
  const given = useTaught().data
  if (demo == null && !account) return { state: v.known ? 'here' : 'loading', key: null, name: nameOf(null), from: null }
  const just = given?.keep === 'given' && (given.at ?? 0) > (rules.taught?.at ?? 0)
  const key = just ? (setupOf(given.words)?.key ?? 'words') : keyOf({ whose: rules.whose, setup: rules.taught?.setup })
  const from = rules.theirs?.name ?? null
  return { state: just ? 'here' : mine.state, key, name: nameOf(key, from), plus: setupBy(key)?.plus, from }
}

const stood = (q: { data?: { run: WordsRun | null; reading?: true }; isError: boolean }): { did: WordsRun | null; stands: Stands } => {
  const did = q.data?.run ?? null
  return { did, stands: did ? 'here' : q.isError || (q.data && !q.data.reading) ? 'failed' : 'trying' }
}

/**
 * Every setup your agent could go by, with what each did on the last 30 days, and giving it one of them. The ones it comes
 * with are tried by the server for everyone. One of yours that it doesn't go by now is tried once you look at it: `open`.
 * `chart`: the one you came with from a chart, in each of its ways: on its own pair, without what stood beside it, and on
 * any pair. They stay among them while you look at others.
 */
export function useChoices(on: On, open: Key | null, chart: ChartKey | null): { all: Choice[]; closed: number; give: (key: Key) => Promise<unknown> } {
  const { v } = useHx()
  const account = useAccount()
  const mine = useMine()
  const rules = useRules()
  const reading = useReading()
  const setups = useSetups()
  const taught = useTaught().data ?? null

  const closed = account ? (mine.me?.you.closed.length ?? 0) : 0
  /** Word for word one of the setups isn't something of your own. */
  const typed = account && taught && !setupOf(taught.words) ? taught : null
  const passed = account ? rules.theirs : null
  const looks = (key: Key) => account && v.preview == null && open === key && on.key !== key
  const words = useTestWords(looks('words') && typed ? typed.id : null)
  const trades = useTestOther(looks('trades') && closed >= MIN_TRADES ? 'trades' : null)
  const theirs = useTestOther(looks('theirs') && passed ? 'theirs' : null)

  const held = account && v.positions().some(p => p.by !== 'agent')
  const yours = useMemo((): Yours => {
    if (!account) return NOBODYS
    return {
      on: on.key,
      now: on.key == null ? null : { did: rules.past, stands: rules.past ? 'here' : rules.test === 'failed' ? 'failed' : 'trying' },
      words: typed && { text: typed.words, ...stood(words) },
      trades: { have: closed, held, reading: reading.first, says: on.key === 'trades' ? rules.headline : (trades.data?.says ?? null), ...(closed >= MIN_TRADES ? stood(trades) : { did: null, stands: 'none' }) },
      theirs: passed && { name: passed.name, says: theirs.data?.says ?? null, ...stood(theirs) },
    }
  }, [account, on.key, rules, typed, words.data, words.isError, closed, held, reading.first, trades.data, trades.isError, passed, theirs.data, theirs.isError]) // eslint-disable-line react-hooks/exhaustive-deps
  /** The one you came with, the one you're looking at first, and the one it goes by when that's another one from a chart. */
  const ways = useMemo(() => waysOf(chart), [chart])
  const [lead = null, next = null, last = null] = useMemo(() => [...ways].sort((a, b) => Number(b === open) - Number(a === open)), [ways, open])
  const goesBy = account ? chartKeyOf(on.key) : null
  const other = goesBy && !ways.includes(goesBy) ? goesBy : null
  const [came, its] = [useSetup(lead), useSetup(other)]
  // One try at a time: the next one waits until the one before is there.
  const there = (q: typeof came) => q.data?.run != null || failed(q)
  const second = useSetup(next, there(came))
  const third = useSetup(last, there(came) && there(second))
  const charts = useMemo(() => {
    const one = (key: ChartKey | null, q: typeof came): FromChart[] => (key ? [{ key, view: q.data ?? null, stands: failed(q) || (q.data && !q.data.run && !q.data.reading) ? 'failed' : 'trying' }] : [])
    return [...ways.flatMap(k => one(k, k === lead ? came : k === next ? second : third)), ...one(other, its)]
  }, [ways, lead, next, other, came.data, came.status, came.fetchStatus, second.data, second.status, second.fetchStatus, third.data, third.status, third.fetchStatus, its.data, its.status, its.fetchStatus]) // eslint-disable-line react-hooks/exhaustive-deps
  const lost = failed(setups)
  const all = useMemo(() => choicesOf(setups.data, lost, yours, charts), [setups.data, lost, yours, charts])

  // ---- giving it one ----
  const setup = useGiveSetup()
  const keep = useKeepTaught()
  const keepTheirs = useKeepInherited()
  const give = async (key: Key) => {
    if (key === 'words') return keep.mutateAsync('given')
    if (key === 'theirs') return keepTheirs.mutateAsync({ keep: 'theirs' })
    if (key !== 'trades') return setup.mutateAsync(key)
    // Whoever's it goes by now steps aside, and yours are what's left.
    if (rules.theirs?.keep === 'theirs') await keepTheirs.mutateAsync({ keep: 'mine' })
    return taught?.keep === 'given' ? keep.mutateAsync('trades') : undefined
  }
  return { all, closed, give }
}

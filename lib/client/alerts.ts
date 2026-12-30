'use client'

import { useCallback, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ChartKey } from '@/lib/agent/chartsetup'
import { alertOn, placeOf, sameMarket, sameWords, standsOn, strays, typedKey, type PriceAlert, type Spot, type TypedKey } from '@/lib/alertplace'
import { post, reach, refused, surely, useSession } from './hooks'
import { ADDRESS, subscriptionOf } from './leave'
import { marksHere, quietFor } from './marks'
import { knows, settleHere, tellHere, turnOnHere } from './push'

/**
 * "Alert me": a notice on your devices when price gets to a level, a zone or a line you drew (lib/alerts.ts), or every time
 * an indicator on your chart gives its signal, or a strategy you typed comes up (lib/setupalerts.ts). No wallet is needed:
 * without one this browser asks for itself, by the address of its own notifications. An alert on a price goes where its mark
 * goes and ends with it: an account's in the same step on the server (app/api/marks), and a browser without a wallet, which
 * keeps its marks itself, says what became of them (`changed`) and holds its alerts against its lines with every reading.
 */

/** One on an indicator's signal: when it last came up (Unix seconds), and which way. */
export type SetupOn = { key: ChartKey; told: number | null; side: 'long' | 'short' | null }
/** One on a strategy you typed: what it says of itself, the pairs it waits on, and what came up on them, each when it last did and which way. */
export type TypedOn = Omit<SetupOn, 'key'> & { key: TypedKey; says: string; pairs: string[]; came: { on: string; at: number; side: 'long' | 'short' }[] }
export const isTyped = (a: SetupOn | TypedOn): a is TypedOn => typedKey(a.key) != null
/** Everything you wait for, on every market. */
export type Standing = { alerts: PriceAlert[]; setups: (SetupOn | TypedOn)[] }
/** The one on these words, however they were read since it was set. */
export const onWords = (all: Pick<Standing, 'setups'>, key: TypedKey | null | undefined): TypedOn | null => (key && all.setups.filter(isTyped).find(a => sameWords(a.key, key))) || null
const NONE: Standing = { alerts: [], setups: [] }
type Answer = Standing & { said?: string; typed?: TypedKey }
/** What a tap is about: a mark on a market, an indicator's signal, or a strategy you typed, by what it goes by until an alert is on it. */
type About = { symbol: string; mark: Spot } | { setup: ChartKey | TypedKey } | { typed: number | string; /** The one on other words that it takes the place of. */ instead?: TypedKey }
const spot = ({ kind, price, price2, t1, t2 }: Spot): Spot => ({ kind, price, price2, t1, t2 })
const IPHONE = 'On iPhone, alerts need Nacvik on your Home Screen: Share, then Add to Home Screen.'
/** What was typed in this tab isn't in the app on the Home Screen, which keeps things of its own. */
const THEN = { typed: 'Type your strategy again there.', else: 'Set it from there.' }

/**
 * What a browser without a wallet has to say goes out one after another, so the server hears of it in the order it happened:
 * a line you move while you're still being asked about notifications comes after the alert on it.
 */
let before: Promise<unknown> = Promise.resolve()
let going = 0
/** What goes out with the next word about your lines: while one is on its way the others gather here, so taking twenty of them away is two requests and not twenty. */
let next: { changes: Change[]; told: Promise<Answer | null> } | null = null
const inTurn = <T,>(work: () => Promise<T>): Promise<T> => {
  // What becomes of a line from here on comes after this, in a word of its own.
  next = null
  going++
  const mine = before.then(work).finally(() => void going--)
  before = mine.catch(() => null)
  return mine
}
/** Longer than the word of a change can take (ms), from another tab of this browser too: said three times, with pauses. */
const HEARD_BY = 45_000

const here = async (): Promise<PushSubscription | null> => ('serviceWorker' in navigator ? subscriptionOf().catch(() => null) : null)

/** What became of a line of yours. `off`: nothing did, you took back the alert on it. `setup`: you took back the one on an indicator. */
type Change = { symbol: string; was: Spot | null; is: Spot | null; off?: true } | { setup: ChartKey | TypedKey }
const takenBack = (c: Change) => 'setup' in c || c.off === true
/** All that the server hasn't answered, the oldest first. */
const unheard = new Set<Change>()
/** What became of lines, said three times without an answer: it goes first in the next word. */
let missed: Change[] = []
const drawn = (changes: Change[], endpoint: string, ms?: number) => post<Answer>('/api/alerts', { action: 'drawn', changes, endpoint }, { ms, last: true })
/** Everybody with a change in it gets its answer: null when nobody here gets notices. `first`: whoever says what there is to say about it. */
export function sayDrawn(c: Change): { told: Promise<Answer | null>; first: boolean } {
  unheard.add(c)
  if (next) {
    next.changes.push(c)
    return { told: next.told, first: false }
  }
  const changes = [c]
  const told = inTurn(async () => {
    if (next?.changes === changes) next = null
    const all = [...missed, ...changes]
    const settled = (left: Change[]) => {
      missed = left
      for (const x of all) if (!left.includes(x)) unheard.delete(x)
    }
    const sub = await here()
    if (!sub) return settled([]), null
    try {
      const a = await surely(() => drawn(all, sub.endpoint, 10_000))
      settled([])
      return a
    } catch (e) {
      // An alert you took back is still on then, and you're told so. Said later, it could end one you've set anew meanwhile.
      settled(refused(e) ? [] : all.filter(c => !takenBack(c)))
      throw e
    }
  })
  next = { changes, told }
  return { told, first: true }
}
/** What nobody heard, once more, by whoever has the turn. Before a new alert is asked for: a line you took away mustn't take along the alert on one you've drawn there since. */
export async function sayMissed(endpoint: string) {
  const all = missed
  if (!all.length) return
  await drawn(all, endpoint, 10_000).catch(e => {
    if (!refused(e)) throw e
  })
  missed = []
  for (const x of all) unheard.delete(x)
}
/** You close the page with some of it unsaid: it goes out now, in one last request that outlives the page. Heard twice, it does no harm. */
function sayLast() {
  let address: string | null = null
  try {
    address = localStorage.getItem(ADDRESS)
  } catch {
    // A private window that keeps nothing.
  }
  if (unheard.size && address) void drawn([...unheard], address).catch(() => null)
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', sayLast)

async function read(wallet: string | null): Promise<Standing> {
  await settleHere().catch(() => null)
  if (wallet) {
    await tellHere(wallet)
    const r = await reach('/api/alerts', { cache: 'no-store' })
    if (!r.ok) throw new Error('alerts')
    return (await r.json()) as Standing
  }
  // Without a wallet nothing is asked of the server until this browser gets notifications: before that there can't be any.
  const sub = await here()
  if (!sub) return NONE
  const { endpoint } = sub
  const all = await post<Standing>('/api/alerts', { action: 'list', endpoint })
  // One whose line went while the server couldn't be told goes too, once nothing can still be on its way.
  if (!going && quietFor() > HEARD_BY) {
    const lost = strays(all.alerts, marksHere())
    if (lost.length) void inTurn(() => drawn(lost.map(a => ({ symbol: a.symbol, was: spot(a), is: null })), endpoint, 10_000)).catch(() => null)
  }
  return all
}

/** On every page, for whoever may wait for something: asking for it says that you're still here, and all of it goes on for thirty days from now (lib/alerts.ts, keepAlerts). */
export function useStillHere() {
  const session = useSession()
  const wallet = session.data?.wallet ?? null
  useQuery({ queryKey: ['alerts', wallet], queryFn: () => read(wallet), enabled: session.isSuccess, staleTime: 3_600_000, refetchOnWindowFocus: true })
}

/** `on`: not in an example, where nothing is kept. `say`: what there is to tell you beside the chart. */
export function useAlerts(symbol: string, on: boolean, price: number | null, say: (words: string) => void) {
  const wallet = useSession().data?.wallet ?? null
  const qc = useQueryClient()
  const key = useMemo(() => ['alerts', wallet], [wallet])
  const q = useQuery({
    queryKey: key,
    enabled: on,
    queryFn: () => read(wallet),
    staleTime: 30_000,
    // Another of your devices or tabs can have set one. Sooner while some stand: a bell goes soon after it rang.
    refetchOnWindowFocus: true,
    refetchInterval: x => (x.state.data && (x.state.data.alerts.length || x.state.data.setups.length) ? 20_000 : 60_000),
  })
  const all = (on && q.data) || NONE
  /** The ones on the market you're at. */
  const list = useMemo(() => all.alerts.filter(a => sameMarket(a.symbol, symbol)), [all, symbol])
  const now = useRef({ price, say })
  now.current = { price, say }

  const got = useCallback(
    async ({ alerts, setups, said }: Answer, first = true) => {
      // A reading that was asked for before this knows nothing of it.
      await qc.cancelQueries({ queryKey: key })
      qc.setQueryData<Standing>(key, { alerts, setups })
      if (said && first) now.current.say(said)
    },
    [qc, key],
  )
  const ask = useCallback(
    async (about: About) => {
      // Straight from the tap: only then the browser asks you, the first time.
      const turned = turnOnHere(`${IPHONE} ${'typed' in about ? THEN.typed : THEN.else}`).then(
        sub => ({ sub, why: null }),
        (why: Error) => ({ sub: null, why }),
      )
      const send = async () => {
        const { sub, why } = await turned
        if (why) {
          // Signed in, it can still ring on your other devices. This one may be among them, from before it was blocked here.
          await settleHere().catch(() => null)
          const others = wallet ? await reach('/api/push', { cache: 'no-store' }).then(r => r.json() as Promise<{ browsers?: number }>).then(b => (b.browsers ?? 0) > 0, () => false) : false
          if (!others) throw why
        }
        if (sub && !wallet) await sayMissed(sub.endpoint)
        const a = await post<Answer>('/api/alerts', { action: 'set', ...about, ...(sub ? { subscription: sub.toJSON(), lines: marksHere() } : {}) }, { ms: 25_000 })
        if (sub) knows(sub.endpoint)
        return { a, why }
      }
      const { a, why } = await (wallet ? send() : inTurn(send)).catch(e => {
        // Its line may have been moved meanwhile: the chart shows where to by the time you've read so.
        if ('mark' in about) void qc.invalidateQueries({ queryKey: ['marks', wallet, about.symbol] })
        throw e
      })
      await got(a)
      if (why) now.current.say(`It rings on your other devices, not here. ${why.message}`)
      else if (wallet) void qc.invalidateQueries({ queryKey: ['push', wallet] })
      return a.typed ?? null
    },
    [got, qc, wallet],
  )
  /** Taken back with a tap. Without a wallet it's among what became of your lines, so it holds for the place the line has by then, and is said as the page closes. */
  const back = useCallback(
    async (about: Exclude<About, { typed: unknown }>) => {
      if (wallet) return got(await post<Answer>('/api/alerts', { action: 'off', ...about }, { ms: 25_000, last: true }))
      const { told, first } = sayDrawn('mark' in about ? { symbol: about.symbol, was: about.mark, is: null, off: true } : about)
      const a = await told
      // No notifications here any more: nothing can ring, and a reading says so.
      await (a ? got(a, first) : qc.invalidateQueries({ queryKey: key }))
    },
    [got, key, qc, wallet],
  )
  const set = useCallback((m: Spot) => ask({ symbol, mark: spot(m) }), [ask, symbol])
  const off = useCallback((m: Spot, on = symbol) => back({ symbol: on, mark: spot(m) }), [back, symbol])
  /** The same for an indicator's signal. */
  const hear = useCallback((setup: ChartKey) => ask({ setup }), [ask])
  const unhear = useCallback((setup: ChartKey | TypedKey) => back({ setup }), [back])
  /** And for a strategy you typed. Answers with the key it goes by from then on. `instead`: you changed your words, and it goes along to these. */
  const hearWords = useCallback((typed: number | string, instead?: TypedKey) => ask({ typed, instead }), [ask])
  /** Those words were read anew: the alert that's on them already goes by this reading. Nothing is asked of you. */
  const followWords = useCallback(
    async (typed: number | string) => {
      const send = async () => post<Answer>('/api/alerts', { action: 'follow', typed, endpoint: wallet ? undefined : (await here())?.endpoint }, { ms: 25_000 })
      await got(await (wallet ? send() : inTurn(send)))
    },
    [got, wallet],
  )
  /** A mark this browser keeps was moved, taken away (no `is`), or brought back by an undo (no `was`). Said whether or not this page knows of an alert on it: another tab may. */
  const changed = useCallback(
    async (was: Spot | null, is: Spot | null) => {
      const had = was && alertOn((qc.getQueryData<Standing>(key) ?? NONE).alerts.filter(a => sameMarket(a.symbol, symbol)), was)
      // Another line holds it too.
      if (!is && had && marksHere(symbol).some(m => standsOn(had, m))) return
      const place = is && placeOf(is, now.current.price)
      const { told, first } = sayDrawn({ symbol, was: was && spot(was), is: is && spot(is) })
      if (had && place) {
        // Seen at once: its bell never lags behind the line.
        await qc.cancelQueries({ queryKey: key })
        qc.setQueryData<Standing>(key, s => s && { ...s, alerts: s.alerts.map(x => (x.id === had.id ? { ...x, price2: null, t1: null, t2: null, ...place } : x)) })
      }
      try {
        const a = await told
        if (a) await got(a, first)
      } catch {
        // Its line is gone from where it stands: a later reading ends it, and until then nothing says that it's on.
        if (had) qc.setQueryData<Standing>(key, s => s && { ...s, alerts: s.alerts.filter(x => x.id !== had.id) })
        void qc.invalidateQueries({ queryKey: key })
        if (had && is) now.current.say('Its alert didn’t go along. Set it again.')
      }
    },
    [got, qc, key, symbol],
  )
  return { /** They've been read. */ known: on && q.data != null, list, all, set, off, hear, unhear, hearWords, followWords, changed, say }
}
export type Alerts = ReturnType<typeof useAlerts>

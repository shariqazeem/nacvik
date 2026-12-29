'use client'

import { useCallback, useMemo, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { alertOn, placeOf, sameMarket, standsOn, strays, type PriceAlert, type Spot } from '@/lib/alertplace'
import { post, reach, refused, surely, useSession } from './hooks'
import { ADDRESS, subscriptionOf } from './leave'
import { marksHere, quietFor } from './marks'
import { knows, settleHere, tellHere, turnOnHere } from './push'

/**
 * "Alert me": a notice on your devices when price gets to a level, a zone or a line you drew (lib/alerts.ts). No wallet is
 * needed: without one this browser asks for itself, by the address of its own notifications. An alert goes where its mark
 * goes and ends with it: an account's in the same step on the server (app/api/marks), and a browser without a wallet, which
 * keeps its marks itself, says what became of them (`changed`) and holds its alerts against its lines with every reading.
 */

const NONE: PriceAlert[] = []
type Answer = { alerts: PriceAlert[]; said?: string }
const spot = ({ kind, price, price2, t1, t2 }: Spot): Spot => ({ kind, price, price2, t1, t2 })
const IPHONE = 'On iPhone, alerts need Nacvik on your Home Screen: Share, then Add to Home Screen. Set it from there.'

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

/** What became of a line of yours. `off`: nothing did, you took back the alert on it. */
type Change = { symbol: string; was: Spot | null; is: Spot | null; off?: true }
/** All that the server hasn't answered, the oldest first. */
const unheard = new Set<Change>()
/** Those of them that were said three times and got no answer: they go first in the next word. */
let missed: Change[] = []
const drawn = (changes: Change[], endpoint: string, ms?: number) => post<Answer>('/api/alerts', { action: 'drawn', symbol: changes[0].symbol, changes, endpoint }, { ms, last: true })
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
      settled(refused(e) ? [] : all)
      throw e
    }
  })
  next = { changes, told }
  return { told, first: true }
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

async function read(wallet: string | null, symbol: string): Promise<PriceAlert[]> {
  await settleHere().catch(() => null)
  if (wallet) {
    await tellHere(wallet)
    const r = await reach(`/api/alerts?symbol=${encodeURIComponent(symbol)}`, { cache: 'no-store' })
    if (!r.ok) throw new Error('alerts')
    return ((await r.json()) as Answer).alerts
  }
  // Without a wallet nothing is asked of the server until this browser gets notifications: before that there can't be any.
  const sub = await here()
  if (!sub) return NONE
  const { endpoint } = sub
  const { alerts } = await post<Answer>('/api/alerts', { action: 'list', endpoint })
  // One whose line went while the server couldn't be told goes too, once nothing can still be on its way.
  if (!going && quietFor() > HEARD_BY) {
    const lost = strays(alerts, marksHere())
    if (lost.length) void inTurn(() => drawn(lost.map(a => ({ symbol: a.symbol, was: spot(a), is: null })), endpoint, 10_000)).catch(() => null)
  }
  return alerts.filter(a => sameMarket(a.symbol, symbol))
}

/** `on`: not in an example, where nothing is kept. `say`: what there is to tell you beside the chart. */
export function useAlerts(symbol: string, on: boolean, price: number | null, say: (words: string) => void) {
  const wallet = useSession().data?.wallet ?? null
  const qc = useQueryClient()
  const key = useMemo(() => ['alerts', wallet, symbol], [wallet, symbol])
  const q = useQuery({
    queryKey: key,
    enabled: on,
    queryFn: () => read(wallet, symbol),
    staleTime: 30_000,
    // Another of your devices or tabs can have set one. Sooner while some stand: a bell goes soon after it rang.
    refetchOnWindowFocus: true,
    refetchInterval: x => (x.state.data?.length ? 20_000 : 60_000),
  })
  const list = (on && q.data) || NONE
  const now = useRef({ price, say })
  now.current = { price, say }

  const got = useCallback(
    async ({ alerts, said }: Answer, first = true) => {
      // A reading that was asked for before this knows nothing of it.
      await qc.cancelQueries({ queryKey: key })
      qc.setQueryData(key, alerts)
      if (said && first) now.current.say(said)
    },
    [qc, key],
  )
  const set = useCallback(
    async (m: Spot) => {
      // Straight from the tap: only then the browser asks you, the first time.
      const turned = turnOnHere(IPHONE).then(
        sub => ({ sub, why: null }),
        (why: Error) => ({ sub: null, why }),
      )
      const ask = async () => {
        const { sub, why } = await turned
        if (why) {
          // Signed in, it can still ring on your other devices. This one may be among them, from before it was blocked here.
          await settleHere().catch(() => null)
          const others = wallet ? await reach('/api/push', { cache: 'no-store' }).then(r => r.json() as Promise<{ browsers?: number }>).then(b => (b.browsers ?? 0) > 0, () => false) : false
          if (!others) throw why
        }
        const a = await post<Answer>('/api/alerts', { action: 'set', symbol, mark: spot(m), ...(sub ? { subscription: sub.toJSON(), lines: marksHere() } : {}) }, { ms: 25_000 })
        if (sub) knows(sub.endpoint)
        return { a, why }
      }
      const { a, why } = await (wallet ? ask() : inTurn(ask)).catch(e => {
        // It may have been moved meanwhile: the chart shows where to by the time you've read so.
        void qc.invalidateQueries({ queryKey: ['marks', wallet, symbol] })
        throw e
      })
      await got(a)
      if (why) now.current.say(`It rings on your other devices, not here. ${why.message}`)
      else if (wallet) void qc.invalidateQueries({ queryKey: ['push', wallet] })
    },
    [got, qc, wallet, symbol],
  )
  /** Taken back with a tap. */
  const off = useCallback(
    async (m: Spot) => {
      if (wallet) return got(await post<Answer>('/api/alerts', { action: 'off', symbol, mark: spot(m) }, { ms: 25_000, last: true }))
      // Among what became of your lines, so it holds for the place the line has by then, and is said as the page closes.
      const { told, first } = sayDrawn({ symbol, was: spot(m), is: null, off: true })
      const a = await told
      if (a) await got(a, first)
    },
    [got, wallet, symbol],
  )
  /** A mark this browser keeps was moved, taken away (no `is`), or brought back by an undo (no `was`). Said whether or not this page knows of an alert on it: another tab may. */
  const changed = useCallback(
    async (was: Spot | null, is: Spot | null) => {
      const had = was && alertOn(qc.getQueryData<PriceAlert[]>(key) ?? NONE, was)
      // Another line holds it too.
      if (!is && had && marksHere(symbol).some(m => standsOn(had, m))) return
      const place = is && placeOf(is, now.current.price)
      const { told, first } = sayDrawn({ symbol, was: was && spot(was), is: is && spot(is) })
      if (had && place) {
        // Seen at once: its bell never lags behind the line.
        await qc.cancelQueries({ queryKey: key })
        qc.setQueryData<PriceAlert[]>(key, l => l?.map(x => (x.id === had.id ? { ...x, price2: null, t1: null, t2: null, ...place } : x)))
      }
      try {
        const a = await told
        if (a) await got(a, first)
      } catch {
        // Its line is gone from where it stands: a later reading ends it, and until then nothing says that it's on.
        if (had) qc.setQueryData<PriceAlert[]>(key, l => l?.filter(x => x.id !== had.id))
        void qc.invalidateQueries({ queryKey: key })
        if (had && is) now.current.say('Its alert didn’t go along. Set it again.')
      }
    },
    [got, qc, key, symbol],
  )
  return { list, set, off, changed, say }
}
export type Alerts = ReturnType<typeof useAlerts>

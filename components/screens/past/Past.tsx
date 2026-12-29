'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useHx } from '@/components/app/state'
import { PHONE, stage, useRing, useStage, type At, type RingIn, type Scene } from '@/components/stage'
import { priceWords, type Handle, type OnChart, type Part, type Phase, type Said } from '@/components/stage/chart'
import { Back, Btn, cx, Do, Go, Main, Next, Page, Slide, TextLink, tell, useTo, vars, wrong, X } from '@/components/ui/kit'
import { EDIT, editOf } from '@/lib/agent/edit'
import { verdictOf } from '@/lib/agent/judge'
import { PROVE_TRADES } from '@/lib/agent/readiness'
import type { Count } from '@/lib/agent/since'
import { useKeepEdit, usePast, useTryEdits, useWouldYou } from '@/lib/client/agent'
import { usd } from '@/lib/client/format'
import { useNews } from '@/lib/client/news'
import { fromView, money } from '@/lib/client/replay'
import { whatIfsOf } from '@/lib/course/whatif'
import { FRAME_MS, type Candle, type Frame } from '@/lib/markets/types'
import { isDay } from './day'
import { useDays } from './days'
import { bare, forHow, justPast, levelsThen, lineOf, lineWorth, ranOf, wayOf, would, worthThen, type Changed, type Ran, type Way, type Would } from './play'
import { Reel, useReel } from './reel'
import { asRule, ruleOf, type Made } from './rule'
import { byOf, only, useTrades, type Trade, type Trades } from './trades'
import { useDayTrades } from './useDayTrades'
import { useWindow, type Lost } from './useWindow'
import { address, count, ended, leftThen, moneyOf, sideWords, wholeWords, within } from './words'
import './past.css'

/**
 * One trade, laid back on the candles it came from. It plays once when you come to it, and then it's yours to change: pull
 * its stop, its target or where it went in, or change its leverage, and the number says what that would have made. A change
 * can become a rule, but never unseen: beside it stands what the same change did on the last 30 days.
 *
 * A trade can be months older than any candle, and the exchange can be slow or gone. Then its own line stands there alone, on
 * the same chart, and still plays; only what might have been needs candles.
 *
 * Its newest practice trade asks before it tells: it stands at its entry, with the rest not drawn, until you say whether
 * you'd have taken it.
 */

const nameOf = (by: Trade['by'], t: Trades) => (by === 'giver' ? `From ${t.given?.name ?? 'them'}` : by === 'you' ? (t.theirs ? 'Its trader’s' : 'Yours') : by === 'practice' ? 'Its practice' : t.example ? 'Its trade' : 'Its real trade')
/** Whose trades the list shows, as its address says it. */
const listOf = (by: Trade['by'], t: Trades) => (by === 'giver' ? 'theirs' : by === 'practice' ? null : by === 'real' ? 'real' : t.theirs ? 'trader' : 'yours')
/** Where the way back from one leads. A practice day has no list: its trades are where you made them. */
const listIn = (by: Trade['by'], t: Trades, which: string | null = null) => (t.day ? '/trade' : address(`${t.base}/trades`, { of: listOf(by, t), only: which }))
/** The most leverage to try it with. */
const MOST = 10
/** How close a line in your hand comes to a level, or to where it was, before it sticks: pixels. */
const STICK = 9

const still = () => typeof window === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function Past() {
  const id = usePathname()?.split('/').pop() ?? ''
  const [t, { ring }, day] = [useTrades(), useRing(), useDayTrades()]
  return isDay(id) ? <PastOf {...day} /> : <PastOf t={t} ring={ring} />
}

/** Anyone's: yours, or a public agent's (../public), which plays back and can be pulled at, and keeps no rule from it. */
export function PastOf({ t, ring }: { t: Trades; ring: RingIn | null }) {
  const id = usePathname()?.split('/').pop() ?? ''
  const which = useSearchParams().get('only')
  const { you, practice, before, real, giver } = t
  const all = useMemo(() => [you, practice, before, real, giver], [you, practice, before, real, giver])
  const list = useMemo(() => {
    const own = all.find(l => l.some(x => x.id === id)) ?? []
    const kept = only(own, which)
    return kept.some(x => x.id === id) ? kept : own
  }, [all, id, which])
  const k = list.findIndex(x => x.id === id)

  if (k >= 0 && list[k].view) return <One trade={list[k]} list={list} k={k} which={only(list, which).length === list.length ? which : null} t={t} ring={ring} />
  return <Missing key={id} id={id} t={t} ring={ring} />
}

/** How long a trade that has just closed is given to get here: a notice opens its address before the account has it. */
const COMES = 2 * 60_000
/** The number in its address. Later trades have higher ones. */
const numberOf = (id: string) => parseInt(id.slice(1), 10)

/**
 * It isn't here yet, or not any more. Whose it is stands in its address, so its name is there before it is. The account is
 * read again every few seconds, so one that's on its way comes by itself, and until it has had its time this only says that
 * it's being looked for.
 */
function Missing({ id, t, ring }: { id: string; t: Trades; ring: RingIn | null }) {
  const { v, demo } = useHx()
  const by = t.day ? 'you' : byOf(id)
  const mine = !t.theirs && by !== 'giver'
  const state = by === 'giver' && t.given ? t.given.state : t.state
  const open = t.open[by].find(x => x.id === id)
  const here = by === 'practice' ? [...t.practice, ...t.before] : t[by]
  /** It's in the list, and too little of it came to play it back. */
  const little = here.some(x => x.id === id)
  /** Somebody who isn't in, or no longer is: it can well be theirs. */
  const stranger = t.example && !demo
  // Only the newest 100 are sent, so one from before those isn't coming. An example gets no new ones, and nor does a link nobody adds to.
  const older = (t.more[by] || (by === 'practice' && t.cut)) && numberOf(id) < Math.min(...here.map(x => numberOf(x.id)))
  const may = !t.example && !t.day && (mine || (by === 'giver' && !!t.given?.follows)) && !older && !little
  const [waited, setWaited] = useState(0)
  useEffect(() => {
    const waits = [900, COMES].map((ms, i) => setTimeout(() => setWaited(i + 1), ms))
    return () => waits.forEach(clearTimeout)
  }, [])
  const looks = state === 'loading' ? waited > 0 : state === 'here' && !open && may && waited < 2
  const words =
    state === 'failed' ? `${by === 'giver' ? 'Their' : 'Your'} trades didn’t load. Trying again.`
    : looks ? 'Looking for it.'
    : open ? 'It’s still open.'
    : little ? 'Too little of that trade came to play it back.'
    : t.example ? 'That trade isn’t in the example.'
    : t.day ? 'That trade isn’t in this browser.'
    : mine && older ? 'That trade isn’t in your newest 100.'
    : 'That trade isn’t here.'
  useStage({ place: 'past', ring, to: useAgent(t) })
  return (
    <Page className="past">
      <div className="its">
        <b>{t.theirs ? <Go href={t.base}>{t.name}</Go> : nameOf(by, t)}</b>
      </div>
      {(state !== 'loading' || looks) && (
        <div className="none" role="status">
          <p className="lead">{words}</p>
          {state === 'here' && looks && <p className="sub">One that has just closed can take a minute to get here.</p>}
          {state === 'here' && stranger && <p className="sub">If it’s yours, connect your wallet to see it.</p>}
        </div>
      )}
      <Do>
        {state !== 'loading' && (
          <Main>
            {open ? (
              <Btn href={address('/trade', { m: open.marketId })}>Watch it</Btn>
            ) : stranger ? (
              <Btn onPress={() => v.connect()}>Connect wallet</Btn>
            ) : (
              <Btn href={listIn(by, t)}>{t.day ? 'Trade' : 'All trades'}</Btn>
            )}
          </Main>
        )}
      </Do>
    </Page>
  )
}

/** Where a tap on the ring goes. */
const useAgent = (t: Trades) => useMemo(() => ({ href: t.base, words: t.theirs ? `${t.name}, its page` : 'Your agent' }), [t.base, t.theirs, t.name])

/** What you've done with this one. Another trade starts afresh. */
type Did = {
  id: string
  change: Changed
  /** The line in your hand, the change there was before it, and how far the chart went then: nothing on it moves under your finger. */
  held: { part: Part; was: Changed; end: number } | null
  /** The rule it became, as it was when you kept it: once your account is read again, it's just how it trades. */
  kept: Made | null
  /** What keeping it did to its practice count. */
  count: Count
  /** Your answer to "Would you have taken it?" */
  taken: boolean | null
}
const afresh = (id: string): Did => ({ id, change: {}, held: null, kept: null, count: null, taken: null })

function One({ trade, list, k, which, t, ring }: { trade: Trade; list: Trade[]; k: number; which: string | null; t: Trades; ring: RingIn | null }) {
  const h = useHx()
  const to = useTo()
  const router = useRouter()
  const { id, by, symbol, side } = trade
  const view = trade.view!
  const { theirs } = t
  const yours = by === 'you' && !theirs
  const foreign = theirs || by === 'giver'
  /** What you change here can be a rule: your trade, or your agent's. Never one of somebody else's, and a practice day has no agent to keep it. */
  const keeps = !foreign && !t.day

  const [all, setAll] = useState(() => afresh(id))
  const did = all.id === id ? all : afresh(id)
  const { change, held, kept } = did
  const set = useCallback((next: Partial<Did> | ((d: Did) => Partial<Did>)) => setAll(was => {
    const d = was.id === id ? was : afresh(id)
    return { ...d, ...(typeof next === 'function' ? next(d) : next) }
  }), [id])

  // ---- what happened, and what would have ----
  const ran = useMemo(() => ranOf(view)!, [view])
  const { tf, candles, lost, again } = useWindow({ id, marketId: trade.marketId, from: ran.from, to: ran.to })
  // The exchange takes its time: the trade's own line doesn't wait for it.
  const [late, setLate] = useState<string | null>(null)
  const alone = !candles && (lost != null || late === id)
  const asks = trade.asks && did.taken == null
  const levels = useMemo(() => (candles ? levelsThen(ran, candles, tf, view.context ?? {}) : []), [ran, candles, tf, view.context])
  const changed = Object.keys(change).length > 0
  const alt = useMemo(() => (changed && candles ? would(ran, candles, tf, change) : null), [ran, candles, tf, change, changed])
  const line = useMemo(() => lineOf(ran, trade.path), [ran, trade.path])
  const way = useMemo(() => (candles ? wayOf(ran.from, ran.entry, ran.to, ran.exit, candles, tf) : alone ? line : null), [ran, candles, tf, alone, line])
  /** Its way is known, and not only where it went in and where it came out. */
  const plays = way != null && (candles != null || line.length > 2)
  const altWay = useMemo(() => (alt && candles ? wayOf(alt.from, alt.entry, alt.at, alt.price, candles, tf) : null), [alt, candles, tf])
  const end = held ? held.end : Math.max(ran.to, alt?.at ?? 0)

  // ---- playing it ----
  const [reel] = useState(() => {
    const r = new Reel()
    if (!still()) r.set(0)
    return r
  })
  const come = useRef(false)
  useEffect(() => {
    if (come.current || asks || !(candles || alone)) return
    come.current = true
    // What was waited for has its result at once: a slow exchange never keeps that from you.
    if (plays && (candles || lost === 'old' || lost === 'none') && !still()) reel.play(0, 2300, 420)
    else reel.set(1)
  }, [candles, alone, lost, plays, asks, reel])
  useEffect(() => {
    if (candles || lost) return
    const wait = setTimeout(() => setLate(id), 1600)
    return () => clearTimeout(wait)
  }, [id, candles, lost])
  const here = useRef(id)
  useEffect(() => {
    if (here.current === id) return
    here.current = id
    come.current = !asks
    reel.set(asks ? 0 : 1)
  }, [id, asks, reel])
  useEffect(() => () => (reel.stop(), void (come.current = false)), [reel])
  const play = useCallback(() => {
    if (still()) return reel.set(1)
    // Asked for before its candles are here: it plays when they come.
    if (!plays) return void (come.current = false)
    reel.play(0, 2300)
  }, [reel, plays])

  // ---- a line in your hand ----
  const at = useRef<At | null>(null)
  useEffect(() => stage.follow(a => void (at.current = a)), [])
  const hold = useCallback(
    (part: Part, price: number) => {
      const on = at.current
      if (!on) return price
      const was = part === 'entry' ? ran.entry : ran[part]
      const spots = [was, ...levels.map(l => (part === 'stop' ? justPast(ran.side, l.price) : l.price))]
      let best = price
      let near = STICK
      for (const p of spots) {
        const by = p == null ? Infinity : Math.abs(on.y(p) - on.y(price))
        if (by < near) [best, near] = [p!, by]
      }
      return best
    },
    [ran, levels],
  )
  const pulled = (phase: Phase, part: Part, price: number) => {
    if (phase === 'cancel') return set(d => ({ change: d.held?.was ?? d.change, held: null }))
    const was = part === 'entry' ? ran.entry : ran[part]
    set(d => {
      const { [part]: _, skip: __, ...rest } = d.change
      const next: Changed = was != null && Math.abs(price / was - 1) < 1e-6 ? rest : { ...rest, [part]: price }
      return { change: next, kept: null, held: phase === 'end' ? null : (d.held ?? { part, was: d.change, end }) }
    })
    if (phase === 'start') reel.set(1)
  }
  const undo = useCallback(() => (set({ change: {}, kept: null, held: null }), reel.set(1)), [set, reel])
  const change1 = (c: Changed) => (set({ change: c, kept: null }), reel.set(1))

  // ---- the trades beside it ----
  const other = useMemo(() => {
    // Theirs have nothing to do with where you were just then.
    if (by === 'giver') return null
    const near = (by === 'you' ? [...t.practice, ...t.real] : t.you).filter(o => o.marketId === trade.marketId && o.view && !o.asks)
    const both = (o: Trade) => Math.min(o.closedAt!, trade.closedAt!) - Math.max(o.at, trade.at)
    return near.filter(o => both(o) > 0).sort((a, b) => both(b) - both(a))[0] ?? null
  }, [by, t.practice, t.real, t.you, trade])
  const others = useMemo((): OnChart[] => {
    const o = other && ranOf(other.view!)
    if (!o || !(candles || alone) || asks) return []
    return [{ kind: 'past', by: other.by === 'you' ? 'you' : 'agent', real: other.by === 'real', id: other.id, side: o.side, entry: o.entry, stop: null, target: null, openedAt: o.from, closedAt: o.to, exit: o.exit, path: candles ? wayOf(o.from, o.entry, o.to, o.exit, candles, tf) : lineOf(o, other.path) }]
  }, [other, candles, alone, tf, asks])

  // ---- one before, one after, and the keys ----
  const listAt = listIn(by, t, which)
  const step = useCallback(
    (by: 1 | -1) => {
      const next = list[k - by]
      if (next) window.history.replaceState(null, '', to(address(`${t.base}/trades/${next.id}`, { only: which })))
    },
    [list, k, to, which, t.base],
  )
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('.nv[data-menu]')) return
      const el = e.target as HTMLElement
      if (e.key === 'Escape') return changed ? undo() : router.push(to(listAt))
      if (el.closest?.('input, textarea, [role=slider], [role=radiogroup]') && !(e.key === ' ' && el.closest('.scrub'))) return
      if (e.key === 'ArrowLeft') step(-1)
      else if (e.key === 'ArrowRight') step(1)
      else if (e.key === ' ' && !el.closest?.('button, a, [role=slider]') && !asks && plays) {
        if (reel.playing) reel.stop()
        else reel.play(reel.at() < 1 ? reel.at() : 0)
      } else return
      e.preventDefault()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [changed, undo, router, to, listAt, step, asks, plays, reel])

  // The one its news is about is on screen: it's no news any more.
  const { news, read } = useNews()
  const newest = keeps && news?.kind === 'closed' && by === (news.by === 'you' ? 'you' : 'real') && news.trade.id === view.id
  useEffect(() => {
    if (newest) read()
  }, [newest, read])

  // ---- a change becomes a rule ----
  const past = usePast()
  const now = useMemo(() => (t.day ? null : (past.data?.now ?? (t.rules ? editOf(t.rules) : null))), [past.data?.now, t.rules, t.day])
  const made = changed && !held && !foreign ? ruleOf(ran, change, { yours, now, counts: h.v.me?.agent.counts, levels, withTrend: view.context?.withTrend, move1h: view.context?.move1h }) : null
  const rule = typeof made === 'object' ? made : null
  const tries = useTryEdits(rule?.edit && now && !t.example ? [now, rule.edit] : null)
  const keepEdit = useKeepEdit()
  /** It has practised the rules it has, so there's a count to start again. */
  const practised = !t.example && (h.readiness?.practice.n ?? 0) > 0
  const keep = async () => {
    if (!rule) return
    let count: Count = null
    if (!t.example) {
      if (rule.edit) count = (await keepEdit.mutateAsync(rule.edit)).count
      for (const r of rule.list) if (!(await h.makeRule(view.id, asRule(r), r))) return
    }
    set({ kept: rule, count: practised ? count : null })
  }

  // ---- would you have taken it ----
  const ask = useWouldYou()
  const answer = (taken: boolean) => {
    set({ taken })
    come.current = true
    if (still() || !plays) reel.set(1)
    else reel.play(0, 2600, 300)
    ask.mutateAsync({ positionId: view.id, would: taken }).catch(e => (tell(wrong(e), 'error'), set({ taken: null }), reel.set(0)))
  }
  const verdict = verdictOf(view.context)
  const said = did.taken ?? (verdict ? verdict === 'yes' : null)

  // What it says of a trade of yours: the change it would have made, from what stood on the chart when you went in.
  const pick = useMemo(() => (yours && candles ? pickOf(view, candles, tf) : null), [yours, view, candles, tf])

  const say = (q: Handle): Said => {
    if (q.key === 'entry') return { name: 'Where it goes in', value: priceWords(q.price), words: change.entry != null ? 'In here' : '' }
    const n = lineWorth(ran, q.price, change)
    const name = q.key === 'stop' ? 'Stop' : 'Target'
    const words = `${n < 0 ? 'lose' : 'make'} ${usd(Math.abs(n))}`
    return { name, value: `${priceWords(q.price)}, ${words}`, words: `${name}, ${words}`, good: n >= 0 }
  }

  const why = <Why trade={trade} said={said} other={other} t={t} />
  const lines: Lines = { ran, way: alt && altWay ? altWay : plays ? way : null, alt, change, end, money: t.day ? 'Practice money' : moneyOf(by, t.example), theirs: foreign }
  const because = alone && <Because symbol={symbol} lost={lost} again={again} />
  return (
    <Page className="past" data-asks={asks ? '' : undefined} data-bare={asks || candles ? undefined : ''}>
      <Staged reel={reel} trade={trade} ran={ran} tf={tf} candles={candles} way={way} alone={alone} alt={alt} change={change} end={end} asks={asks} levels={levels} others={others} hold={hold} say={say} pulled={pulled} ring={ring} t={t} />
      {/* A line has no candle to read out: it lies over the chart, and under all you can press. */}
      {alone && <i className="unread" aria-hidden />}
      <div className="head">
        <b className="market">{sideWords(symbol, side)}</b>
        <When reel={reel} ran={ran} end={end} />
      </div>

      <div className="its">
        {/* A stranger who comes here by a link has to read whose agent this is. The list is in the line under it, then. */}
        <b>
          <Go href={theirs ? t.base : listAt}>{theirs ? t.name : nameOf(by, t)}</Go>
        </b>
        <div className="steps">
          <span>
            <button type="button" aria-label="The one before" disabled={k === list.length - 1} onClick={() => step(-1)}>
              <Back />
            </button>
            <i className="num">
              {theirs && (
                <>
                  <Go className="link" href={listAt}>
                    {nameOf(by, t)}
                  </Go>
                  {', '}
                </>
              )}
              {list.length - k} of {list.length}
              {which && (which === 'won' || which === 'lost' ? ` ${which}` : ` on ${which}`)}
            </i>
            <button type="button" aria-label="The next one" disabled={k === 0} onClick={() => step(1)}>
              <Next />
            </button>
          </span>
        </div>
        <div className="why wide">{why}</div>
      </div>

      {asks && because && (
        <div className="none">
          <p className="lead">{because}</p>
        </div>
      )}

      {!asks && plays && (
        <div className="foot">
          <Scrub reel={reel} lines={lines} />
        </div>
      )}

      <Do>
        <div className="order">
          {asks ? (
            <>
              <div className="why tall">{why}</div>
              <h2>Would you have taken it?</h2>
              <p>
                <b>Practice money</b>, {money(ran.margin)} at {ran.lev}×
              </p>
              {ran.stop != null && (
                <p className="num">
                  It risks {usd(-lineWorth(ran, ran.stop))}
                  {ran.target != null && ` to make ${usd(lineWorth(ran, ran.target))}`}.
                </p>
              )}
            </>
          ) : (
            <>
              <Result reel={reel} lines={lines} trade={trade} />
              {!changed && <div className="why tall">{why}</div>}
              <p className={cx('sub', alone ? 'instead' : !changed && !pick && 'try')} role={alone ? 'status' : undefined}>
                {alone ? (
                  <>
                    {plays ? 'The line is how it went.' : 'The line only joins where it went in and where it came out.'} {because}
                  </>
                ) : changed ? (
                  <Then trade={trade} ran={ran} alt={alt} change={change} made={kept ?? made} kept={kept != null} count={did.count} practised={practised} example={t.example} day={t.day} its={t.its} tries={tries} held={held != null} />
                ) : pick ? (
                  <TextLink onPress={() => change1(pick.change)}>{pick.words}</TextLink>
                ) : (
                  <>What if? Pull {yours ? 'your' : 'its'} stop{ran.target != null && ', target'} or entry.</>
                )}
              </p>
            </>
          )}
        </div>
        {!asks && (
          <Slide
            name="leverage"
            value={change.lev ?? ran.lev}
            was={ran.lev}
            min={1}
            max={Math.max(ran.lev, Math.min(MOST, ran.most))}
            show={x => `${money(ran.margin)} at ${x}×`}
            say={x => `${x} times`}
            onSlide={x => {
              const { lev: _, skip: __, ...rest } = change
              change1(x === ran.lev ? rest : { ...rest, lev: x })
            }}
          />
        )}
        <Main>
          {asks ? (
            <>
              <Btn onPress={() => answer(true)}>Yes</Btn>
              <Btn onPress={() => answer(false)}>No</Btn>
            </>
          ) : changed && !kept ? (
            <>
              {(rule || held) && keeps ? (
                <Btn once doing="Keeping it" under={rule?.words ?? ' '} onPress={keep} disabled={!rule}>
                  Make it a rule
                </Btn>
              ) : (
                <Btn onPress={play}>Play it again</Btn>
              )}
              <X label="Put it back" onPress={undo} />
            </>
          ) : t.example || theirs ? (
            <>
              <Btn href="/agent" out>Train your own</Btn>
              {plays && (
                <button type="button" className="x" aria-label="Play it again" onClick={() => (undo(), play())}>
                  <Again />
                </button>
              )}
            </>
          ) : alone && !plays ? (
            <Btn href={listAt}>{t.day ? 'Trade' : 'All trades'}</Btn>
          ) : (
            <Btn onPress={() => (undo(), play())}>Play it again</Btn>
          )}
        </Main>
      </Do>
    </Page>
  )
}

/** Its reason, in its words, and what you said to it. For one of yours, what it thought of it. */
function Why({ trade, said, other, t }: { trade: Trade; said: boolean | null; other: Trade | null; t: Trades }) {
  const { note, why } = trade.view!
  const words = trade.by !== 'you' || t.theirs ? why : trade.pnl < 0 ? (note?.bad[0] ?? note?.good[0]) : (note?.good[0] ?? note?.bad[0])
  if (!words && said == null && !other) return null
  return (
    <>
      <p>
        {words} {said != null && (said ? 'You’d have taken it.' : 'You’d have left it.')}
      </p>
      {other && (
        <p>
          <Go className="link" href={`${t.base}/trades/${other.id}`}>
            {other.by !== 'you' ? 'It was' : t.theirs ? 'Its trader was' : 'You were'} in {trade.symbol} too: <span className="num">{usd(other.pnl, { sign: true })}</span>
          </Go>
        </p>
      )}
    </>
  )
}

/** Why there are no candles behind it. */
function Because({ symbol, lost, again }: { symbol: string; lost: Lost | null; again: () => void }) {
  if (lost === 'old') return <>Candles go back six months, and this trade is older.</>
  if (lost === 'none') return <>The exchange has no {symbol} candles from then.</>
  if (!lost) return <>{symbol}’s candles are on their way.</>
  return (
    <>
      {symbol}’s candles didn’t load. {lost === 'trying' ? 'Trying again.' : <TextLink onPress={again}>Try again</TextLink>}
    </>
  )
}

type Lines = { ran: Ran; way: Way | null; alt: Would | null; change: Changed; end: number; money: string; theirs: boolean }
/** Whether it would have gone in at all. */
const goesIn = (w: Would | null) => w?.how !== 'never' && w?.how !== 'skip'
/** Where the playing stands: the moment, whether it's on its way, and what it had made by then. */
function useThen(reel: Reel, { ran, way, alt, change, end }: Lines) {
  const f = useReel(reel)
  const at = ran.from + (end - ran.from) * f
  const last = alt ? alt.pnl : ran.pnl
  return { f, at, on: f < 1, n: f >= 1 || !way || !goesIn(alt) ? last : worthThen(ran, way, at, last, alt ? change : {}), last }
}

/** What it made, whose money that was, and how it ended. */
function Result({ reel, lines, trade }: { reel: Reel; lines: Lines; trade: Trade }) {
  const { ran, alt } = lines
  const { at, on, n, last } = useThen(reel, lines)
  // Its candles are on their way: no number yet, rather than one that isn't its result.
  const blank = on && !lines.way && 'blank'
  const fees = trade.view!.fee_open + (trade.view!.fee_close ?? 0)
  const from = alt?.from ?? ran.from
  /** What of its way out came true. */
  const left = trade.reason === 'rule' ? trade.view!.context?.left : null
  return (
    <>
      <h1 className={cx('num', last < 0 && 'lost', n > 0.004 && 'up', blank)}>{usd(n, { sign: true })}</h1>
      {alt && alt.pnl !== ran.pnl ? (
        <p>
          Not <span className="num">{usd(ran.pnl, { sign: true })}</span> in <b>{within(lines.money)}</b>
        </p>
      ) : (
        <p>
          <b>{lines.money}</b>, {alt ? 'the same as it was' : lines.theirs ? 'after fees' : <><span className="num">{usd(fees)}</span> in fees</>}
        </p>
      )}
      <p className={cx('num', blank)}>{on && alt?.how !== 'skip' ? (at < from || !goesIn(alt) ? 'Waiting for its price' : at - from < 60_000 ? 'Just in' : `${forHow(at - from)} in`) : alt ? altWords(alt, lines, trade.by === 'you' && !lines.theirs) : `${ended(trade, lines.theirs)} after ${forHow(ran.to - ran.from)}${wholeWords(leftThen(left))}.`}</p>
    </>
  )
}

/** How it would have ended. */
function altWords(w: Would, { ran, change }: Lines, yours: boolean): string {
  const whose = yours ? 'your' : 'its'
  const after = forHow(w.at - w.from)
  if (w.how === 'skip') return 'No trade, so nothing lost.'
  if (w.how === 'never') return 'Price never got there, so no trade.'
  if (w.how === 'liquidated') return `${change.lev ?? ran.lev}× would have closed it out after ${after}.`
  if (w.how === 'open') return Date.now() - w.at < 2 * 86_400_000 ? 'It would still be open.' : `Still open ${after} later.`
  if (w.how === 'closed') return yours ? 'You’d still have closed it.' : 'It would still have been closed.'
  const moved = change[w.how] != null
  // The same end at the same moment: how long it took is no news.
  return !moved && w.at === ran.to ? `It would still have hit ${whose} ${w.how}.` : `It would have hit ${moved ? 'that' : whose} ${w.how} after ${after}.`
}

/** Under a change: what the same one did on the last 30 days, that it's kept, or why there's nothing to keep. */
function Then({ trade, ran, alt, change, made, kept, count: did, practised, example, day, its, tries, held }: {
  trade: Trade
  ran: Ran
  alt: Would | null
  change: Changed
  made: Made | string | null
  kept: boolean
  /** What keeping it did to its practice count. */
  count: Count
  /** It has practised the rules it has, so there's a count to start again. */
  practised: boolean
  example: boolean
  day?: boolean
  its: Trades['its']
  tries: ReturnType<typeof useTryEdits>
  held: boolean
}): ReactNode {
  const trading = its === 'Trading'
  if (held || !alt) return <>&nbsp;</>
  if (typeof made === 'string') {
    if (made === 'off') return 'Pull it to a level, and it can be a rule.'
    if (made === 'limit') return 'How much it uses is one of its limits.'
    if (made === 'none') return 'It has no rules of yours to change yet.'
    if (made === 'same') return 'That’s how it trades now.'
    // More leverage: what the same stop would have cost, unless that's what just happened.
    const stop = change.stop ?? ran.stop
    if (stop == null || alt.how === 'stop') return 'More leverage is never a rule.'
    return `${trade.by === 'you' ? 'Your' : 'Its'} stop would lose ${usd(-lineWorth(ran, stop, change))}, not ${usd(-lineWorth(ran, stop, { ...change, lev: ran.lev }))}.`
  }
  if (!made) return null
  if (kept) {
    if (example) return 'In your own agent, it would practise by this now.'
    const at = made.edit ? (change.stop != null ? 'stop' : change.target != null ? 'target' : 'entry') : `own-${made.list[0]?.key}`
    return (
      <>
        {!made.edit ? 'Kept. It’s one of your rules now.' : trading && !made.safer ? `Kept. ${PROVE_TRADES} practice trades before it uses your money.` : did === 'again' && !trading ? 'Kept. Its practice counts from here.' : did === 'back' ? 'Kept. Its practice goes on from where it was.' : 'Kept. It practises by this now.'} <TextLink href={`/agent/rules?rule=${at}`}>See it</TextLink>
      </>
    )
  }
  if (day) return 'With a wallet, this can be one of your rules.'
  if (!made.edit) return trade.by === 'you' ? 'It goes on your own list of rules.' : null
  if (example) return 'Yours would try this on the last 30 days.'
  if (tries.isError) return 'It couldn’t try this on the last 30 days.'
  const [was, is] = tries.data ?? []
  if (!is || tries.isPlaceholderData) return 'Trying it on the last 30 days'
  if (!is.run || !was?.run) return 'It couldn’t try this on the last 30 days.'
  return (
    <span className="num">
      On the last 30 days {usd(is.run.pnl, { sign: true })}, not {usd(was.run.pnl, { sign: true })}
      {is.run.trades < 5 && `, in ${count(is.run.trades, 'trade')}`}
      {made.over && practised && !trading && (its === 'Ready' ? '. It has to get ready again on this.' : '. Its practice counts from 0 again.')}
    </span>
  )
}

function When({ reel, ran, end }: { reel: Reel; ran: Ran; end: number }) {
  const f = useReel(reel)
  const at = (ran.from + (end - ran.from) * f) / 1000
  const { dayOf, timeOf } = useDays()
  return (
    <span className="when num">
      {dayOf(at)}, {timeOf(at)}
    </span>
  )
}

/** A line through it. Drag it, and the trade stands where it stood then. On a laptop it lies right under the trade, and its knob is where the trade is. */
function Scrub({ reel, lines }: { reel: Reel; lines: Lines }) {
  const { f, at, n } = useThen(reel, lines)
  const { timeOf } = useDays()
  const el = useRef<HTMLLabelElement>(null)
  const { from } = lines.ran
  const { end } = lines
  useEffect(
    () =>
      stage.follow(on => {
        const q = el.current
        if (!q) return
        // However far you move the chart, it stays in reach.
        const a = Math.min(Math.max(on.x(from), 48), window.innerWidth * 0.4)
        const b = Math.min(Math.max(on.x(end), a + 160), window.innerWidth * 0.7)
        const is = `${a.toFixed(1)} ${b.toFixed(1)}`
        if (q.dataset.on === is) return
        q.toggleAttribute('data-far', b > window.innerWidth - 620)
        q.style.setProperty('--a', `${a.toFixed(1)}px`)
        q.style.setProperty('--b', `${b.toFixed(1)}px`)
        q.dataset.on = is
      }),
    [from, end],
  )
  // An arrow moves it by a fiftieth: the browser's own step is as fine as a finger's.
  const by = (e: KeyboardEvent) => {
    const go = { ArrowLeft: -0.02, ArrowDown: -0.02, ArrowRight: 0.02, ArrowUp: 0.02, PageDown: -0.1, PageUp: 0.1 }[e.key]
    if (!go) return
    e.preventDefault()
    reel.set(Math.min(1, Math.max(0, reel.at() + go)))
  }
  return (
    <label ref={el} className="scrub" style={vars({ '--p': f })}>
      <input type="range" min={0} max={1000} value={Math.round(f * 1000)} aria-label="Play it back" aria-valuetext={`${timeOf(at / 1000)}, ${usd(n, { sign: true })}`} onKeyDown={by} onChange={e => reel.set(Number(e.target.value) / 1000)} />
      <span className="wide">Drag to play it back</span>
    </label>
  )
}

/** What stands on the stage while it plays: everything but how far it is stays the same. */
function Staged({ reel, trade, ran, tf, candles, way, alone, alt, change, end, asks, levels, others, hold, say, pulled, ring, t }: {
  reel: Reel
  trade: Trade
  ran: Ran
  tf: Frame
  candles: Candle[] | null
  way: Way | null
  /** There are no candles, and its own line stands there without them. */
  alone: boolean
  alt: Would | null
  change: Changed
  end: number
  asks: boolean
  levels: ReturnType<typeof levelsThen>
  others: OnChart[]
  hold: NonNullable<Scene['catch']>
  say: NonNullable<Scene['say']>
  pulled: NonNullable<Scene['onLine']>
  ring: RingIn | null
  t: Trades
}) {
  const f = useReel(reel)
  // While it plays, the trade winds into the ring. It's tied until its end has been drawn, then it lets go, so nothing crosses
  // the lines you pull. A phone's chart is too narrow for that: the wire would run over what its lines say. Somebody
  // else's was never wound into your agent.
  const on = f < 1 && trade.by !== 'giver' && typeof window !== 'undefined' && window.innerWidth >= PHONE
  const [tied, setTied] = useState(on)
  useEffect(() => {
    if (on) return setTied(true)
    const wait = setTimeout(() => setTied(false), 240)
    return () => clearTimeout(wait)
  }, [on])
  const ms = FRAME_MS[tf]
  // What stands over and under its line. While it asks, nothing gives away where price went.
  const line = useMemo(
    () => (alone ? bare([ran.entry, ...(ran.stop != null ? [ran.stop] : []), ...(ran.target != null ? [ran.target] : []), ...(asks ? [] : (way ?? []).map(([, p]) => p))], ran.from, ran.to, tf) : null),
    [alone, asks, ran, way, tf],
  )
  // While it asks, there's nothing after its entry: the last candle ends where it went in.
  const shown = useMemo(() => {
    if (line) return asks ? line.candles.filter(q => q.ts < ran.from) : line.candles
    if (!asks || !candles) return candles
    const cs = candles.filter(q => q.ts < ran.from)
    const q = cs[cs.length - 1]
    return q ? [...cs.slice(0, -1), { ...q, c: ran.entry, h: Math.max(q.o, ran.entry), l: Math.min(q.o, ran.entry) }] : cs
  }, [candles, line, asks, ran])
  const last = shown?.[shown.length - 1]
  const upto = asks ? ran.from : ran.from + (end - ran.from) * f
  const e = ran.entry
  const d = ran.side === 'long' ? 1 : -1
  const [stop, target] = [change.stop ?? ran.stop, change.target ?? ran.target]
  // An entry stays between its stop and its target; those two keep to their own side of it, and to what a rule can be.
  const entry = change.entry ?? e
  const span = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a])
  const own = (p: number | null, k: number) => (p == null ? k : Math.abs(p - e) / e)
  const reach = (p: number | null, [lo, hi]: readonly [number, number]) => [Math.min(lo, own(p, lo)), Math.max(hi, own(p, hi))]
  const [s0, s1] = reach(ran.stop, EDIT.stop)
  const [t0, t1] = reach(ran.target, EDIT.target)
  const past: OnChart | null = !shown
    ? null
    : {
        kind: 'past',
        by: trade.by === 'you' || trade.by === 'giver' ? 'you' : 'agent',
        real: trade.by === 'real',
        id: trade.id,
        side: ran.side,
        entry: e,
        stop,
        target,
        openedAt: ran.from,
        upto,
        // It has gone nowhere yet. With candles the last one ends at its entry; without them this says it.
        ...(asks ? (line ? { path: [[ran.from, e], [ran.from, e]] } : {}) : { closedAt: ran.to, exit: ran.exit, path: way ?? undefined }),
        // Until price gets to its new entry, it goes along with it and waits there: a line would say it was in already.
        alt: !alt || !goesIn(alt)
          ? change.entry != null ? { entry, exit: entry, openedAt: ran.from, closedAt: ran.from } : null
          : alt.from > upto ? { entry, exit: entry, openedAt: upto, closedAt: upto } : { entry: alt.entry, openedAt: alt.from, exit: alt.price, closedAt: alt.at },
        moves: asks || line ? [] : ['stop', 'target', 'entry'],
        bounds: {
          stop: span(entry * (1 - d * s1), entry * (1 - d * s0)),
          target: span(entry * (1 + d * t0), entry * (1 + d * t1)),
          entry: span(stop == null ? e * (1 - d * 0.08) : stop * (1 + d * s0), target == null ? e * (1 + d * 0.08) : target * (1 - d * s0)),
        },
      }
  useStage({
    place: 'past',
    market: { id: trade.marketId, symbol: trade.symbol },
    tf,
    candles: shown,
    price: line ? null : (last?.c ?? null),
    at: last ? last.ts + ms - 1 : null,
    // So that its candles fade in behind it when they come.
    ...(line ? { prices: line.prices, tone: 0 } : {}),
    window: asks || !shown ? null : [ran.from, end],
    trade: past,
    // While it plays, another one comes when it went in, and no sooner.
    others: others.flatMap(o => (o.openedAt! <= upto ? [{ ...o, upto }] : [])),
    levels,
    catch: hold,
    say,
    onLine: pulled,
    ring,
    tie: past && !asks && (on || tied) ? { trade: past, id: trade.loop ?? trade.id } : null,
    to: useAgent(t),
  })
  return null
}

const PICK = { target: 'a target at the level', stop: 'a stop just past the level', limit: 'in at the level', skip: 'no trade here' } as const
function pickOf(view: NonNullable<Trade['view']>, cs: Candle[], tf: Frame): { change: Changed; words: string } | null {
  const t = fromView(view)
  if (!t) return null
  const { list, pick } = whatIfsOf(t, cs, tf)
  const w = list.find(x => x.key === pick)
  if (!w) return null
  if (w.key === 'lev') return w.rule?.value ? { change: { lev: w.rule.value }, words: `Its pick: ${w.rule.value}×, not ${t.leverage}×` } : null
  const change: Changed | null = w.key === 'skip' ? { skip: true } : !w.mark ? null : w.key === 'limit' ? { entry: w.mark.p } : { [w.key]: w.mark.p }
  return change && { change, words: `Its pick: ${PICK[w.key]}` }
}

/** Round again. */
const Again = () => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M13.4 9.6A5.6 5.6 0 1 1 12.2 4.2L13.8 6" />
    <path d="M13.9 2.2V6h-3.8" />
  </svg>
)

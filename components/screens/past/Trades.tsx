'use client'

import { useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject, type SyntheticEvent } from 'react'
import { useHx } from '@/components/app/state'
import { useRing, useStage, type Id, type RingIn } from '@/components/stage'
import { priceExact } from '@/components/stage/chart'
import { Btn, cash, cx, Do, Go, Main, Money, Page, tone, useTo, vars } from '@/components/ui/kit'
import { usd } from '@/lib/client/format'
import type { RealAtPrice, RealOrder } from '@/lib/client/real'
import { UnderRing } from '../agent/UnderRing'
import { Log, Not } from './Log'
import { Strand, type By } from './Strand'
import { only, pairsOf, sumOf, useTrades, type Given, type Trade, type Trades as All } from './trades'
import { useDays } from './days'
import { address, byStand, count, ended, fate, moneyOf, sideWords, standsAt, within } from './words'
import './past.css'

/**
 * Every trade there is: the ring unwound. Each one is its strand on a thin line, newest first, with its result and what
 * it was under it. A tap on one plays it back; a tap on `18 lost`, or on a pair, leaves only those, here and in the
 * total. What didn't happen is one tap away: why it said no, and your orders that didn't go through.
 *
 * Where somebody passed their agent to you, their trades are a list of their own: what it learned from them, to learn from
 * too. They aren't in its ring, which is wound from its own life.
 *
 * Whose trades, and which of them, are in the address, so going back from one lands where you were.
 */

type Of = 'yours' | 'practice' | 'real' | 'theirs'
const BY: Record<Of, By> = { yours: 'you', practice: 'practice', real: 'real', theirs: 'giver' }
const nameOf = (of: Of, t: All) => (of === 'theirs' ? `From ${t.given?.name ?? 'them'}` : of === 'yours' ? (t.theirs ? 'Its trader’s' : 'Yours') : of === 'practice' ? 'Its practice' : t.example ? 'Its trades' : 'Its real trades')
/** The same in the address, where it isn't its practice. */
const askOf = (of: Of, t: All) => (of === 'practice' ? null : of === 'yours' && t.theirs ? 'trader' : of)

const plainPress = (e: MouseEvent) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.button)

export function Trades() {
  const { readiness } = useHx()
  const { ring } = useRing()
  const t = useTrades()
  // How many more of yours until it has rules from them.
  // Only your own agent has a log to show: an example's trades are all there is of it.
  return <TradesOf t={t} ring={ring} left={t.example ? null : readiness?.need} go={t.example ? { href: '/agent', words: 'Train your own', out: true } : { href: '/trade', words: 'Trade' }} log={t.example ? undefined : <Log />} />
}

/** Anyone's: yours, or a public agent's (../public). `log`: why it said no, where there's one to show. `foot`: what stands under its real trades. */
export function TradesOf({ t, ring, left, go, log, foot }: { t: All; ring: RingIn | null; left?: number | null; go: { href: string; words: string; out?: boolean }; log?: ReactNode; foot?: ReactNode }) {
  const to = useTo()
  const q = useSearchParams()
  const asked = q.get('of')
  // Asked for by their address, its real trades stand there before the first one has got here: a notice leads to them. An
  // example's are all there once it is, and a public page brings all it has.
  const hasReal = t.real.length > 0 || t.open.real.length > 0 || (asked === 'real' && !t.theirs && (!t.example || t.state === 'loading'))
  const of: Of = asked === askOf('yours', t) ? 'yours' : asked === 'real' && hasReal ? 'real' : asked === 'theirs' && (t.given || t.state === 'loading') ? 'theirs' : 'practice'
  const by = BY[of]
  const which = q.get('only')
  const pair = which && which !== 'won' && which !== 'lost' ? which : null
  const why = q.get('why') === '1' && (by === 'you' ? !t.theirs : by !== 'giver' && log != null)
  /** Whether they're here, on their way or didn't come: theirs come apart from the rest. */
  const state = by === 'giver' && t.given ? t.given.state : t.state

  // The address changes in place: nothing is asked of the server for a filter.
  const at = (o: { of?: Of; only?: string | null; why?: boolean }) => address(`${t.base}/trades`, { of: askOf(o.of ?? of, t), only: o.only, why: o.why ? '1' : null })
  const show = (href: string, push = false) => {
    window.history[push ? 'pushState' : 'replaceState'](null, '', to(href))
    // Far down the list, what you asked for starts at the top of it.
    const top = wall.current
    if (top && top.getBoundingClientRect().top < parseFloat(getComputedStyle(top).scrollMarginTop)) top.scrollIntoView({ block: 'start' })
  }
  const wall = useRef<HTMLDivElement>(null)
  const point = useRef<Point>(() => {})
  const over = (e: SyntheticEvent) => by !== 'giver' && point.current((e.target as Element).closest('[data-strand]')?.getAttribute('data-strand') ?? null)
  const link = (href: string, push = false) => ({ href, onClick: (e: MouseEvent) => plainPress(e) && (e.preventDefault(), show(href, push)) })

  const list = t[by]
  const open = t.open[by]
  const waits = by === 'you' && !which ? (t.waits ?? []) : []
  const kept = useMemo(() => only(list, which), [list, which])
  const before = by === 'practice' ? only(t.before, which) : []
  const sum = useMemo(() => sumOf(list, true), [list])
  const shown = useMemo(() => sumOf(kept, true), [kept])
  const pairs = useMemo(() => pairsOf(list, by === 'practice' ? t.pairs : undefined), [list, by, t.pairs])
  const pick = (what: string | null) => ({ on: which === what, onPick: () => show(at({ only: which === what ? null : what })) })

  const { dayOf, dayIn } = useDays()
  const names: Of[] = ['yours', 'practice', ...(hasReal ? (['real'] as const) : []), ...(t.given ? (['theirs'] as const) : [])]
  const no = by === 'you' ? (t.not.length ? `${t.not.length} didn’t go through` : null) : log == null || by === 'giver' ? null : 'Why it said no'
  const noAt = at({ why: true })

  return (
    <Page flow className="trades" data-of={of}>
      <Ringed ring={ring} only={which && !why && by !== 'giver' ? kept : null} point={point} />
      <nav className="which" aria-label="Whose trades" data-names={names.length}>
        {names.map(x => (
          <Go key={x} data-of={x} {...link(at({ of: x }))} aria-current={x === of && !why ? 'page' : undefined}>
            {x === 'theirs' ? <span>{nameOf(x, t)}</span> : nameOf(x, t)}
          </Go>
        ))}
        {no && (
          <Go className="no" {...link(noAt, !why)} aria-current={why ? 'page' : undefined}>
            {no}
          </Go>
        )}
      </nav>
      <UnderRing name={t.name} href={t.base}>
        {t.its}
      </UnderRing>

      {!why && list.length > 0 && (
        <div className="sums scroll" role="group" aria-label="Show only">
          <ul>
            <Sum name={t.more[by] ? `Newest ${sum.n}` : count(sum.n, 'trade')} value={sum.n > 1 ? `since ${dayIn(list[list.length - 1].at)}` : dayOf(list[0].closedAt!)} {...pick(null)} />
            {/* One trade says all of this itself. */}
            {sum.n > 1 && sum.won > 0 && <Sum name={`${sum.won} won`} value={each(sum.win, sum.won)} {...pick('won')} />}
            {sum.n > 1 && sum.lost > 0 && <Sum name={`${sum.lost} lost`} value={each(sum.loss, sum.lost)} {...pick('lost')} />}
          </ul>
          {(pairs.length > 1 || pairs[0].note) && (
            <ul>
              {pairs.map(p => (
                <Sum key={p.symbol} name={p.symbol} n={p.n} note={p.note} value={<Money n={p.pnl} />} {...pick(p.symbol)} />
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="wall-top" ref={wall} />
      {why ? (
        by === 'you' ? (
          <Not orders={t.not} here={t.state === 'here'} />
        ) : (
          log
        )
      ) : (
        <section className="wall" aria-label={`${nameOf(of, t)}, newest first`} aria-busy={state === 'loading'} onPointerOver={over} onPointerLeave={() => point.current(null)} onFocus={over} onBlur={() => point.current(null)}>
          {state !== 'here' ? (
            <>
              {state === 'failed' && <p className="lead">{by === 'giver' ? 'Their' : 'Your'} trades didn’t load. Trying again.</p>}
              <Staves />
            </>
          ) : (
            <>
              {open.length + kept.length + waits.length > 0 && <Strands key={`${of} ${which}`} waits={waits} list={which ? kept : [...open, ...kept]} nots={which || by !== 'you' ? [] : t.not.filter(o => o.kind !== 'close')} only={which} t={t} whyNot={noAt} />}
              {!open.length && !list.length && !waits.length && <None of={of} left={left} theirs={t.theirs} />}
              {of === 'yours' && list.length > 0 && !which && left ? <p className="lead">After {left} more, your agent writes your rules.</p> : null}
              {before.length > 0 && (
                <>
                  <h2>
                    {t.basics ? 'Before your rules' : 'Before these rules'}
                    <span className="num">
                      {t.cut ? `Newest ${before.length}` : count(before.length, 'trade')}, <Money n={sumOf(before).pnl} />
                    </span>
                  </h2>
                  <p className="sub">{t.basics ? `It practises ${before.some(x => x.view?.context?.lessons) ? 'what you showed it' : 'the basics'} until it has your rules.` : 'Its rules have changed since.'} These don’t count towards Ready.</p>
                  <Strands list={before} only={which} t={t} old />
                </>
              )}
              {of === 'real' && foot}
              {of === 'theirs' && t.given && <Came given={t.given} />}
            </>
          )}
        </section>
      )}

      <Do>
        {!why && list.length > 0 && (
          <div className="order" aria-live="polite">
            <h1 className={cx('num', shown.pnl < 0 ? 'lost' : tone(shown.pnl))}>{usd(shown.pnl, { sign: true })}</h1>
            <p>
              <b>{moneyOf(by, t.example)}</b>
              {which === 'won' || which === 'lost' ? `, ${count(shown.n, 'trade')} ${which}` : which ? `, ${shown.won} of ${shown.won + shown.lost} won on ${which}` : by === 'practice' ? ' on live prices, after fees' : ', after fees'}
            </p>
            {pair && by === 'practice' && <p className="sub">{t.pairLine(pair)}</p>}
            {!which && by === 'practice' && <Stakes list={list} beyond={(t.pairs?.length ?? 0) > 0} />}
          </div>
        )}
        <Main>
          <Btn href={go.href} out={go.out}>
            {go.words}
          </Btn>
        </Main>
      </Do>
    </Page>
  )
}

type Point = (id: string | null) => void
/** The ring they're all wound into: what's left of the list keeps its colour there, and the one you point at is its strand. */
function Ringed({ ring, only, point }: { ring: RingIn | null; only: Trade[] | null; point: RefObject<Point> }) {
  const [at, setAt] = useState<string | null>(null)
  useEffect(() => void (point.current = setAt), [point])
  const ids = useMemo(() => only && new Set<Id>(only.map(t => t.id)), [only])
  const lit = useCallback((id: Id) => (at ? id === at : !!ids?.has(id)), [at, ids])
  useStage({ place: 'corner', ring, lit: at || ids ? lit : null })
  return null
}

const each = (n: number, of: number) => (of > 1 ? `${usd(n)} each` : usd(n))

/** A total, and a way to see only what it counts. */
function Sum({ name, n, note, value, on, onPick }: { name: string; n?: number; note?: string | null; value: ReactNode; on: boolean; onPick: () => void }) {
  return (
    <li>
      <button type="button" aria-pressed={on} onClick={onPick}>
        <span>
          {name} {n != null && <em className="num">{n}</em>}
        </span>
        <i className="num">{value}</i>
        {note && <small>{note}</small>}
      </button>
    </li>
  )
}

/** Why its results are so alike, and why there are pairs in it that aren't yours. */
function Stakes({ list, beyond }: { list: Trade[]; beyond: boolean }) {
  const v = list[0]?.view
  const same = v != null && list.length > 1 && list.every(x => x.view?.margin === v.margin && x.view.leverage === v.leverage)
  if (!same && !beyond) return null
  return (
    <p className="sub">
      {same && `${cash(v.margin)} at ${v.leverage}× each time. `}
      {beyond && 'It tries your pairs first, then the busiest.'}
    </p>
  )
}

const isTrade = (x: Trade | RealOrder): x is Trade => 'path' in x
/** When it belongs in the list: when it closed, or for one that's open, now. */
const when = (x: Trade | RealOrder) => (isTrade(x) ? (x.open ? Infinity : x.closedAt!) : x.at)

function Strands({ list, waits = [], nots = [], only, old = false, t, whyNot = '' }: { list: Trade[]; waits?: RealAtPrice[]; nots?: RealOrder[]; only: string | null; old?: boolean; t: All; whyNot?: string }) {
  const { dayOf } = useDays()
  // An order that didn't go through is an empty place where its trade would have been.
  const all = [...list, ...nots].sort((a, b) => when(b) - when(a))
  const day = (x: Trade | RealOrder) => (isTrade(x) && x.open ? 'Open now' : dayOf(when(x)))
  // Which day that is, said once: its rule of so many trades a day counts the day they went in.
  const first = all.findIndex(x => isTrade(x) && !x.open)
  return (
    <ul className={cx('strands', old && 'old')}>
      {/* An order that waits at a price is the place where its trade will be. */}
      {byStand(waits).map((o, i, all) => (
        <li key={`w${o.id}`} className="not waits">
          <Go href={address('/trade', { m: `pac-${o.symbol}` })} aria-label={`${sideWords(o.symbol, o.side)} at ${priceExact(o.price)}, ${within(standsAt(o))}`}>
            {(!i || standsAt(all[i - 1]) !== standsAt(o)) && <time>{standsAt(o)}</time>}
            <b>at {priceExact(o.price)}</b>
            <span>{sideWords(o.symbol, o.side)}</span>
          </Go>
        </li>
      ))}
      {all.map((x, i) => {
        const d = day(x)
        // A phone has no room for "Closed yesterday" beside the next day, nor for "Closed" with a year in it.
        const closed = `Closed ${d.replace(/^[TY]/, x => x.toLowerCase())}`
        const name = i !== first ? d : d.length < 8 ? closed : <><span className="wide">{closed}</span><span className="tall">{d}</span></>
        const label = (!i || day(all[i - 1]) !== d) && <time>{name}</time>
        const what = sideWords(x.symbol, x.side)
        if (!isTrade(x))
          return (
            <li key={`o${x.id}`} className="not">
              <Go href={whyNot} aria-label={`${what}, ${d}, ${fate(x).toLowerCase()}. Why?`}>
                {label}
                <b>{fate(x)}</b>
                <span>{what}</span>
              </Go>
            </li>
          )
        const whose = within(moneyOf(x.by, t.example))
        const inside = (
          <>
            {label}
            <Strand path={x.asks ? null : x.path} by={x.by} open={x.open} />
            {x.asks ? (
              <b className="asks">Would you have taken it?</b>
            ) : (
              <>
                <b>
                  <Money n={x.pnl} />
                </b>
                <span>{what}</span>
              </>
            )}
          </>
        )
        // A public agent's practice comes without what it takes to play one back.
        if (!x.open && !x.view)
          return (
            <li key={x.id} data-strand={x.id} style={vars({ '--i': i })}>
              <div>{inside}</div>
            </li>
          )
        return (
          <li key={x.id} data-strand={x.id} style={vars({ '--i': i })}>
            <Go
              href={x.open ? address('/trade', { m: x.marketId }) : address(`${t.base}/trades/${x.id}`, { only })}
              aria-label={x.asks ? `${what}, ${d}. Would you have taken it?` : `${what}, ${d}, ${x.open ? '' : `${ended(x, t.theirs).toLowerCase()}, `}${usd(x.pnl, { sign: true })}, ${whose}`}
            >
              {inside}
            </Go>
          </li>
        )
      })}
    </ul>
  )
}

/** Where theirs end: whether more will come. */
function Came({ given: g }: { given: Given }) {
  const day = useDays().dayOf(g.since)
  return <p className="sub">{g.follows ? `${g.name} shares each trade they close, so new ones come here too.` : `These came with it ${/^\d/.test(day) ? `on ${day}` : day.toLowerCase()}. ${g.name} doesn’t share newer ones.`}</p>
}

const Staves = () => (
  <ul className="strands" aria-hidden>
    {Array.from({ length: 21 }, (_, i) => (
      <li key={i} />
    ))}
  </ul>
)

function None({ of, left, theirs }: { of: Of; left?: number | null; theirs: boolean }) {
  return (
    <>
      <p className="lead">
        {of === 'yours'
          ? theirs
            ? 'Its trader hasn’t closed one here yet.'
            : `Each trade you close will be a line here.${left ? ` After ${count(left, 'trade')}, your agent writes your rules.` : ''}`
          : of === 'real'
            ? 'It hasn’t closed one with your money yet.'
            : of === 'theirs'
              ? 'No closed trades came with it.'
              : 'It hasn’t practised yet. It looks at the market every minute.'}
      </p>
      {of === 'real' && <p className="sub">One that has just closed can take a minute to get here.</p>}
      <Staves />
    </>
  )
}

'use client'

import { useEffect, useRef, useState } from 'react'
import { priceExact, priceWords, type Part } from '@/components/stage/chart'
import { Amount, Btn, cash, Do, Main, Slide, tell, TextLink, Ways, Wrong, X } from '@/components/ui/kit'
import { asTyped } from '@/components/ui/Type'
import { usd } from '@/lib/client/format'
import { AtPrice } from './AtPrice'
import { factsOf, lossOf, type Fact } from './facts'
import type { Counts } from './fan'
import { Figures } from './Figures'
import { doesOf, type Gate } from './gate'
import { useBefore, useHeld } from './hand'
import { amountSteps, away, DAY, type Problem } from './order'
import { only, useMeant } from './meant'
import type { Next } from './Rest'
import { usePhone } from './shown'
import type { OrderState } from './useOrder'

/** How long something has to be wrong before it's said: a price that only brushes a line says nothing. */
const STANDS = 450
/** What's wrong now, and a way to have it said at once. An order that's new says it at once by itself. */
function useStood(p: Problem | null): [Problem | null, () => void] {
  const at = p?.at ?? null
  const [stood, setStood] = useState(at)
  useEffect(() => {
    if (at === stood) return
    if (!at) return setStood(null)
    const t = setTimeout(() => setStood(at), STANDS)
    return () => clearTimeout(t)
  }, [at, stood])
  return [p && stood === p.at ? p : null, () => setStood(at)]
}

/** A finger or a mouse is on a slider, from the moment it goes down until it's up, wherever that is. */
function useSliding(): [boolean, () => void] {
  const [on, set] = useState(false)
  const down = () => {
    const up = () => {
      set(false)
      for (const e of ['pointerup', 'pointercancel']) window.removeEventListener(e, up, true)
    }
    set(true)
    for (const e of ['pointerup', 'pointercancel']) window.addEventListener(e, up, true)
  }
  return [on, down]
}

const twice = (x: number) => `${x}×`
const WHEN = [
  ['now', 'Now'],
  ['at', 'At your price'],
] as const
/** Further from the market than this share of it, a price was hardly meant. */
const FAR = 0.5
const NONE: Fact[] = []
/** A line with nothing in it. */
const Blank = () => <li aria-hidden>&nbsp;</li>

/** The order you're setting up: a sentence whose numbers you can change, what it comes to, and the button. */
export function Draft({ order: o, symbol, money, waits: can, gate, newcomer, maxLev, price, past, funding, levels, tapped, onAdd, onTap, onNext }: {
  order: OrderState
  symbol: string
  /** Whose money it is, in words. */
  money: string
  /** An order can wait at a price here. */
  waits: boolean
  gate: Gate
  newcomer: boolean
  maxLev: number
  price: number
  /** How many of the last days would have ended at its lines. */
  past: Counts | null
  funding: number | null
  levels: number[]
  /** The line you tapped. Its target: the way to take it off stands beside the order. Its stop: what's in the loss there. */
  tapped: Part | null
  /** Gives it a target. */
  onAdd: () => void
  onTap: (p: Part | null) => void
  onNext: (n: Next) => void
}) {
  const held = useHeld(o.hand)
  const now = (held ? o.at(held) : null) ?? (o.draft && o.order ? { draft: o.draft, order: o.order } : null)
  const [stood, say] = useStood(o.going ? null : (now?.order.problem ?? null))
  const [sliding, slide] = useSliding()
  const { empty, type } = o
  /** What stands in the price's field while you're in it. null when nobody is. */
  const [at, typeAt] = useState<string | null>(null)
  const busy = held != null || sliding || empty || at != null
  // With a hand on one of its lines or on a slider, or with nothing typed yet, nothing here may move: what's wrong is said
  // once that's over. What stood there before keeps its place, out of sight when it isn't so any more.
  const before = useBefore(busy, stood, null)
  const problem = empty || (busy && stood?.at !== before?.at) ? null : stood
  const [sizes, setSizes] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  // The field goes with its sliders, and what was in it as well.
  useEffect(() => (sizes ? () => type(null) : undefined), [sizes, type])
  const fine = useRef(false)
  const does = o.going ?? (at != null ? 'price' : empty && gate.is === 'open' ? 'type' : doesOf(gate.is, problem))
  const meant = useMeant(`${o.whose} ${does}`)

  const target = tapped === 'target'
  const loss = tapped === 'stop'
  const all = now ? factsOf({ symbol, side: now.draft.side, amount: now.draft.amount, lev: now.draft.lev, order: now.order, down: o.down && !held, waits: busy && !problem, price: now.order.entry, days: newcomer ? past?.n : null, funding, levels }) : NONE
  const facts = now && loss ? [...lossOf({ ...now.order, dist: away(now.order.entry, now.order.stop), amount: now.draft.amount, slips: o.whose !== DAY }), ...(past ? [{ key: 'days' as const, words: `${past.stop} of the last ${past.n} days would have ended there` }] : []), ...all.slice(2).filter(f => f.key !== 'days')] : all
  const none = now != null && now.order.target == null
  const waits = now?.order.at != null
  /**
   * What's worth knowing about this one comes and goes with its stop. On a laptop it has a line of its own, also when there's
   * nothing. The price an order waits for takes the place of one of them.
   */
  const more = facts.slice(2, (none || target ? 3 : 4) - (waits ? 1 : 0))
  const phone = usePhone()
  const least = waits || (phone && !newcomer) ? 0 : 1
  const rows = useBefore(busy, { more: Math.max(least, more.length), last: none || target }, { more: least, last: none })
  if (!now) return null

  const { draft: d, order: r } = now
  const { side, amount, lev } = d
  const open = r.at == null ? `Open ${side}` : `Open ${side} at ${priceExact(r.at)}`
  const going = o.going != null
  const shut = gate.is === 'shut'

  /** The price you typed is the one it waits for, unless it can't be meant. */
  const use = () => {
    const to = Number(at)
    typeAt(null)
    if (at == null || !(to > 0) || to === r.at) return
    if (away(price, to) > FAR) return tell(`Pick a price nearer to ${priceWords(price)}.`, 'error')
    o.wait(to)
  }
  const press = () => {
    if (does === 'price') return use()
    if (does === 'type') return title.current?.querySelector('input')?.focus()
    if (gate.is === 'connect' || gate.is === 'add' || gate.is === 'approve') return onNext(gate.is)
    if (shut) return o.drop()
    const p = r.problem
    if (!p) return o.open()
    // Nothing was opened, so the next press, on what the button has become, counts.
    if (!problem) return (say(), false)
    // What was typed is over, also in a field that still has the caret.
    if (p.at === 'entry') return o.wait(null)
    if (p.fix) return (type(null), o.change(p.fix.to))
    if (p.raise || p.add) onNext(p.raise ? 'limits' : 'add')
  }
  const words = does === 'price' ? 'Use this price' : does === 'type' ? 'Type an amount' : gate.is === 'connect' ? 'Connect wallet' : gate.is === 'add' ? 'Add USDC' : gate.is === 'approve' ? 'Let Nacvik place your orders' : shut ? 'Leave it' : !problem ? open : (problem.fix?.words ?? (problem.raise ? 'Raise my limit' : problem.add ? 'Add USDC' : open))
  const about = (p: Problem) => (
    <>
      {p.words}
      {p.fix && p.raise && (
        <>
          {' '}
          <TextLink onPress={() => onNext('limits')}>Raise my limit</TextLink>
        </>
      )}
    </>
  )
  /** What counts on the amount, while there's none: out of sight, and its place stays. */
  const unsaid = (k: Fact['key']) => (empty && (loss || k !== 'liq') && k !== 'touch' && k !== 'days' ? { visibility: 'hidden' as const } : undefined)
  const doing = o.going === 'opening' ? (waits ? 'Placing it' : 'Opening') : o.going === 'checking' ? 'Checking if it went through' : gate.is === 'reading' ? gate.words : undefined

  return (
    <Do>
      <div className="order" data-land tabIndex={-1} onPointerDown={e => void (fine.current = e.pointerType === 'mouse')}>
        <h2 ref={title}>
          {side === 'long' ? 'Long' : 'Short'}{' '}
          {sizes && !going ? (
            <span
              onBlur={() => {
                type(null)
                o.slideEnd('amount')
              }}
            >
              <Amount name="What you put in, in dollars" value={o.typed ?? asTyped(amount)} focus={fine.current} onValue={type} />
            </span>
          ) : (
            <button type="button" className="num" aria-label={`You put in ${cash(amount)}. Change it`} disabled={going} onClick={() => setSizes(true)}>
              {cash(amount)}
            </button>
          )}{' '}
          at{' '}
          <button type="button" className="num" aria-label={`Leverage ${lev}×. Change it`} aria-expanded={sizes} disabled={going} onClick={() => setSizes(s => !s)}>
            {twice(lev)}
          </button>
        </h2>
        {newcomer && o.going !== 'checking' && (
          <p className="plain">
            You make money if {symbol} goes {side === 'long' ? 'up' : 'down'}.
          </p>
        )}
        {sizes && !going && (
          <div className="sizes" onPointerDown={slide}>
            <Slide name="You put in" value={empty ? 0 : amount} stops={amountSteps(r.least, r.room)} show={cash} onSlide={v => (type(null), o.slide('amount', v))} onEnd={() => o.slideEnd('amount')} />
            <Slide name="Leverage" value={lev} min={1} max={maxLev} show={twice} say={v => `${v} times`} onSlide={v => o.slide('lev', v)} onEnd={() => o.slideEnd('lev')} />
          </div>
        )}
        {o.going === 'checking' ? (
          <p className="plain">{o.taken ? 'The exchange took it, and your account doesn’t show it yet.' : `The exchange hasn’t answered yet. Your account will show whether it ${waits ? 'waits there' : 'opened'}.`}</p>
        ) : (
          <>
            {can && (
              <div className="when-it">
                <Ways name="When it opens" value={waits ? 'at' : 'now'} words={WHEN} onPick={k => (typeAt(null), o.wait(k === 'at' ? 'near' : null))} disabled={going} />
                <b>{money}</b>
              </div>
            )}
            <ul className="facts">
              {!can && (
                <li>
                  <b>{money}</b>
                </li>
              )}
              {waits && (
                <li className="num" data-k="at">
                  Waits until {symbol} {side === 'long' ? 'falls' : 'rises'} to <AtPrice at={r.at!} typed={at} disabled={going} onType={typeAt} onDone={use} />
                </li>
              )}
              {[...facts.slice(0, 2), ...more.slice(0, rows.more)].map(f => (
                <li key={f.key} className="num" data-k={f.key} style={unsaid(f.key)}>
                  <Figures fact={going ? { words: f.words } : f} open={loss} onOpen={() => onTap(loss ? null : 'stop')} />
                </li>
              ))}
              {Array.from({ length: Math.max(0, rows.more - more.length) }, (_, i) => (
                <Blank key={i} />
              ))}
              {!rows.last ? null : none ? (
                <li>
                  No target. {!going && <TextLink onPress={onAdd}>Add one</TextLink>}
                </li>
              ) : target ? (
                <li className="num">
                  Target at {priceExact(r.target!)}.{' '}
                  {!going && (
                    <TextLink
                      onPress={() => {
                        o.change({ target: null })
                        onTap(null)
                      }}
                    >
                      Remove it
                    </TextLink>
                  )}
                </li>
              ) : (
                <Blank />
              )}
            </ul>
          </>
        )}
      </div>
      <Wrong>
        {shut ? gate.words : problem ? about(problem) : busy && before ? <span style={{ visibility: 'hidden' }}>{about(before)}</span> : null}
      </Wrong>
      <Main>
        {/* While there's nothing to open, a press leaves the caret in the field. */}
        <Btn {...only(meant)} once={does === 'open'} soft={does === 'type' || does === 'price'} onMouseDown={does === 'type' || does === 'price' ? e => e.preventDefault() : undefined} onPress={press} busy={going || gate.is === 'reading'} doing={doing} under={does === 'open' || o.going === 'opening' ? `Loses ${usd(r.loses)} at its stop` : undefined}>
          {words}
        </Btn>
        {(!going || o.going === 'checking') && !shut && <X label={going ? 'Leave it' : 'Cancel'} onPress={o.drop} />}
      </Main>
    </Do>
  )
}

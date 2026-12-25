'use client'

import { Fragment, useState, type ReactNode } from 'react'
import { useNow } from '@/components/ui/now'
import { useHx } from '@/components/app/state'
import { Go, Money, Ways } from '@/components/ui/kit'
import { PRACTICE_PER_DAY, PRACTICE_PER_PAIR } from '@/lib/agent/pairrecord'
import { useSteps, type Step } from '@/lib/client/agent'
import { failed } from '@/lib/client/failed'
import { andList, usd } from '@/lib/client/format'
import type { RealOrder } from '@/lib/client/real'
import { useDays } from './days'
import { fate, sideWords, whyNot } from './words'

type Line = {
  key: string
  at: number
  /** What it's about, in front of the rest. */
  head?: string | null
  words: ReactNode
  /** The same thing again on the same day stands behind the newest. */
  like?: string
}

/**
 * It looks at every pair each minute, so what stops it once can stop it all day, in a new sentence every half hour. A
 * pair it left alone or read is one line a day; anything else joins only the same sentence, whatever its numbers.
 */
const likeOf = (text: string) => text.match(/^I (?:passed on|read) \S+?:/)?.[0] ?? text.replace(/[\d.,]+/g, '#')

/** "I passed on ZEC: price is still falling." as what and why. Under "What it left alone" the pair is enough. */
function parts(text: string, no: boolean): [head: string | null, rest: string] {
  const m = text.match(/^I (passed on|read|couldn’t place|didn’t place) (my \S+ (?:long|short)|\S+?): (.+)$/)
  if (!m) return [null, text]
  const [, did, what, why] = m
  return [no && did === 'passed on' ? what : `I ${did} ${what}.`, why[0].toUpperCase() + why.slice(1)]
}

/** What a trade of its made, in colour where its sentence says it, or after it. */
function told(text: string, money?: number): ReactNode {
  if (money == null) return text
  const n = usd(money, { sign: true })
  const at = text.lastIndexOf(n)
  return (
    <>
      {at < 0 ? `${text} ` : text.slice(0, at)}
      <b>
        <Money n={money} />
      </b>
      {at >= 0 && text.slice(at + n.length)}
    </>
  )
}

/** Your agent's log, and when it looks next. */
export function Log() {
  const h = useHx()
  const log = useSteps({ limit: 300 })
  const now = useNow()
  const next = log.data?.nextLookAt
  const s = h.learned?.strategy
  const only = s?.only ? s.markets.map(m => m.symbol) : null
  const mins = next ? Math.ceil((next - now) / 60) : 0
  return (
    <LogOf steps={log.data?.steps ?? []} here={!log.isPlaceholderData} lost={failed(log)}>
      {mins > 0 && `It looks again in ${mins} min. `}
      {only?.length ? `It practises on ${andList(only)} only, as you told it.` : `It practises up to ${PRACTICE_PER_DAY} trades a day, ${PRACTICE_PER_PAIR} on a pair at most.`}
    </LogOf>
  )
}

/** Why it said no: every setup it left alone, by day, in its own words. One tap shows everything else it did. */
export function LogOf({ steps, here, lost, children }: { steps: Step[]; here: boolean; lost?: boolean; children?: ReactNode }) {
  const [what, setWhat] = useState<'no' | 'all'>('no')
  const lines: Line[] = steps
    .filter(s => what === 'all' || s.skipped)
    .map(s => {
      const [head, rest] = parts(s.text, what === 'no')
      const words = told(rest, s.money)
      // A practice trade of its opens as it went.
      const trade = s.account === 'practice' ? s.ref?.positionId : null
      return { key: s.id, at: s.at, head, like: trade ? undefined : likeOf(s.text), words: trade ? <Go href={`/agent/trades/p${trade}`}>{words}</Go> : words }
    })
  return (
    <section className="wall log">
      <Ways name="What to show" value={what} words={[['no', 'What it left alone'], ['all', 'Everything it did']]} onPick={setWhat} />
      <Days lines={lines} />
      {!lines.length && (lost || here) && <p className="lead">{lost ? 'Its log didn’t load. Trying again.' : what === 'all' ? 'Nothing yet.' : 'It hasn’t said no to anything yet.'}</p>}
      {children && <p className="sub">{children}</p>}
    </section>
  )
}

/** Your orders that didn't go through, each with what became of it, and why. */
export function Not({ orders, here }: { orders: RealOrder[]; here: boolean }) {
  const lines: Line[] = orders.map(o => {
    const what = o.kind === 'close' ? `Closing your ${o.symbol} ${o.side}` : `${sideWords(o.symbol, o.side)}, $${Math.round(o.notional)} at ${o.leverage}×`
    return { key: String(o.id), at: o.at, head: `${what}. ${fate(o)}.`, words: whyNot(o) }
  })
  return (
    <section className="wall log">
      <Days lines={lines} />
      {here && !lines.length && <p className="lead">Every order went through.</p>}
    </section>
  )
}

function Days({ lines }: { lines: Line[] }) {
  const [opened, setOpened] = useState<string[]>([])
  const { dayOf, timeOf } = useDays()
  const days: { day: string; list: Line[][] }[] = []
  for (const l of lines) {
    const day = dayOf(l.at)
    if (days[days.length - 1]?.day !== day) days.push({ day, list: [] })
    const { list } = days[days.length - 1]
    const same = l.like && list.find(g => g[0].like === l.like)
    if (same) same.push(l)
    else list.push([l])
  }
  return days.map(d => (
    <div key={d.day} className="day">
      <h2>{d.day}</h2>
      <ul>
        {d.list.map(([l, ...more]) => {
          const open = opened.includes(l.key)
          return (
            <Fragment key={l.key}>
              <One l={l}>
                {more.length > 0 && (
                  <button type="button" className="more-of num" aria-expanded={open} onClick={() => setOpened(open ? opened.filter(k => k !== l.key) : [...opened, l.key])}>
                    {open ? 'Show less' : `${more.length} more since ${timeOf(more[more.length - 1].at)}`}
                  </button>
                )}
              </One>
              {open && more.map(m => <One key={m.key} l={m} again />)}
            </Fragment>
          )
        })}
      </ul>
    </div>
  ))
}

/** `again`: behind the newest, so what it's about already stands above it. */
const One = ({ l, again, children }: { l: Line; again?: boolean; children?: ReactNode }) => (
  <li className={again ? 'again' : undefined}>
    <time className="num">{useDays().timeOf(l.at)}</time>
    <p>
      {l.head && !again && <b>{l.head} </b>}
      {l.words} {children}
    </p>
  </li>
)

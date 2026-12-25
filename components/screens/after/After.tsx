'use client'

import { Fragment, useEffect, useRef, useState } from 'react'
import { useColumn } from '@/components/app/column'
import { usePick } from '@/components/app/held'
import { useHx } from '@/components/app/state'
import { Beside } from '@/components/stage'
import { Btn, cx, Do, Go, Main, Money, Say, TextLink, tone } from '@/components/ui/kit'
import { MIN_TRADES } from '@/lib/agent/readiness'
import { usd } from '@/lib/client/format'
import type { PositionView } from '@/lib/views'
import { useReading } from '../money/reading'
import { dayId } from '../past/day'
import { count, sideWords, within } from '../past/words'
import type { Then } from '../trade/gate'
import { only, useMeant } from '../trade/meant'
import { useAgain } from './again'
import { endWords, longWords, movedWords, ranWords, type Done } from './done'
import { meaning } from './month'
import type { Month } from './useMonth'
import { useRule } from './useRule'
import './after.css'

/** What it learned, and what comes next, wait until the trade has come into the ring (`late` and `later` in app/nacvik.css), and then they're in (ms). */
const IN = 3_000
const THEN: Record<Then, string | null> = { connect: 'With a wallet it practises on live prices.', add: 'Add USDC, and your trades are real.', real: 'Your next one is in real USDC.', unread: null }

/**
 * A trade has closed: what it made and how it ended, what your agent takes from it with its values, and what comes next.
 * The rule it could leave behind is yours to make. For practice money, what trading that way did on the last 30 days.
 *
 * A loss is said, and it isn't the loudest thing here: it's smaller than a win, and in ink.
 */
export function After({ done: d, lesson, learned, money, then, month, asks, onAgain, onNext }: {
  done: Done
  /** The same trade with its fill read, once it's there. */
  lesson: PositionView | null
  learned: string[]
  money: string
  /** It was practice money. */
  then: Then | null
  month: Month
  /** Its question, which waits until this page is put away, or on another market. */
  asks: { words: string; href: string; market: string } | null
  onAgain: () => void
  onNext: (n: 'connect' | 'add') => void
}) {
  const h = useHx()
  const past = useReading()
  const rule = useRule(then ? null : lesson)
  const [asked, setAsked] = useState(false)
  const asking = asked && rule.offer != null
  const took = [...learned, ...movedWords(d)]
  // Its number is right once its fill has been read: until then this trade isn't among yours.
  const left = MIN_TRADES - (h.readiness?.yours ?? 0) - (d.sure ? 0 : 1)
  // Your other trades may not have been read yet. Then it doesn't say how many there are.
  const next = h.learned?.strategy ? 'It goes into your rules.' : (!h.readiness && !h.v.preview) || past.first ? null : left > 0 ? `${count(left, 'more trade')} and it writes your rules.` : 'That’s five. It writes your rules.'
  const words = then ? THEN[then] : next
  const pick = usePick()
  // It can close by itself while your finger is on its way to `Close`, and these buttons stand where that one stood.
  const meant = useMeant('after')

  // They come in once. Whatever brings the page back after that, a step that's shut, your answer about the rule or another page, finds it as it was.
  const { at } = useColumn()
  const [came, setCame] = useState(useAgain(d.key))
  useEffect(() => {
    if (came) return
    if (at || asking) return setCame(true)
    const t = setTimeout(() => setCame(true), IN)
    return () => clearTimeout(t)
  }, [came, at, asking])

  // What you pressed is gone: what came in its place has the focus. Escape is "leave it as it is".
  const was = useRef(asking)
  useEffect(() => {
    if (was.current !== asking) {
      document.querySelector<HTMLElement>('.page .do > .main button')?.focus({ preventScroll: true })
    }
    was.current = asking
    if (!asking) return
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && setAsked(false)
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [asking])

  return (
    <>
      <Say className="result-of">
        <h1 className={cx('num', d.pnl < 0 ? 'lost' : 'up')} data-land data-comes={d.symbol} tabIndex={-1}>
          {usd(d.pnl, { sign: true })}
        </h1>
        <p className="promise whole">
          <span>{endWords(d)}</span>{' '}
          {then && (
            <>
              <span>{money}.</span>{' '}
            </>
          )}
          <span>
            {sideWords(d.symbol, d.side)}
            {d.openedAt != null && `, ${then ? ranWords(d.openedAt, d.closedAt) : longWords(d.closedAt - d.openedAt)}`}
            {!then && `, ${within(money)}`}.
          </span>
        </p>
        <p className="learned whole tall">
          <b>It learned from this one.</b>{' '}
          {took.map(x => (
            <Fragment key={x}>
              <span>{x}.</span>{' '}
            </Fragment>
          ))}
        </p>
        {rule.stood && (
          <p className="sub">
            <Cost words={rule.stood} />
          </p>
        )}
        {then ? (
          <p className="more-links">
            <TextLink href={`/agent/trades/${dayId(d.openedAt ?? d.closedAt)}`}>Play it back</TextLink>
          </p>
        ) : (
          <p className="more-links">
            {d.id != null && <TextLink href={`/agent/trades/y${d.id}`}>Play it back</TextLink>}
            {rule.made ? <span>It’s a rule now{rule.again && ', and its practice counts from here'}</span> : rule.offer && !asking && <TextLink onPress={() => setAsked(true)}>Make it a rule</TextLink>}
            <span className="grey num">{feeWords(d)}</span>
          </p>
        )}
      </Say>
      <Beside at="ring" className={cx(!came && 'late')}>
        <b className="wide">It learned from this one</b>
        <b className="tall">Your agent</b>
        <span className="wide">
          {took.map(x => (
            <span key={x} className="line">
              {x}
            </span>
          ))}
        </span>
      </Beside>
      {asking ? (
        <Do key="rule">
          <h2 className="ruled">{rule.offer!.words}</h2>
          {rule.offer!.from && <p className="aside left">{rule.offer!.from}</p>}
          <Main>
            <Btn
              doing="Writing it"
              onPress={async () => {
                await rule.keep()
                setAsked(false)
              }}
            >
              Keep it
            </Btn>
            <Btn
              soft
              onPress={() => {
                rule.notYet()
                setAsked(false)
              }}
            >
              Not yet
            </Btn>
          </Main>
        </Do>
      ) : (
        <Do key="next" className={cx(!came && 'later', month.all && 'answered')}>
          {then && <Way month={month} />}
          {asks ? (
            <p className="aside left num">
              <Go
                className="link"
                href={asks.href}
                onClick={e => {
                  pick(asks.market)(e)
                  if (e.defaultPrevented) onAgain()
                }}
              >
                {asks.words}
              </Go>
            </p>
          ) : (
            words && <p className="aside left">{words}</p>
          )}
          <Main>
            {(then === 'connect' || then === 'add') && (
              <Btn {...only(meant)} onPress={() => onNext(then)}>
                {then === 'connect' ? 'Connect a wallet' : 'Add USDC'}
              </Btn>
            )}
            <Btn {...only(meant)} soft={then === 'connect' || then === 'add'} onPress={onAgain}>
              Trade again
            </Btn>
          </Main>
        </Do>
      )}
    </>
  )
}

/** Their way on the last 30 days, counted along as the chart draws them. It has its place from the start, so nothing moves when it comes. */
function Way({ month: { on, sum, all } }: { month: Month }) {
  return (
    <div className={cx('answer', on && 'on')}>
      <p aria-hidden={!on}>Trading like this on the last 30 days</p>
      <b className="num" aria-hidden>
        {!sum || (!sum.n && !all) ? '\u00a0' : !sum.n ? 'No trades' : <Added {...sum} />}
      </b>
      <span className="sr" role="status">
        {sum && all && (
          <>
            {sum.n ? <Added {...sum} /> : 'No trades'}. {meaning(sum)}
          </>
        )}
      </span>
      <p aria-hidden>{sum && all ? meaning(sum) : '\u00a0'}</p>
    </div>
  )
}
const Added = ({ n, won, pnl }: { n: number; won: number; pnl: number }) => (
  <>
    {count(n, 'trade')}, {won} won, <Money n={pnl} />
  </>
)

/** Only the money in it has a colour. */
function Cost({ words }: { words: string }) {
  const m = words.match(/^(.*?It cost )(\$[\d.,]+)(\..*)$/)
  if (!m) return words
  return (
    <>
      {m[1]}
      <span className={cx('num', tone(-1))}>{m[2]}</span>
      {m[3]}
    </>
  )
}

/** Both fees and what holding it cost, as one quiet line. Until its fill has been read, the result itself is an estimate. */
function feeWords(d: Done): string {
  if (!d.sure) return 'An estimate, until its fill is read'
  const fees = `$${d.fees.toFixed(2)} in fees`
  return Math.abs(d.held) < 0.005 ? fees : d.held > 0 ? `${fees}, $${d.held.toFixed(2)} for holding it` : `${fees}, $${(-d.held).toFixed(2)} back for holding it`
}

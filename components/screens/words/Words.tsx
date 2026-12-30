'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react'
import { useHx } from '@/components/app/state'
import { useRing, useStage } from '@/components/stage'
import { Btn, cash, cx, Do, Its, Main, Page, Row, Rows, tell, TextLink, tone, useTo, vars, Wrong, X } from '@/components/ui/kit'
import { typedUrl } from '@/lib/alertplace'
import { agoWords, andList, usd } from '@/lib/client/format'
import { usePast, type WordsRun } from '@/lib/client/agent'
import { oftenWords, onPairs } from '@/lib/agent/often'
import { useEarly } from '@/lib/client/early'
import { useHere } from '@/lib/client/here'
import { useMine } from '../agent/mine'
import { NOBODY } from '../agent/nobody'
import { UnderRing } from '../agent/UnderRing'
import { count, fewWords, wholeWords, within } from '../past/words'
import { Month } from '../rules/Line'
import { runOf, scaleOf, type Run } from '../rules/run'
import { Tested } from '../rules/Tested'
import { MOST, STARTS, useWords, type Read } from './useWords'
import '../past/past.css'
import '../rules/rules.css'
import './words.css'

/**
 * Telling it how you trade. You write it as you'd say it; it reads it back as the rules it would trade by, what you said
 * in black and what it added in grey, and under them is every trade they'd have made on the last 30 days. Only then is
 * there something to give it.
 *
 * What it read is a step of its own, so going back from it lands in your words.
 *
 * And your phone can tell you each time it comes up, with a wallet or without one: a notice of that leads to the chart, and
 * from there back here.
 */

const AT = '/agent/words'

export function Words() {
  const h = useHx()
  const { v } = h
  const mine = useMine()
  const to = useTo()
  const router = useRouter()
  const w = useWords()
  const { read, run } = w
  /** Nobody's signed in: there's no agent to show, and everything here works all the same. */
  const stranger = mine.example && !h.example && v.preview == null
  // Your agent as it is now, until you give it this: only then does its practice start again.
  const { ring } = useRing()
  useStage({ place: 'corner', ring: stranger ? NOBODY : ring })
  const at = useSearchParams()
  const back = at.get('read') == null && at.get('again') == null
  const shown = back || w.opening ? null : read

  // ---- from your words to what it read, and back ----
  /** You may have gone to another page before an answer comes: that one's address isn't this page's to change. */
  const here = useHere()
  const step = (on: boolean) => window.history[on ? 'pushState' : 'replaceState'](null, '', to(on ? `${AT}?read=1` : AT))
  const stepped = useRef(false)
  const send = async () => {
    if (!(await w.send()) || !here()) return
    stepped.current = true
    step(true)
    window.scrollTo({ top: 0 })
  }
  const change = () => {
    if (stepped.current) return window.history.back()
    step(false)
  }
  // It opened on a step that's gone: your words are still here.
  useEffect(() => {
    if (!back && !read && !w.coming && !w.opening) step(false)
  }, [back, read, w.coming, w.opening]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!shown) return
    const key = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('.nv[data-menu]') && change()
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [shown]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- beside the rules it has now ----
  const past = usePast().data
  const its = !mine.example && w.yours && past?.state === 'ok' && past.run.trades > 0 ? past.run : null
  const now = useMemo(() => (its ? runOf(its) : null), [its])
  const tried = useMemo(() => (run ? runOf(run) : null), [run])
  const scale = useMemo(() => scaleOf([tried, now].filter((x): x is Run => x != null)), [tried, now])

  // How much of the balance a trade takes is only worth a word when you said it: with your money it starts at $25 whatever you say.
  const rules = shown?.rules.filter(r => !(r.key === 'size' && r.from === 'basics')) ?? []

  // ---- giving it ----
  const testing = v.real.test != null && v.real.test.endedAt == null
  const counts = (mine.me?.agent.stats.trades ?? 0) > 0
  const ends = !w.yours ? null : mine.its === 'Trading' ? 'It stops trading your money until it’s ready on this' : testing ? 'Its live test ends, and it practises this' : counts ? 'Its practice starts again on this' : 'It practises this, on live prices'
  const give = async () => {
    if (!(await w.give())) return
    tell('It has your strategy. It’s practising it now.')
    if (here()) router.push(to('/agent'))
  }

  const nothing = run != null && !run.trades && !run.open
  // ---- your phone, each time it comes up ----
  const nobody = !v.signedIn || v.guest
  const { bell } = w
  /** Without a wallet it's the first thing to press, where this browser can ring at all. Connecting one comes after it. */
  const first = nobody && !nothing && bell?.can === true && !bell.on
  /** Said before you turn it on: on many pairs at once a setup can come up all day long. */
  const times = run?.times ? oftenWords(run.times) : null
  const often = times && wholeWords(times)
  /** You changed your words: most likely your alert goes along, and it's the thing to press. */
  const along = first ? bell.move : null
  const rings = shown && bell?.can ? <Rings bell={bell} often={often}>{along ? <>Or <TextLink onPress={bell.turn}>set a second one</TextLink>, and keep both.</> : first && <>Or <TextLink onPress={v.connect}>connect a wallet</TextLink>, and your agent practises it.</>}</Rings> : null

  const main = w.opening ? (
    w.locked ? <Btn onPress={v.connect}>Connect wallet</Btn> : w.reopen && <Btn onPress={w.reopen}>Try again</Btn>
  ) : !shown ? (
    w.closed ? (
      v.signedIn && !v.guest ? (
        <Btn onPress={() => router.push(AT)} disabled={w.text.trim().length < 6}>
          Give it to your agent
        </Btn>
      ) : (
        <Btn onPress={v.connect} under="Your words stay here">
          Connect wallet
        </Btn>
      )
    ) : (
      <Btn onPress={send} busy={w.reading} doing="Reading your words" disabled={w.text.trim().length < 6}>
        Try it
      </Btn>
    )
  ) : nothing && !(v.signedIn && !v.guest) ? (
    // It never went in: there's nothing to take along yet but the words themselves.
    <Btn onPress={change}>Change your words</Btn>
  ) : (
    <>
      {w.yours && shown.on ? (
        // Given once more, its practice would start again for nothing.
        <Btn href="/agent" under={mine.its === 'Trading' ? 'It trades by this already' : 'It practises this already'}>
          Your agent
        </Btn>
      ) : w.yours ? (
        <Btn once onPress={give} busy={w.coming} doing="Giving it this" under={ends}>
          Give it this
        </Btn>
      ) : v.signedIn && !v.guest ? (
        // Looking at an example with a wallet connected: it goes to your own agent, on your own page.
        <Btn onPress={() => router.push(AT)}>Give it to your agent</Btn>
      ) : along ? (
        <Btn key="along" onPress={along} doing="One moment" under="It’s still on your setup from before">
          Move my alert here
        </Btn>
      ) : first ? (
        <Btn key="bell" onPress={bell.turn} doing="One moment" under={often ? `${often[0].toUpperCase()}${often.slice(1)}, no wallet needed` : 'Free, no wallet needed'}>
          Alert me when it comes up
        </Btn>
      ) : (
        <Btn key="connect" onPress={v.connect} under="Then your agent practises this">
          Connect wallet
        </Btn>
      )}
      <X label="Change your words" onPress={change} />
    </>
  )

  return (
    <Page flow className="rules tell">
      <UnderRing name={stranger ? 'Your agent' : mine.name}>{!stranger ? mine.its : shown ? 'It would trade by this' : 'Tell it how you trade'}</UnderRing>

      {w.opening ? null : !shown ? (
        <Say w={w} free={stranger && !w.closed} onSend={send} />
      ) : (
        <>
          <div className="one-screen">
            <section className="heard" aria-label="What it read">
              <p className="sentence">
                {rules.map((r, i) => (
                  <span key={r.key} className={cx(r.from === 'basics' && 'add')} style={vars({ '--i': i })}>
                    {r.from === 'basics' && <span className="sr">You didn’t say: </span>}
                    {wholeWords(r.text.replace(/, inside your limits/, ''))}{' '}
                  </span>
                ))}
              </p>
              {rules.some(r => r.from === 'basics') && (
                <p className="grey-is">
                  <span aria-hidden>In grey, what you didn’t say. </span>It keeps to these rules until you change them.
                </p>
              )}
              <Notes read={shown} />
            </section>
            {tried && tried.trades > 0 && (
              <section className="its-days" aria-label="What they did on the last 30 days">
                <Month run={tried} was={now} scale={scale} />
                <div className="from-to">
                  <time>{dateOf(run!.from)}</time>
                  <time>{dateOf(run!.to)}</time>
                </div>
              </section>
            )}
          </div>
          {run && run.trades > 0 && <Tested run={run} />}
        </>
      )}

      <Do>
        <div className="order" aria-live="polite">
          {w.opening && <p className="lead">{w.locked ? 'This alert is your wallet’s. Connect it, and your setup opens.' : w.reopen ? 'Your setup didn’t open.' : 'Opening your setup.'}</p>}
          {shown && <Result run={run} failed={w.failed} older={w.older} now={its && !shown.on ? its.pnl : null} out={shown.leftOut.map(x => x.what)} />}
          {rings}
        </div>
        <Wrong>{w.wrong}</Wrong>
        <Main>{main}</Main>
      </Do>
    </Page>
  )
}

/**
 * The alert on it, in one line: that it's on, and where it last came up; or how to have one, and how often it would ring; or
 * that yours is still on the setup from before. `children`: what stands there while it's the main thing to press.
 */
function Rings({ bell, often, children }: { bell: NonNullable<ReturnType<typeof useWords>['bell']>; often: string | null; children: ReactNode }) {
  const { on, turn, move } = bell
  if (!on)
    return (
      <p className="sub rings">
        {children ||
          (move ? (
            <>
              Your alert is still on your setup from before. <TextLink onPress={move}>Move it here</TextLink> or <TextLink onPress={turn}>set a second one</TextLink>.
            </>
          ) : (
            <>
              <TextLink onPress={turn}>Alert me when it comes up</TextLink>
              {often && `, ${often}`}
            </>
          ))}
      </p>
    )
  const last = on.came.filter(c => c.at === on.told)
  return (
    <p className="sub rings">
      {last.length ? (
        <>
          It came up on <TextLink href={typedUrl(last[0].on, on.key)}>{andList(last.map(c => c.on))}</TextLink> {agoWords(last[0].at, Date.now() / 1000)}.
        </>
      ) : (
        wholeWords(`You’ll hear every time it comes up ${onPairs(on.pairs)}${often ? `, ${often}` : ''}.`)
      )}{' '}
      <TextLink onPress={turn}>Cancel alert</TextLink>
    </p>
  )
}

const dateOf = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/** Your words, as large as they fit, and what you could begin from while there are none. */
function Say({ w, free, onSend }: { w: ReturnType<typeof useWords>; free: boolean; onSend: () => void }) {
  const { text, setText, reading, ask } = w
  const box = useRef<HTMLTextAreaElement>(null)
  useEarly(box, text, setText)
  // Where there's a keyboard you can start typing at once. On a phone it would cover the page.
  useEffect(() => {
    const el = box.current
    if (!el || !matchMedia('(hover: hover) and (min-width: 760px)').matches) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  // It asked for one more thing: it goes where your words end.
  useEffect(() => {
    const el = box.current
    if (!ask || !el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [ask])
  const submit = (e: FormEvent) => (e.preventDefault(), onSend())
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
    e.preventDefault()
    if (!reading && text.trim().length > 5) onSend()
  }
  const left = MOST - text.length
  const own = text.trim() !== '' && !STARTS.some(s => s.words === text)
  return (
    <section className="say-so">
      <h1 className="sr">Tell it how you trade</h1>
      <form onSubmit={submit}>
        <label className="sentence" data-words={text || PLACE} data-long={text.length > 250 ? 'very' : text.length > 100 ? 'long' : undefined}>
          <textarea ref={box} value={text} rows={1} maxLength={MOST} placeholder={PLACE} aria-label="How you trade" aria-describedby="words-how" readOnly={reading} onChange={e => setText(e.target.value)} onKeyDown={key} enterKeyHint="go" spellCheck={false} autoCapitalize="sentences" />
        </label>
        {ask ? (
          <p className="lead asks" role="status">
            <Its /> {ask}
          </p>
        ) : (
          <p id="words-how">{left < 80 ? `${count(left, 'character')} left.` : `It reads this back as rules, then tries them on the last 30 days of prices. ${free ? 'Free, no wallet needed.' : 'Your agent stays as it is until you give it this.'}`}</p>
        )}
      </form>
      <div className={cx('starts', (own || reading) && 'gone')} inert={own || reading}>
        <h2>Start from</h2>
        <Rows>
          {STARTS.map(s => (
            <Row key={s.name} className={cx(s.words === text && 'on')} words={s.name} right={s.words} onPress={() => (setText(s.words), box.current?.focus({ preventScroll: true }))} />
          ))}
        </Rows>
      </div>
    </section>
  )
}
const PLACE = 'Say how you trade.'

/** The long ones stand in full beside their note already, in large. */
const SHORT: Record<string, string> = { entry: 'When it goes in', beside: 'When it goes in', leave: 'When it closes', stop: 'Its stop', target: 'Its take profit' }
/** Where it couldn't do just what you said, and what it left out. */
function Notes({ read }: { read: Read }) {
  const noted = read.rules.filter(r => r.note)
  if (!noted.length && !read.leftOut.length) return null
  return (
    <ul className="notes whose">
      {noted.map(r => (
        <li key={r.key}>
          <b>{(r.text.length > 36 && SHORT[r.key]) || r.text.replace(/[.]$/, '')}</b> <span>{r.note}</span>
        </li>
      ))}
      {read.leftOut.map(x => (
        <li key={x.what} className="out">
          <b>{x.what}</b> <span>Not in it. {x.why}</span>
        </li>
      ))}
    </ul>
  )
}

/** What it would have made. `now`: what its own rules made there. */
function Result({ run, failed, older, now, out }: { run: WordsRun | null | undefined; failed: boolean; older: boolean; now: number | null; out: string[] }) {
  if (failed || run === null) return <p>It couldn’t try them on past prices just now. It tries again once you give it.</p>
  if (!run) return <p className="lead">{older ? 'These look further back, so it’s reading older prices first. A minute or two.' : 'Trying them on the last 30 days of prices.'}</p>
  return (
    <>
      <h1 className={cx('num', run.pnl < 0 ? 'lost' : run.trades > 0 && tone(run.pnl))}>{run.trades ? usd(run.pnl, { sign: true }) : usd(0)}</h1>
      <p>
        <b>Past prices</b>, the last {run.days} days, after fees
      </p>
      <p className="sub whole">
        {run.trades ? (
          <>
            <span>
              {count(run.trades, 'trade')} of {cash(run.marginUsd)} at {run.leverage}×, {run.wins} won.
            </span>{' '}
            {fewWords(run.trades) ? <span>{fewWords(run.trades)}</span> : run.worstDay != null && run.worstDay < 0 && <span>Worst day {usd(run.worstDay, { sign: true })}.</span>}
          </>
        ) : run.open ? (
          `Its only trade on ${andList(run.markets)} is still open.`
        ) : (
          wholeWords(`It found no trade like these on ${andList(run.markets)}.${run.held ? ` ${run.held}` : ''}`)
        )}
        {now != null && <span className="now"> Its rules now made {usd(now, { sign: true })} there.</span>}
      </p>
      {/* On a phone the button covers what stands under the rules: what it left out is said with the result. */}
      {out.length > 0 && <p className="sub tall">Not in it: {within(andList(out))}.</p>}
    </>
  )
}

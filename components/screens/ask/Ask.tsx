'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useHx } from '@/components/app/state'
import { useRing, useStage } from '@/components/stage'
import { Btn, cx, Do, Go, Its, Main, Page, Row, Rows, vars, Wrong, X } from '@/components/ui/kit'
import { useEarly } from '@/lib/client/early'
import { UnderRing } from '../agent/UnderRing'
import { useMine } from '../agent/mine'
import { useTrades, type Trade } from '../past/trades'
import { count, wholeWords } from '../past/words'
import { useLasting } from '../trade/press'
import { ANSWERED, answerOf, START } from './example'
import { named } from './named'
import { MOST, useAsk, type Asked } from './useAsk'
import '../past/past.css'
import '../rules/rules.css'
import '../words/words.css'
import './ask.css'

/**
 * Asking it. You type a question as large as anything else you tell it, and it answers under it, as it writes, from your
 * trades, its rules and its practice. A trade it names opens on its own candles. A new question takes the old one's place.
 * An example answers the questions it starts with from its own record; any other is for an agent of yours.
 */

const AT = '/agent/ask'
const PLACE = 'Ask it anything about your trades.'

export function Ask() {
  const { v, demo } = useHx()
  const mine = useMine()
  const t = useTrades()
  const router = useRouter()
  const { ring } = useRing()
  useStage({ place: 'corner', ring })
  /** There's an agent of yours to ask. In an example it would answer from your own trades beside somebody else's page. */
  const account = v.signedIn && !v.guest
  const yours = account && !demo && v.preview == null
  const { last, ask, tell, stop, clear } = useAsk(yours ? v.wallet : `example, ${mine.its}`)
  const busy = last != null && last.state !== 'done'

  const [text, setText] = useState(last?.q ?? '')
  const box = useRef<HTMLTextAreaElement>(null)
  useEarly(box, text, setText)
  const focus = () => box.current?.focus({ preventScroll: true })
  // Where there's a keyboard you can start typing at once. On a phone it would cover the page.
  useEffect(() => {
    if (matchMedia('(hover: hover) and (min-width: 760px)').matches) focus()
  }, [])
  /** What the example says to one of the questions it starts with, once it's here. */
  const answers = useRef((_: string): string | null => null)
  answers.current = q => mine.me && mine.paths ? answerOf(q, { me: mine.me, you: t.you, practice: t.practice, pot: mine.paths.climb?.pot ?? 1 }) : null
  /** The answer is to what's in the field. */
  const same = last != null && text === last.q

  const send = (q: string) => {
    const words = q.replace(/\s+/g, ' ').trim()
    if (words.length < 3 || busy) return
    setText(words)
    if (yours) ask(words)
    else if (ANSWERED.includes(words)) tell(words, () => answers.current(words))
    else return own()
    // A phone's keyboard makes room for the answer.
    if (matchMedia('(pointer: coarse)').matches) box.current?.blur()
  }
  /** What it can't answer is for an agent of yours: on its own page, or once you've connected. */
  const own = () => (account ? router.push(AT) : v.connect())
  const submit = (e: FormEvent) => (e.preventDefault(), send(text))
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
    e.preventDefault()
    send(text)
  }
  const again = () => {
    clear()
    setText('')
    window.scrollTo({ top: 0 })
    focus()
  }

  const [n, its] = [mine.me?.you.stats.trades ?? t.you.length, mine.me?.agent.stats.trades ?? 0]
  const from =
    MOST - text.length < 60
      ? `${count(MOST - text.length, 'character')} left.`
      : !n
        ? 'You have no closed trades yet. Ask it how it learns from them.'
        : `${mine.example && !demo ? 'This example answers from' : 'It answers from your'} ${count(n, 'trade')}, its rules and its ${its ? `${its} in practice` : 'practice'}.`
  const starts = n ? [START.mistake, mine.its === 'Learning' ? START.unready : START.differs, START.last] : [START.learns, START.needs, START.unready]
  const typed = text.trim() !== '' || busy
  /** What's in the field has its answer under it. */
  const told = same && !busy && Boolean(last.a)
  const other = <X label="Ask something else" onPress={again} />
  return (
    <Page flow className="rules tell asking" data-page="ask">
      <UnderRing name={mine.name}>Ask it</UnderRing>

      <section className="say-so">
        <h1 className="sr">Ask it</h1>
        <form onSubmit={submit}>
          <label className="sentence" data-words={text || PLACE} data-long={text.length > 250 ? 'very' : text.length > 100 ? 'long' : undefined}>
            <textarea ref={box} value={text} rows={1} maxLength={MOST} placeholder={PLACE} aria-label="Your question" aria-describedby="ask-how" readOnly={busy} onChange={e => setText(e.target.value)} onKeyDown={key} enterKeyHint="send" />
          </label>
          {last?.a || busy ? null : <p id="ask-how">{wholeWords(from)}</p>}
        </form>
        {last && (last.a || busy) && <Answer last={last} trades={t.you} old={!same && !busy} />}
        {!last && (
          <div className={cx('starts', typed && 'gone')} inert={typed}>
            <h2>Start from</h2>
            <Rows>
              {starts.map(q => (
                <Row key={q} words={q} onPress={() => send(q)} />
              ))}
            </Rows>
          </div>
        )}
      </section>

      <Do>
        <Wrong>{last?.no && same ? last.no : null}</Wrong>
        <Main>
          {busy ? (
            <>
              <Btn busy doing={last.state === 'waiting' ? 'Reading your trades' : 'Answering'}>
                Ask
              </Btn>
              <X label="Stop" onPress={stop} />
            </>
          ) : !account ? (
            <>
              <Btn onPress={v.connect} under={typed && !told ? 'Your question stays here' : 'Then it answers from your trades'}>
                Connect wallet
              </Btn>
              {told && other}
            </>
          ) : !yours ? (
            // Looking at an example with a wallet connected: it goes to your own agent, on your own page.
            <>
              <Btn onPress={own}>Ask your own agent</Btn>
              {told && other}
            </>
          ) : told ? (
            <Btn onPress={again}>Ask something else</Btn>
          ) : (
            <Btn onPress={() => send(text)} disabled={text.trim().length < 3}>
              Ask
            </Btn>
          )}
        </Main>
      </Do>
    </Page>
  )
}

/** What it says, in its own words, as it writes them. `old`: you're writing another question. */
function Answer({ last, trades, old }: { last: Asked; trades: Trade[]; old: boolean }) {
  // It numbers your trades from the newest.
  const newest = useMemo(() => trades.filter(t => !t.open).slice(0, 60), [trades])
  const paras = useMemo(() => last.a.split(/\n\n+/).filter(p => p.trim()).map(p => named(p, newest.length)), [last.a, newest.length])
  const slow = useLasting(last.state === 'waiting', 300)
  return (
    <div className={cx('says', old && 'old')} role="log" aria-label="Its answer" aria-busy={last.state !== 'done'}>
      {last.state === 'waiting' ? (
        slow && (
          <p className="thinking" aria-hidden>
            <Its />
            <i style={vars({ '--w': '74%' })} />
            <i style={vars({ '--w': '46%' })} />
          </p>
        )
      ) : (
        paras.map((p, i) => (
          <p key={i}>
            {i === 0 && <Its />}
            {p.map((x, k) =>
              x.trade != null && newest[x.trade - 1] ? (
                <Go key={k} className="link" href={`/agent/trades/${newest[x.trade - 1].id}`}>
                  {x.words}
                </Go>
              ) : (
                <Words key={k} words={wholeWords(x.words)} />
              ),
            )}
          </p>
        ))
      )}
    </div>
  )
}

/** Each word comes in as it's written, and the ones that are there stand still. */
const Words = ({ words }: { words: string }) => (
  <>
    {(words.match(/\S+\s*|\s+/g) ?? []).map((w, i) => (
      <span key={i}>{w}</span>
    ))}
  </>
)

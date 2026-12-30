'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useAccount } from '@/components/app/account'
import { useHx } from '@/components/app/state'
import { Beside, idOf, stage, useStage, type RingIn } from '@/components/stage'
import { Btn, Do, Main, Money, Page, Row, Rows, Side, TextLink, Tip, useInto, vars, Who, Whole } from '@/components/ui/kit'
import { useSignIn } from '@/components/wallet/Wallet'
import { coinSays, LUCK, saidOf, sure } from '@/lib/agent/chance'
import type { Finding } from '@/lib/agent/learn'
import { useEarly } from '@/lib/client/early'
import { useExample } from '@/lib/client/example'
import { usd } from '@/lib/client/format'
import { low } from '../account/words'
import { useRise } from '../money/rise'
import { count, dayOf } from '../past/words'
import { saysOf, theirs } from './found'
import { Line } from './line'
import { knownOf, looksLikeAddress, useReader, type Known, type On } from './reader'
import './read.css'

/**
 * Read any trader: paste an address that trades on Pacifica, and its trades are read one by one into a ring, the way your
 * agent reads yours. What came of them is beside it, how often coin flips would do as well, and what pays and what costs:
 * what's more than luck first, then what could be. Press one to see which trades it's about. It needs no wallet, and
 * nothing is saved.
 */
export function Read() {
  const { v } = useHx()
  const mine = useAccount()
  const { warm } = useSignIn()
  const { state, read, back, show } = useReader()
  const [text, setText] = useState('')
  const [blank, setBlank] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  // The example's trades lie there, faint, until there are others.
  const ex = useExample('learning')
  const example = useMemo(() => ex && knownOf(ex), [ex])
  const known = state.is === 'known' ? state.known : null
  const n = useRise(known?.trades.length ?? 0)
  const all = known != null && n >= known.trades.length
  const found = all ? known.found : []
  const looked = found.find(f => f.key === open) ?? null
  usePicture(state.is === 'start' ? example : known, known ? n : 0, looked?.trades ?? null, known)

  // The words change under whoever pressed: a screen reader goes on from the title, a keyboard from the field.
  const title = useRef<HTMLHeadingElement>(null)
  const field = useRef<HTMLInputElement>(null)
  useEarly(field, text, setText)
  const was = useRef(state.is)
  useEffect(() => {
    if (was.current === state.is) return
    const from = was.current
    was.current = state.is
    if (state.is === 'reading' || (state.is === 'known' && from === 'start')) title.current?.focus({ preventScroll: true })
    else if (state.is === 'start') field.current?.focus({ preventScroll: true })
  }, [state.is])
  useEffect(() => {
    if (state.is !== 'reading') return
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && back()
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [state.is, back])

  const go = (address: string) => {
    setOpen(null)
    setBlank(false)
    void read(address.trim())
  }
  const send = (e: FormEvent) => {
    e.preventDefault()
    if (text.trim()) go(text)
    else {
      setBlank(true)
      field.current?.focus()
    }
  }
  const seeExample = () => {
    setOpen(null)
    setBlank(false)
    if (example) show({ ...example, key: `${example.key} again` })
  }
  const another = () => {
    setOpen(null)
    setText('')
    back()
  }

  const whose = state.is === 'start' ? 'Nobody yet' : state.is === 'reading' ? state.who : (known?.who ?? 'An example trader')
  const under = !all ? 'It winds as it reads' : known.trades.length ? 'Wound from their trades' : 'Nothing in it yet'
  const wrong = state.is === 'start' ? state.wrong : null

  return (
    <Page className="read" data-is={all ? 'all' : state.is}>
      <Beside at="ring" className="wide">
        <b className="num">{whose}</b>
      </Beside>
      <p className="its tall">
        <b className="num">{whose}</b>
        <span>{under}</span>
      </p>
      <Side>
        <Who key={known?.key ?? state.is}>
          {state.is === 'start' ? (
            <>
              <h1 ref={title} tabIndex={-1}>
                Read any <br className="wide" />
                trader
              </h1>
              <p className="lead">
                <Whole>How they trade, and how much of it could be luck. No wallet needed.</Whole>
              </p>
            </>
          ) : state.is === 'reading' ? (
            <>
              <h1 ref={title} tabIndex={-1}>
                Reading
              </h1>
              <p className="lead num" aria-live="polite">
                {where(state.on)}
              </p>
            </>
          ) : (
            <Trades known={state.known} n={n} title={title} open={open} setOpen={setOpen}>
              {all && !mine && state.known.who && (
                <p className="sub yours">
                  Yours?{' '}
                  <TextLink onPress={v.connect} onPointerEnter={warm} onFocus={warm}>
                    Connect your wallet
                  </TextLink>
                  {' and your agent starts from them.'}
                </p>
              )}
            </Trades>
          )}
        </Who>
        <Do>
          {state.is === 'start' ? (
            <>
              <form id="read" className="field" onSubmit={send} noValidate>
                <input
                  ref={field}
                  value={text}
                  onChange={e => (setText(e.target.value), setBlank(false))}
                  // An address you paste is one you want read.
                  onPaste={e => {
                    const pasted = e.clipboardData.getData('text').trim()
                    if (!looksLikeAddress(pasted)) return
                    e.preventDefault()
                    setText(pasted)
                    go(pasted)
                  }}
                  placeholder="A Pacifica address"
                  aria-label="A Pacifica address"
                  aria-invalid={wrong != null || undefined}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="go"
                />
              </form>
              {/* What went wrong takes this line, so the field stays where it is. */}
              <p className="aside left">
                <span role="status">{blank ? <b>Paste an address first</b> : wrong ? <b>{wrong}</b> : 'Nothing is saved.'}</span>
                {blank ? ', or ' : ' '}
                <TextLink onPress={seeExample}>{blank ? 'see an example' : 'See an example'}</TextLink>
              </p>
              <Main>
                <Btn type="submit" form="read" data-go="read">
                  Read it
                </Btn>
              </Main>
            </>
          ) : state.is === 'reading' ? (
            <Main>
              <Btn soft onPress={back} data-go="stop">
                Stop
              </Btn>
            </Main>
          ) : (
            <>
              <Main>
                {!mine && <Btn href="/agent">Train your own</Btn>}
                <Btn soft={!mine} onPress={another} data-go="another">
                  {mine ? 'Read another' : 'Another'}
                </Btn>
              </Main>
            </>
          )}
        </Do>
      </Side>
      <Point known={all ? known : null} />
    </Page>
  )
}

/** Where a read has got, in a sentence. */
function where({ waits, at, fills }: On) {
  if (waits) return waits
  if (at === 'orders') return `${count(fills, 'fill')} read. Now their stops.`
  if (at === 'trades') return `${count(fills, 'fill')} read. Now what pays, and what costs.`
  return fills ? `${count(fills, 'fill')} so far.` : 'Every trade it made on Pacifica.'
}

/** What came of them, and what they show. */
function Trades({ known, n, title, open, setOpen, children }: { known: Known; n: number; title: React.RefObject<HTMLHeadingElement | null>; open: string | null; setOpen: (key: string | null) => void; children: ReactNode }) {
  const { trades, wins, net, coins, found, markets, first, fills, complete } = known
  const all = n >= trades.length
  useInto(open, () => title.current?.closest('.who')?.querySelector('[aria-expanded=true]')?.closest('.row'))
  if (!trades.length)
    return (
      <>
        <h1 ref={title} tabIndex={-1}>
          No trades <br className="wide" />
          closed yet
        </h1>
        <p className="lead num">{count(fills, 'fill')}, and none of them closed a trade.</p>
      </>
    )
  const words = `${n.toLocaleString('en-US')} ${n === 1 ? 'trade' : 'trades'}`
  const list = (fs: Finding[]) => (
    <Rows className="picks">
      {fs.map(f => (
        <Row key={f.key} words={theirs(saysOf(f))} right={<Money n={f.impact} />} open={open === f.key} onOpen={is => setOpen(is ? f.key : null)} data-found={f.key}>
          <p>{theirs(saidOf(f))}</p>
        </Row>
      ))}
    </Rows>
  )
  const [clear, maybe] = [found.filter(sure), found.filter(f => !sure(f))]
  // Where coin flips do as well, that says it already.
  const promise = !coins || coins.asWell <= LUCK
  return (
    <>
      <h1 ref={title} tabIndex={-1} className="num" style={vars({ '--n': `${trades.length.toLocaleString('en-US')} trades`.length })}>
        {words}
      </h1>
      <p className="lead num" aria-live="polite">
        {all ? (
          <>
            {wins} won, <Money n={net} /> after fees.
            {coins && <span className="coins"> {coinSays(coins)}</span>}
          </>
        ) : (
          'Reading them, one by one.'
        )}
      </p>
      {all && clear.length > 0 && list(clear)}
      {all && maybe.length > 0 && (
        <>
          <h2 className="maybe">Could be luck</h2>
          {list(maybe)}
        </>
      )}
      {all && (
        <p className="sub num">
          <Whole>{[first != null && `On ${count(markets, 'market')}, since ${low(dayOf(first / 1000))}.`, !complete && `From its newest ${fills.toLocaleString('en-US')} fills.`, promise && 'Past trades, not a promise.'].filter(Boolean).join(' ')}</Whole>
        </p>
      )}
      {children}
    </>
  )
}

/** The picture: their trades as one wire that runs into a ring, and each of them wound into it as it's read. */
let line: Line | null = null
const wire = () => (line ??= new Line())
const NONE: Known['trades'] = []
function usePicture(shown: Known | null, n: number, lit: number[] | null, known: Known | null) {
  const thing = wire()
  const only = useMemo(() => (lit ? new Set(lit) : null), [lit])
  const ring = useMemo<RingIn>(() => ({ key: known?.key ?? 'nobody', loops: (known?.trades ?? NONE).slice(0, n).map(t => ({ id: idOf('y', t.id), by: 'you', path: t.path, closed: t.at })), pot: 1 }), [known, n])
  // It tells the wire first; the stage below then draws it.
  useLayoutEffect(() => {
    thing.give({ trades: shown?.trades ?? NONE, read: n, lit: only, runs: known != null })
  })
  useStage({ place: 'wire', ring, thing, lit: only ? id => only.has(Number(String(id).slice(1))) : null })
}

/** On a laptop: point at a trade on the wire, and it says which one it is. */
function Point({ known }: { known: Known | null }) {
  const el = useRef<HTMLDivElement>(null)
  const [on, setOn] = useState<{ x: number; y: number; words: string } | null>(null)
  useLayoutEffect(
    () =>
      stage.follow(({ room, phone }) => {
        const s = el.current?.style
        if (!s) return
        const to = phone ? 'none' : ''
        if (s.display !== to) s.display = to
        const at = `${Math.round(room.y0 - 20)}px auto auto ${Math.round(room.x)}px`
        if (s.inset !== at) s.inset = at
        const w = `${Math.round(room.w)}px`
        const h = `${Math.round(room.y1 - room.y0 + 40)}px`
        if (s.width !== w) s.width = w
        if (s.height !== h) s.height = h
      }),
    [],
  )
  useEffect(() => setOn(null), [known])
  if (!known) return null
  return (
    <>
      <div
        ref={el}
        className="point"
        aria-hidden
        onPointerMove={e => {
          if (e.pointerType === 'touch') return
          const hit = wire().pick(e.clientX, e.clientY)
          setOn(was => (!hit ? null : was?.x === hit.x && was.y === hit.y ? was : { x: hit.x, y: hit.y, words: `${hit.t.symbol} ${usd(hit.t.pnl, { sign: true })}, ${low(dayOf(hit.t.at / 1000))}` }))
        }}
        onPointerLeave={() => setOn(null)}
      />
      {on && (
        <Tip x={on.x} y={on.y - 10} w={stage.at.W}>
          {on.words}
        </Tip>
      )}
    </>
  )
}

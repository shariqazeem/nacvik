'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useAccount } from '@/components/app/account'
import { useHx } from '@/components/app/state'
import { useRing, useStage } from '@/components/stage'
import { Btn, cx, Do, Its, Main, Money, Page, Row, Rows, Side, tell, TextLink, tone, Twice, useTo, Ways, wrong, Wrong } from '@/components/ui/kit'
import { usd } from '@/lib/client/format'
import { useHere } from '@/lib/client/here'
import { wholeWords } from '../past/words'
import { howAt } from '../how/steps'
import { fillWords } from '../words/useWords'
import { chartBy } from '@/lib/agent/chartsetup'
import { setupBy } from '@/lib/agent/setups'
import { NOBODY } from './nobody'
import { UnderRing } from './UnderRing'
import { actOf, captionOf, chartKeyOf, choiceOf, doingOf, drawnOn, factsOf, hereOf, marketOf, whenOf, whereOf, type Choice, type Key } from './setups'
import { useChoices, type On } from './useChoices'
import './choose.css'

/**
 * Picking what your agent trades. A setup is where a coin is on Trade: its name, and beside it what it would have made in
 * the last 30 days; under them the chart, with every trade it would have made drawn on it. You tap another one and see
 * another one, before anybody's money is on it. The button hands the one you're looking at to your agent.
 */

const AT = '/agent'

export function Choose({ on, asked }: { on: On; asked: Key | null }) {
  const h = useHx()
  const { v } = h
  const to = useTo()
  const router = useRouter()
  const here = useHere()
  const account = useAccount()
  const { mine, ring } = useRing()

  // ---- the one you're looking at ----
  const [picked, setPicked] = useState(asked)
  /** You came with one from your chart: it stays among them, on its pair and on any, while you look at the others. */
  const [chart, setChart] = useState(() => chartKeyOf(asked))
  useEffect(() => {
    setPicked(asked)
    if (chartKeyOf(asked)) setChart(chartKeyOf(asked))
  }, [asked])
  const { all, closed, give } = useChoices(on, picked ?? on.key, chart)
  const c = choiceOf(all, picked)
  const pick = (key: Key) => {
    setNo(null)
    setPicked(key)
    // It has an address, to come back to or to send to someone. Going back leaves the list, not the last thing you tapped.
    window.history.replaceState(null, '', to(`${AT}?setup=${key}`))
  }

  // ---- its trades, on one market at a time ----
  const [tapped, setTapped] = useState<string | null>(null)
  const symbol = marketOf(c.did, tapped, chartBy(c.key)?.on ?? v.market?.symbol ?? 'SOL')
  const others = useMemo(() => drawnOn(c.did, symbol), [c.did, symbol])
  const back = account && on.key != null ? { href: AT, words: 'Your agent' } : account ? { href: `${AT}?demo=trading`, words: 'An example agent at work' } : { href: howAt('learn'), words: 'Your agent. How it works' }
  // The candle you read says its prices where the line about the threads stands.
  const [reads, setReads] = useState(false)
  useStage({ place: 'setup', market: { id: `pac-${symbol}`, symbol }, tf: '4h', others, ring: account ? ring : NOBODY, to: back, on: e => e.what === 'read' && setReads(e.candle != null) })

  // ---- the button ----
  /** Who's looking, and what their agent goes by: until that's known there's nothing to press. */
  const known = v.known && (!account || on.state === 'here')
  const [no, setNo] = useState<string | null>(null)
  const its = account ? mine.its : 'Learning'
  const act = actOf(c, { account, its, testing: account && v.real.test != null && v.real.test.endedAt == null, closed, practised: account && on.key != null ? (mine.me?.readiness?.practice.n ?? 0) : 0 })
  const hand = async () => {
    setNo(null)
    if (v.preview != null) return tell('A preview: nothing was sent.')
    try {
      await give(c.key)
      tell(`It practises ${c.key === 'trades' ? 'your own setup' : c.key === 'words' ? 'your own words' : c.name} from now on.`, 'ok')
      if (here()) router.push(to(AT))
    } catch (e) {
      setNo(wrong(e))
    }
  }

  /** Your own words begin from these. A pair that only comes first isn't one it should keep to. */
  const change = c.key === 'words' || setupBy(c.key) ? () => (fillWords((setupBy(c.key)?.words ?? c.words.replace(/^“|”$/g, '')).replace(/ Any pair, \w+ first\.$/, ' Any pair.')), router.push(to('/agent/words'))) : null
  const edit = change && c.stands !== 'none' && <TextLink onPress={change}>Change it</TextLink>
  const caption = captionOf(c, symbol)
  const facts = factsOf(c.did)
  const under = [facts, hereOf(c.did, symbol)].filter(Boolean).join(' ')

  return (
    <Page className="picking" data-setup={c.key}>
      <div className="head">
        <h1 className="market">{c.name}</h1>
        {c.did && c.did.trades > 0 && <span className={cx('at num', tone(c.did.pnl))}>{usd(c.did.pnl, { sign: true })}</span>}
        {whenOf(c) && (
          <span className="when num">
            {c.did && c.did.trades > 0 ? (
              <>
                on past prices
                {whereOf(c.key) && <span className="wide"> of {whereOf(c.key)}</span>}, <span className="wide">the last </span>
              </>
            ) : (
              whereOf(c.key) && `on ${whereOf(c.key)}, `
            )}
            {whenOf(c)}
            {facts && <span className="wide">, after fees</span>}
          </span>
        )}
      </div>
      {caption && (
        <p className={cx('caption num wide', reads && 'gives-way')} data-over="">
          {caption}
        </p>
      )}
      <UnderRing href={back.href}>{!known ? '\u00a0' : account ? doingOf(its, on.key, on.from) : 'How it works'}</UnderRing>
      {c.did && c.did.markets.length > 1 && (
        <div className="foot">
          <Ways as="frames" name="Its trades on" value={symbol} words={c.did.markets.map(m => [m, m] as const)} onPick={setTapped} />
        </div>
      )}
      <Side>
        <div className="setups">
          <Rows className="picks wide">
            {all.map(x => (
              <Row key={x.key} words={<Name c={x} />} right={x.did ? x.did.trades ? <Money n={x.did.pnl} /> : 'No trades' : x.note} open={x.key === c.key} onOpen={() => pick(x.key)} data-setup={x.key}>
                <p>{wholeWords(x.words)}</p>
                {(factsOf(x.did) || edit) && (
                  <p className="num">
                    {wholeWords(factsOf(x.did, true) ?? '')} {x.key === c.key && edit}
                  </p>
                )}
              </Row>
            ))}
          </Rows>
          <Strip all={all} on={c.key} onPick={pick} />
          <div className="now tall">
            <p>
              <span className="full">{wholeWords(c.words)}</span>
              <span className="brief">{c.says}</span>
            </p>
            {(under || caption || edit) && (
              <p className="sub num">
                {wholeWords(under || caption)} {edit}
              </p>
            )}
          </div>
          <p className="sr" role="status">
            {c.name}. {facts ?? caption}
          </p>
        </div>
        <Do>
          <Wrong>{no}</Wrong>
          {act.does === 'give' && act.sure && <p className="aside left">{act.under}.</p>}
          <Main style={known ? undefined : { visibility: 'hidden' }}>
            {act.does === 'connect' ? (
              <Btn onPress={v.connect} under={act.under}>
                Connect wallet
              </Btn>
            ) : act.does === 'go' ? (
              <Btn href={act.to}>{act.words}</Btn>
            ) : act.sure ? (
              <Twice sure={act.sure} doing="Giving it this" onSure={hand}>
                Let it practise this
              </Twice>
            ) : (
              <Btn once onPress={hand} doing="Giving it this" under={act.under}>
                Let it practise this
              </Btn>
            )}
          </Main>
        </Do>
      </Side>
    </Page>
  )
}

/** Its name, with where it's traded when it's from a chart. The one your agent goes by has its ring beside it. */
const Name = ({ c }: { c: Choice }) =>
  c.on ? (
    <>
      <Its />
      {called(c)}
      <span className="sr">, the one it goes by</span>
    </>
  ) : (
    called(c)
  )
const called = (c: Choice) => (whereOf(c.key) ? `${c.name}, ${whereOf(c.key)}` : c.name)

/** All of them on a phone: one line you can push along, with the one you're on in ink and in view. */
function Strip({ all, on, onPick }: { all: Choice[]; on: Key; onPick: (key: Key) => void }) {
  const line = useRef<HTMLElement>(null)
  const first = useRef(true)
  useEffect(() => {
    const el = line.current
    const it = el?.querySelector<HTMLElement>('[aria-current=true]')
    if (el && it) el.scrollTo({ left: it.offsetLeft - 20, behavior: first.current || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
    first.current = false
  }, [on, all.length])
  return (
    <nav className="strip tall" ref={line} aria-label="Setups">
      {all.map(c => (
        <button key={c.key} type="button" aria-current={on === c.key} onClick={() => onPick(c.key)}>
          <Name c={c} />
        </button>
      ))}
    </nav>
  )
}

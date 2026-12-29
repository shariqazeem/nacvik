'use client'

import { useRouter } from 'next/navigation'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Beside, ringOfStrands, stage, useStage, type Id } from '@/components/stage'
import { Btn, Do, Go, Main, Page, Say, Side, useTo } from '@/components/ui/kit'
import { useStrangersTry, useWordsOpen } from '@/components/venue/lib'
import { useVenue } from '@/components/venue/store'
import { LUCK_ODDS } from '@/lib/agent/readiness'
import { usd } from '@/lib/client/format'
import { homeLook, HOME_MARKET } from '@/lib/example/home'
import { exampleRing } from '@/lib/example/ring'
import { count, sideWords } from '../past/words'
import { Head } from '../trade/Head'

/**
 * The front door. You're the dot, at the end of the live price; beside you is an agent, wound from its trader's trades and
 * its own practice. When it opens, those trades happen again, each when it really did, and wind the ring in front of you.
 *
 * The ring is the example's, and says so: there's nobody's agent to show yet.
 */
const RING = ringOfStrands('example', { ...exampleRing, real: [] }, LUCK_ODDS)
const ALL: [number, number] = [exampleRing.you.length, exampleRing.agent.length]
/** All of it: its climb, its rules and its trades. */
const ITS = '/agent?demo=ready'

export function Home() {
  const v = useVenue()
  const router = useRouter()
  const to = useTo()
  const tryIt = useStrangersTry()
  const words = useWordsOpen()
  const [{ tf, since }] = useState(homeLook)
  const { id, symbol } = HOME_MARKET
  const own = id === v.marketId
  const live = v.prices?.[id]
  useStage(
    useMemo(
      () => ({
        place: 'first',
        ring: RING,
        market: HOME_MARKET,
        tf,
        since,
        story: true,
        to: { href: ITS, words: 'An example agent' },
        you: { href: '/trade', words: 'You. Open the chart' },
        tell: (x: Id) => {
          const t = (String(x)[0] === 'y' ? exampleRing.you : exampleRing.agent)[Number(String(x).slice(1)) - 1]
          return t ? { words: `${sideWords(t.symbol, t.side)}, ${usd(t.pnl, { sign: true })}` } : null
        },
      }),
      [tf, since],
    ),
  )
  return (
    <Page data-page="first">
      <Head symbol={symbol} price={live?.price ?? (own ? v.price : null)} change={live?.change24h ?? (own ? v.change : null)} onMarket={() => router.push(to('/markets'))} />
      <Say>
        <h1>
          Train the agent
          <br />
          that trades for you.
        </h1>
        <p className="promise">It learns from your trades and your chart. It can’t use your money until its practice beats luck and you unlock it.</p>
        <nav className="ends wide" aria-label="More">
          <Go href="/how">How it works</Go>
          <Go href="/read">Read any trader</Go>
          <Go href="/risks">Risks</Go>
          <Go href="/privacy">Privacy</Go>
        </nav>
      </Say>
      <Beside at="you">
        <b>You</b>
      </Beside>
      <Beside at="ring">
        <b>Your agent</b>
        <Go className="link" href={ITS}>
          <Told />
        </Go>
      </Beside>
      <Side>
        <Do>
          {tryIt && <p className="aside left">Practice money, yesterday’s real prices. No wallet.</p>}
          {!tryIt && (
            <p className="aside left links">
              <Go href="/how" className="link tall">
                How it works
              </Go>
              {words && (
                <Go href="/agent/words" className="link">
                  <span className="wide">Type a strategy, see its last 30 days</span>
                  <span className="tall">Test your strategy</span>
                </Go>
              )}
            </p>
          )}
          <Main>
            <Btn href="/trade" under={v.wallet ? undefined : 'Free, no wallet needed'}>
              Open the chart
            </Btn>
          </Main>
        </Do>
      </Side>
    </Page>
  )
}

const wide = ([you, its]: [number, number]) => (you ? `An example: ${count(you, 'trade')}${its ? `, ${its} in practice` : ''}` : 'An example')
const tall = ([you, its]: [number, number]) => (you ? `An example: ${count(you + its, 'trade')}` : 'An example')

/** What the ring is wound from so far. It counts along while the trades wind in, and a screen reader hears only the whole. */
function Told() {
  const a = useRef<HTMLSpanElement>(null)
  const b = useRef<HTMLSpanElement>(null)
  useLayoutEffect(
    () =>
      stage.follow(at => {
        const n = at.told ?? ALL
        for (const [el, words] of [[a.current, wide(n)], [b.current, tall(n)]] as const) if (el && el.textContent !== words) el.textContent = words
      }),
    [],
  )
  return (
    <>
      <span className="sr">{wide(ALL)}</span>
      <span className="wide num" aria-hidden ref={a}>
        {wide(ALL)}
      </span>
      <span className="tall num" aria-hidden ref={b}>
        {tall(ALL)}
      </span>
    </>
  )
}

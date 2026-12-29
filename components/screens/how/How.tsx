'use client'

import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Beside, climbOfStrands, ringOfStrands, stage, useStage, type Id, type Scene } from '@/components/stage'
import { Btn, Do, Go, Main, Page, Say, Side, useTo, Ways } from '@/components/ui/kit'
import { useWordsOpen } from '@/components/venue/lib'
import { useVenue } from '@/components/venue/store'
import { LUCK_ODDS } from '@/lib/agent/readiness'
import { setupBy } from '@/lib/agent/setups'
import { usd } from '@/lib/client/format'
import { useSetups } from '@/lib/client/setups'
import { homeLook, HOME_MARKET } from '@/lib/example/home'
import { exampleRing, exampleSteps } from '@/lib/example/ring'
import { choicesOf, drawnOn, NOBODYS } from '../agent/setups'
import { count, sideWords } from '../past/words'
import { Head } from '../trade/Head'
import { afterHow, HOW, howAt, howBy, type StepKey } from './steps'
import './how.css'

/**
 * How it works, on the app's own stage: the chart you trade on, your trades winding into your agent, a setup's trades on
 * the chart, its practice climbing to where it beats luck, and you going into the ring when you unlock it. Each step leaves
 * things where the next one takes them up. The agent in it is the example, and says so.
 */
const KEY = 'how'
const PRACTISED = { ...exampleRing, real: [] }
/** Your trades alone, then with its practice, then trading: one ring all the way, so only what changed moves. */
const YOURS = ringOfStrands(KEY, { ...PRACTISED, agent: [] }, 1)
const READY = ringOfStrands(KEY, PRACTISED, LUCK_ODDS)
const TRADING = ringOfStrands(KEY, PRACTISED, LUCK_ODDS, true)
const CLIMB = climbOfStrands(PRACTISED, exampleSteps)
/** The one whose trades stand on the chart. */
const SHOWN = 'averages'
const AVERAGES: Scene['studies'] = [
  { id: 'ema:21', kind: 'ema', n: 21 },
  { id: 'ema:9', kind: 'ema', n: 9 },
]
const WORDS = HOW.map(s => [s.key, s.word] as const)
const DAY = 86_400_000

const tell = (x: Id) => {
  const t = (String(x)[0] === 'y' ? exampleRing.you : exampleRing.agent)[Number(String(x).slice(1)) - 1]
  return t ? { words: `${sideWords(t.symbol, t.side)}, ${usd(t.pnl, { sign: true })}` } : null
}

/** `fee`: what Nacvik takes of a real trade, in words, or null while it takes nothing. */
export function How({ fee }: { fee: string | null }) {
  const v = useVenue()
  const router = useRouter()
  const to = useTo()
  const words = useWordsOpen()
  const at = howBy(useSearchParams().get('step'))
  const next = afterHow(at.key)
  // It has an address of its own, to send to someone. Going back leaves the page, not the last step.
  const go = (key: StepKey) => window.history.replaceState(null, '', to(howAt(key)))

  const [{ tf, since }] = useState(homeLook)
  const [month] = useState(() => Date.now() - 31 * DAY)
  const setups = useSetups().data
  const others = useMemo(() => drawnOn(choicesOf(setups, false, NOBODYS).find(c => c.key === SHOWN)?.did ?? null, HOME_MARKET.symbol), [setups])
  const inside = useIn(at.key === 'unlock')
  const scene = useMemo((): Scene => {
    const you = { href: '/trade', words: 'You. Open the chart' }
    const chart = { market: HOME_MARKET, you } as const
    const its = { place: 'rise', climb: CLIMB, tell, you } as const
    const example = (state: string) => ({ href: `/agent?demo=${state}`, words: 'An example agent' })
    switch (at.key) {
      case 'chart':
        return { ...chart, place: 'open', tf: '1h', studies: AVERAGES }
      case 'learn':
        return { ...chart, place: 'first', tf, since, ring: YOURS, story: 'again', tell, to: example('ready') }
      case 'setup':
        return { ...chart, place: 'answer', tone: 0.5, tf: '4h', since: month, ring: YOURS, others, tie: 'dot', tell, to: example('ready') }
      case 'practice':
        return { ...its, ring: READY, to: example('ready') }
      case 'unlock':
        return { ...its, ring: inside ? TRADING : READY, inside, to: example('trading') }
    }
  }, [at.key, tf, since, month, others, inside])
  useStage(scene)

  const { id, symbol } = HOME_MARKET
  const own = id === v.marketId
  const live = v.prices?.[id]
  const [yours, its] = [exampleRing.you.length, exampleRing.agent.length]
  return (
    <Page data-page="how" data-step={at.key}>
      {at.key === 'setup' ? (
        <div className="head" key="setup">
          <span className="market">{setupBy(SHOWN)!.name}</span>
          <span className="when">on {symbol}, last 30 days</span>
        </div>
      ) : (
        (at.key === 'chart' || at.key === 'learn') && <Head symbol={symbol} price={live?.price ?? (own ? v.price : null)} change={live?.change24h ?? (own ? v.change : null)} onMarket={() => router.push(to('/markets'))} />
      )}
      <Say>
        <h1 key={at.key}>
          {at.title[0]}
          <br />
          {at.title[1]}
        </h1>
        <p className="promise" key={`${at.key} says`} aria-live="polite">
          {at.says}
        </p>
        <Ways as="frames" className="chapters" name="How it works" value={at.key} words={WORDS} onPick={go} />
      </Say>
      {(at.key === 'chart' || at.key === 'learn') && (
        <Beside at="you">
          <b>You</b>
        </Beside>
      )}
      {(at.key === 'practice' || at.key === 'unlock') && (
        <>
          {!inside && (
            <Beside at="start">
              <b>You</b>
            </Beside>
          )}
          <Beside at="yours" className="under">
            <span className="wide">{count(yours, 'trade')} of yours</span>
            <span className="tall">{yours} of yours</span>
          </Beside>
          <Beside at="its" className="under">
            {its} in practice
          </Beside>
        </>
      )}
      {at.key !== 'chart' && (
        // On a phone the thread to you runs where they'd stand while you give it a setup.
        <Beside at="ring" className={at.key === 'setup' ? 'wide' : undefined}>
          <b>Your agent</b>
          <Go className="link" href={at.key === 'unlock' ? '/agent?demo=trading' : '/agent?demo=ready'}>
            An example
          </Go>
        </Beside>
      )}
      <Side>
        <Do key={at.key}>
          {at.see && (at.key !== 'setup' || words) && (
            <p className="aside left">
              <Go href={at.see.href} className="link">
                {at.see.words}
              </Go>
            </p>
          )}
          {at.key === 'unlock' && (
            <p className="aside left">
              Your USDC sits in your own account on Pacifica, an exchange on Solana. Nacvik can’t take it out.{fee && ` Its fee is ${fee} of each order.`} You can lose what you put in:{' '}
              <Go href="/risks" className="link">
                read the risks
              </Go>
              .
            </p>
          )}
          <Main>{next ? <Btn onPress={() => go(next.key)}>Next</Btn> : <Btn href="/trade">Open the chart</Btn>}</Main>
        </Do>
      </Side>
    </Page>
  )
}

/** You go up its climb and into the ring, as you do when you hold the button: once its climb stands there. True when you're in. */
function useIn(on: boolean): boolean {
  const [inside, setInside] = useState(false)
  const first = useRef(true)
  useEffect(() => {
    if (!on) return void (first.current = false)
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return void setInside(true)
    // Straight from its address the climb is drawn first.
    const wait = first.current ? 1700 : 450
    first.current = false
    const a = setTimeout(() => stage.climbIn(1500), wait)
    const b = setTimeout(() => setInside(true), wait + 1520)
    return () => {
      clearTimeout(a)
      clearTimeout(b)
      setInside(false)
      stage.hold(0)
    }
  }, [on])
  return on && inside
}

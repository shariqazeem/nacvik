'use client'

import { useMemo, useState } from 'react'
import { useVenue } from '@/components/venue/store'
import { Beside, ringOfStrands, stage, useRing, useStage, type LoopIn, type Place, type RingIn, type Scene } from '@/components/stage'
import { useAllCandles, type OnChart } from '@/components/stage/chart'
import { Btn, Do, Door, Doors, Go, Hold, Main, Page, Say, Side, Who } from '@/components/ui/kit'
import { px, usd } from '@/lib/client/format'
import { exampleRing } from '@/lib/example/ring'

/**
 * Every place of the stage with the example agent, and the ways between them. This stands in for the pages.
 *
 * /lab/stage?place=first|trade|after|answer|agent|learn|past|account|corner&demo=learning|ready|trading&show=draft|open|its
 */
type Q = Record<string, string | undefined>
const HOUR = 3_600_000
const SOL = { id: 'pac-SOL', symbol: 'SOL' }
const HOME = ringOfStrands('example', { ...exampleRing, real: [] }, 20)

export function StageLab({ q }: { q: Q }) {
  const v = useVenue()
  const { ring, climb } = useRing()
  const [place, setPlace] = useState((q.place ?? 'first') as Place)
  const [given, setGiven] = useState(q.demo === 'trading')
  const [more, setMore] = useState<LoopIn[]>([])
  const { candles } = useAllCandles(SOL.id, '1h')
  const price = v.prices?.[SOL.id]?.price ?? candles?.[candles.length - 1]?.c ?? null

  // A trade on what the market did, set up once on the candles that are there.
  const back = (h: number) => candles?.[Math.max(0, candles.length - 1 - h)]
  const ready = !!candles?.length
  const trades = useMemo(() => {
    if (!ready) return null
    const [a, b, c] = [back(60)!, back(14)!, back(5)!]
    const side = (from: number, to: number) => (to >= from ? 'long' : 'short') as 'long' | 'short'
    const past: OnChart = { kind: 'past', by: 'you', id: 'y900', side: side(a.c, c.c), entry: a.c, exit: c.c, stop: null, target: null, openedAt: a.ts + HOUR, closedAt: c.ts + HOUR }
    const open = (by: 'you' | 'agent'): OnChart => ({ kind: 'open', by, id: by === 'you' ? 'y901' : 'p902', real: by === 'agent', side: 'long', entry: b.c, stop: b.c * 0.97, target: b.c * 1.05, openedAt: b.ts + HOUR })
    return { past, yours: open('you'), its: open('agent') }
  }, [ready]) // eslint-disable-line react-hooks/exhaustive-deps

  const own: RingIn | null = ring && { ...ring, loops: more.length ? [...ring.loops, ...more] : ring.loops, trading: given }
  const show = q.show
  const draft: OnChart | null = price == null ? null : { kind: 'draft', by: 'you', side: 'long', entry: price, stop: price * 0.978, target: price * 1.043, moves: ['stop', 'target'] }
  const scene: Scene = useMemo(() => {
    const at = { place, ring: place === 'first' ? HOME : own, to: { href: '/agent', words: 'Your agent' }, tell: (id: string | number) => ({ words: `Trade ${id}` }) }
    switch (place) {
      case 'first':
        return { ...at, market: SOL, tf: '4h', since: Date.UTC(2026, 9, 27), story: q.story !== '0', you: { href: '/trade', words: 'You. Make a trade' } }
      case 'trade':
        return { ...at, market: SOL, tf: '1h', pull: !show, trade: show === 'draft' ? draft : show === 'open' ? (trades?.yours ?? null) : null, others: show === 'its' && trades ? [trades.its] : [], say: h => ({ name: h.key, value: px(h.price ?? 0), words: h.key === 'dot' ? undefined : px(h.price ?? 0) }) }
      case 'after':
        return { ...at, market: SOL, tf: '1h', trade: trades?.past ?? null, tie: trades && more.length ? { trade: trades.past, id: more[more.length - 1].id } : null }
      case 'answer':
        return { ...at, market: SOL, tf: '4h' }
      case 'past':
        return { ...at, market: SOL, tf: '1h', trade: trades?.past ?? null, window: trades ? [trades.past.openedAt!, trades.past.closedAt!] : null }
      case 'agent':
      case 'share':
        return { ...at, climb, inside: given }
      default:
        return { ...at, market: place === 'learn' || place === 'words' ? SOL : null, tf: '1h' }
    }
  }, [place, own, climb, trades, draft, more, given, show, q.story])
  useStage(scene)

  const close = () => {
    const l: LoopIn = { id: 'y900', by: 'you', path: [0, 0.2, -0.3, -0.5, 0.1, 0.4, 0.9, 1.3, 1.1, 1.6], opened: trades!.past.openedAt, closed: trades!.past.closedAt }
    setPlace('after')
    stage.fly(l, { trade: trades!.past, ms: 1700, wait: 900, land: () => setMore([l]) })
  }
  const go = (p: Place) => () => setPlace(p)
  const jump = (
    <Doors>
      {(['first', 'trade', 'after', 'answer', 'agent', 'learn', 'past', 'account'] as Place[]).map(p => (
        <Door key={p} onPress={go(p)}>
          {p}
        </Door>
      ))}
    </Doors>
  )
  if (place === 'agent' || place === 'share')
    return (
      <Page data-page="agent">
        {!given && (
          <Beside at="start">
            <b>You</b>
          </Beside>
        )}
        <Beside at="yours" className="under">
          {climb?.yours.length ?? 0} trades of yours
        </Beside>
        <Beside at="its" className="under">
          {climb?.steps.length ?? 0} in practice
        </Beside>
        <Beside at="ring">
          <b>Your agent</b>
        </Beside>
        <Side>
          <Who>
            <h1>{given ? 'Trading' : (climb?.steps[climb.steps.length - 1]?.pot ?? 0) >= 20 ? 'Ready' : 'Learning'}</h1>
            {jump}
          </Who>
          <Do>
            <Main>
              {given ? (
                <Btn onPress={() => setGiven(false)}>Take it back</Btn>
              ) : (
                <Hold onHeld={() => setGiven(true)} onHolding={stage.hold}>
                  Hold to unlock
                </Hold>
              )}
            </Main>
          </Do>
        </Side>
      </Page>
    )
  if (place === 'first' || place === 'after' || place === 'answer')
    return (
      <Page data-page={place === 'first' ? 'first' : 'after'}>
        <Say>
          <h1>
            {place === 'first' ? (
              <>
                Train the agent
                <br />
                that trades for you.
              </>
            ) : (
              usd(1.98, { sign: true })
            )}
          </h1>
          <p className="promise">{place === 'first' ? 'It learns from your trades. It can’t use your money until its practice beats luck and you unlock it.' : 'Your trade closed.'}</p>
        </Say>
        <Beside at="you">
          <b>You</b>
        </Beside>
        <Beside at="ring">
          <b>Your agent</b>
          <Go className="link" href="/agent">
            65 trades
          </Go>
        </Beside>
        <Side>
          <Do>
            {q.jump && jump}
            <Main>
              <Btn onPress={go('trade')}>Make a trade</Btn>
            </Main>
          </Do>
        </Side>
      </Page>
    )
  return (
    <Page data-page={place}>
      {place === 'trade' && !show && <Beside at="hint">Pull down for long, up for short</Beside>}
      <Side>
        <Do>
          {jump}
          <Main>
            <Btn onPress={close}>Close it</Btn>
          </Main>
        </Do>
      </Side>
    </Page>
  )
}

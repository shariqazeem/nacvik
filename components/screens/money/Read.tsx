'use client'

import { useLayoutEffect } from 'react'
import { useColumn } from '@/components/app/column'
import { Step } from '@/components/app/Step'
import { useHx } from '@/components/app/state'
import { idOf, useRing } from '@/components/stage'
import { Btn, Money, Row, Rows, tell } from '@/components/ui/kit'
import { usd } from '@/lib/client/format'
import { low } from '../account/words'
import { dayOf } from '../past/words'
import { foundIn, saysOf } from '../read/found'
import { useLasting } from '../trade/press'
import { useCounts } from './counted'
import { useReading } from './reading'
import { useRise } from './rise'
import { Winding } from './Winding'

/** The line and the ring are drawn before the first trade steps onto them, in milliseconds. */
const LEAD = 700
/** The account sends this many of your trades, the newest. */
const MOST = 100

/**
 * You've just connected: your agent reads the trades you've already made. They have the whole stage meanwhile: one by one
 * they step onto the line and wind into its ring (Winding.tsx), and this says how many, how they went, and what it found.
 * Then the way on: USDC, and letting Nacvik place your orders.
 *
 * With nothing to read, or nothing left to do, you're straight on, and none of this is seen. From a trade you'd just
 * practised you're back at it: that's what you connected for, and the way on is its button.
 */
export function Read() {
  const { v, example } = useHx()
  const { show, shut } = useColumn()
  const { waiting, going, failed, got } = useReading()
  const { mine, ring, climb } = useRing()
  const { me } = mine
  const all = waiting ? 0 : v.preview ? (me?.you.stats.trades ?? 0) : got

  const next = !v.funded ? 'deposit' : !v.approved ? 'approve' : null
  const on = !waiting && (next == null || (all === 0 && !going && !failed))
  useLayoutEffect(() => {
    if (!on) return
    if (!example && document.querySelector('#page > [data-page=after]')) {
      shut()
      tell('You’re in. Your agent practises on live prices now.', 'ok')
    } else if (next) show(next)
    else shut()
  }, [on]) // eslint-disable-line react-hooks/exhaustive-deps

  // It runs up to what's read so far, and everything goes with it: the line, the ring, and how they went.
  const late = useLasting(all > 0 && ring == null, 2500)
  const drawn = all > 0 && (ring != null || late)
  const n = useRise(drawn ? all : 0, LEAD)
  useCounts(all > 0 ? n / all : failed ? null : 0)
  const done = n > 0 && n === all

  const closed = me?.you.closed ?? NONE
  const counted = new Set(climb?.yours)
  const so = closed.filter(p => counted.has(idOf('y', p.id)))
  const won = so.filter(p => (p.pnl ?? 0) > 0).length
  const made = Math.round(so.reduce((s, p) => s + (p.pnl ?? 0), 0) * 100) / 100

  const learned = me?.agent.learned ?? null
  const [pays, costs] = foundIn(learned)
  const found = done ? [pays[0], costs[0]].filter(f => f != null) : []
  const few = learned?.needed ?? 0
  // The account sends its newest hundred first. When there are more, how many more comes at the end.
  const older = going && all >= MOST && (v.me?.history?.trades ?? 0) <= MOST

  const first = v.me?.history?.first ? v.me.history.first / 1000 : closed.reduce((m, p) => Math.min(m, p.opened_at), Infinity)
  const markets = v.me?.history?.markets || new Set(closed.map(p => p.symbol)).size
  return (
    <>
      {drawn && (
        <Winding ring={ring} climb={climb} closed={closed} wallet={me?.wallet ?? ''} name={mine.name}>
          {Number.isFinite(first) && `Since ${low(dayOf(first))}${markets > 1 ? `, on ${markets} markets` : ''}`}
        </Winding>
      )}
      <Step
        name="read"
        title={
          n > 0 ? (
            <span className="num" data-read>
              {n} {n === 1 ? 'trade' : 'trades'} read
            </span>
          ) : failed && all === 0 ? (
            'Your trades didn’t load'
          ) : (
            'Reading your trades'
          )
        }
        main={
          <Btn busy={waiting} doing="One moment" onPress={() => (next ? show(next) : shut())} data-go="read">
            {waiting ? 'One moment' : next === 'deposit' ? 'Add USDC' : 'Go on'}
          </Btn>
        }
        leave="Close"
      >
        <p className="plain num">
          {n > 0 ? (
            <>
              {all > MOST && n > MOST && `Of the newest ${MOST}, `}
              {won} won, <Money n={made} /> after fees.
            </>
          ) : failed && all === 0 ? (
            'It tries again by itself. You can go on meanwhile.'
          ) : (
            'From Pacifica, by your address.'
          )}
        </p>
        <p className="sr" role="status">
          {done && `${n} ${n === 1 ? 'trade' : 'trades'} read. ${won} won, ${usd(made, { sign: true })} after fees.`}
        </p>
        <div className="found">
          {found.length > 0 && (
            <Rows className="small table">
              {found.map(f => (
                <Row key={f.key} words={saysOf(f)} right={<Money n={f.impact} />} />
              ))}
            </Rows>
          )}
          {done && older ? <p className="sub">Still reading the older ones.</p> : done && few > 0 && !going && <p className="sub">{few} more, and your agent writes its rules from them.</p>}
        </div>
        <p className="sub">It can’t use your money until its practice beats luck and you unlock it.</p>
      </Step>
    </>
  )
}
const NONE: never[] = []

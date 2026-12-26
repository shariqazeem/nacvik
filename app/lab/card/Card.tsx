'use client'

import { useMemo, useState } from 'react'
import { Beside, ringOfStrands, useStage } from '@/components/stage'
import { Mark, Page, Say } from '@/components/ui/kit'
import { LUCK_ODDS } from '@/lib/agent/readiness'
import { homeLook, HOME_MARKET } from '@/lib/example/home'
import { exampleRing } from '@/lib/example/ring'
import './card.css'

const RING = ringOfStrands('example', { ...exampleRing, real: [] }, LUCK_ODDS)

/** The home's own picture at a card's size: no menu, no button, and no price that would be old by tomorrow. */
export function Card() {
  const [{ tf, since }] = useState(homeLook)
  useStage(useMemo(() => ({ place: 'first', ring: RING, market: HOME_MARKET, tf, since }), [tf, since]))
  return (
    <Page data-page="card">
      <div className="logo">
        <Mark />
        <span>nacvik</span>
        <small>Perps on Solana</small>
      </div>
      <Say>
        <h1>
          Train the agent
          <br />
          that trades for you.
        </h1>
        <p>It learns from your trades and your chart. It can’t use your money until its practice beats luck and you unlock it.</p>
      </Say>
      <Beside at="you">
        <b>You</b>
      </Beside>
      <Beside at="ring">
        <b>Your agent</b>
      </Beside>
    </Page>
  )
}

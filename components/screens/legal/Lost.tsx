'use client'

import { useLayoutEffect, useState, type ReactNode } from 'react'
import { useStage } from '@/components/stage'
import { Btn, Do, Main, Page, Say, Side } from '@/components/ui/kit'
import { Wire } from '../account/wire'

/** Your wire, and nothing on it but you. */
function useBare() {
  const [wire] = useState(() => new Wire('nothing here'))
  useLayoutEffect(() => {
    wire.give({ legs: [], all: 1, open: 0, by: null, moved: 0 })
  })
  useStage({ place: 'account', ring: null, thing: wire })
}

const HOME = { href: '/', words: 'Open Nacvik' }

/** An address with nothing behind it (app/not-found.tsx), or a link with no agent behind it (../public/Taking.tsx). */
export function Lost({ is = 'lost', words = 'No page has this address.', on = HOME }: { is?: string; words?: ReactNode; on?: { href: string; words: string } }) {
  useBare()
  return (
    <Page className="lost" data-is={is}>
      <Say>
        <h1>Nothing here</h1>
        <p className="promise">{words}</p>
      </Say>
      <Side>
        <Do>
          <Main>
            <Btn href={on.href}>{on.words}</Btn>
          </Main>
        </Do>
      </Side>
    </Page>
  )
}

/** Afresh, from the server: what didn't load once isn't asked for again otherwise. Without a connection the page stays, and only draws itself again. */
const again = (reset: () => void) => (navigator.onLine === false ? reset() : window.location.reload())

/** A page that couldn't be drawn (app/error.tsx). Nothing on a page holds your money: that's said first. */
export function Failed({ reset }: { reset: () => void }) {
  useBare()
  return (
    <Page className="lost" data-is="failed">
      <Say>
        <h1>
          This page <br className="tall" />
          didn’t load
        </h1>
        <p className="promise">Your trades, their stops and your USDC are where they were.</p>
      </Say>
      <Side>
        <Do>
          <Main>
            <Btn onPress={() => again(reset)}>Try again</Btn>
            <Btn soft href="/">
              Open Nacvik
            </Btn>
          </Main>
        </Do>
      </Side>
    </Page>
  )
}

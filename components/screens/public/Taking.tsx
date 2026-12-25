'use client'

import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { useCallback, useMemo, useState } from 'react'
import { useHx } from '@/components/app/state'
import { useStage, type Id } from '@/components/stage'
import { Btn, Do, Door, Doors, Main, Page, Side, tell, Twice, useTo, Who, Whole, Wrong } from '@/components/ui/kit'
import { usd } from '@/lib/client/format'
import { useTakePass, type PassInfo } from '@/lib/client/pass'
import { useDays } from '../past/days'
import { sumOf } from '../past/trades'
import { count, sideWords, wholeWords, type Zone } from '../past/words'
import { useLasting } from '../trade/press'
import { send } from './copy'
import { Names } from './Names'
import { useRulesOf } from './rules'
import { useLinkIs, useOnward, usePassed, useTheirs, useTheirTrades } from './who'
import './public.css'

/** Only for a link that isn't one. */
const Lost = dynamic(() => import('../legal/Lost').then(m => m.Lost))

/**
 * An agent somebody passed on to you, before you take it: the same climb and ring as your own page has, as they were the
 * day the link was made, with its rules and every trade behind it, losses too. Taking it changes what your own agent
 * trades by, so the page says what that ends, and asks twice when that's real trading or a live test.
 */
export function Taking() {
  const t = useTheirs()
  const { code, info } = usePassed()
  const p = info!
  const trades = useTheirTrades()
  const { you, practice, before } = trades
  const { zone } = useDays()
  const rules = useRulesOf(t).n
  const all = useMemo(() => new Map([you, practice, before].flat().map(x => [x.id, x])), [you, practice, before])
  const what = useCallback(
    (id: Id) => {
      const x = all.get(String(id))
      return x ? { words: `${sideWords(x.symbol, x.side)}, ${usd(x.pnl, { sign: true })}` } : null
    },
    [all],
  )
  useStage({ place: 'agent', ring: t.ring, climb: t.climb, tell: what })

  const its = practice.length ? practice : before
  return (
    <Page data-page="agent">
      <Names you={you} practice={practice} rules={rules > 0} ring={t.name} from={p.name} />
      <Side>
        <Who>
          <h1>For you</h1>
          <p className="lead">
            {wholeWords(`From ${p.name}: their agent as it was on ${dateOf(p.at, zone)}, with its rules${p.lessons > 0 ? ` and ${count(p.lessons, 'trade')} of theirs as lessons` : ''}.`)}
          </p>
          {p.follow && p.status === 'open' && <p className="sub">They share the trades they close from now on, too.</p>}
          <Doors>
            {rules > 0 && (
              <Door href={`${t.base}/rules`} short={count(rules, 'rule')}>
                {count(rules, 'rule')} it goes by
              </Door>
            )}
            {its.length > 0 && (
              <Door href={`${t.base}/trades`} short={`${its.length} in practice`}>
                {count(its.length, 'practice trade')}, {usd(sumOf(its).pnl, { sign: true })}
              </Door>
            )}
            {you.length > 0 && (
              <Door href={`${t.base}/trades?of=trader`} short={`${you.length} of theirs`} lead>
                {p.name}’s own {count(p.record.trades, 'trade')}, {usd(p.record.pnl, { sign: true })}
              </Door>
            )}
          </Doors>
        </Who>
        <Take p={p} code={code} />
      </Side>
    </Page>
  )
}

/** What taking it ends for you, and the button. Or why it can't be taken. */
function Take({ p, code }: { p: PassInfo; code: string }) {
  const { v } = useHx()
  const router = useRouter()
  const to = useTo()
  const on = useOnward()
  const link = useLinkIs()
  const take = useTakePass(code)
  const [no, setNo] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const { dayIn } = useDays()
  const run = async () => {
    setNo(null)
    try {
      await take.mutateAsync()
      setDone(true)
      tell(`Your agent goes by ${p.name}’s rules now, and practises them.`, 'ok')
      router.push(to('/agent'))
    } catch (e) {
      setNo(e instanceof Error && e.message ? e.message : 'That didn’t go through. Try again.')
    }
  }

  const account = v.signedIn && !v.guest
  const learned = account ? v.me?.agent.learned : null
  const has = learned?.inherited
  /** Taken, and set aside since: it goes by your own again. */
  const aside = has != null && (has.keep === 'mine' || learned?.strategy?.by === 'you')
  const is = done ? 'taken' : link
  if (is === 'taken' || is === 'gone')
    return (
      <Do>
        <p className="then">
          <Whole>
            {is === 'taken'
              ? aside
                ? 'You’ve taken this one. Yours goes by your own rules now.'
                : `Yours goes by these rules${has ? ` since ${dayIn(has.since)}` : ' now'}.`
              : `Someone has taken this one. Ask ${p.name} for a new link.`}
          </Whole>
        </p>
        <Main>
          <Btn href={on.href}>{on.words}</Btn>
        </Main>
      </Do>
    )
  // You made it, and see what they'll see.
  if (is === 'yours')
    return (
      <Do>
        <p className="then">
          <Whole>{p.status === 'open' ? 'This is what they’ll see. It’s for one person, once.' : 'Someone has taken this one. Each person needs their own.'}</Whole>
        </p>
        <Main>{p.status === 'open' ? <Btn onPress={() => send(`${location.origin}/pass/${code}`, `${p.name}’s agent`)}>Copy the link</Btn> : <Btn href="/agent/pass">Make another</Btn>}</Main>
      </Do>
    )
  const trading = account && v.real.agentMode !== 'off'
  const testing = account && v.real.test != null && v.real.test.endedAt == null
  const own = learned?.strategy != null
  return (
    <Do>
      <p className="then">
        {trading
          ? 'Yours trades your money now. Taking this stops that, until it’s ready on these rules and you unlock it again.'
          : testing
            ? 'Taking this ends your live test. Yours practises these rules instead.'
            : own
              ? 'Yours goes by these rules instead, and practises them first. Its own stay a tap away.'
              : 'Yours practises these rules first, with practice money. It never gets your own before it’s ready.'}
      </p>
      <p className="aside left">Not advice. Perps can lose what you put in.</p>
      <Wrong>{no}</Wrong>
      <Main>
        {!account ? (
          <Btn onPress={v.connect} under="To take it to your own agent">
            Connect wallet
          </Btn>
        ) : trading || testing ? (
          <Twice sure={trading ? 'Take it, and stop trading' : 'Take it, and end the test'} onSure={run} doing="Taking it">
            Take it
          </Twice>
        ) : (
          <Btn once onPress={run} doing="Taking it">
            Take it
          </Btn>
        )}
      </Main>
    </Do>
  )
}

const dateOf = (sec: number, zone?: Zone) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: zone })

/** Its link is being read, didn't load, was taken back, or has no agent behind it. */
export function NoLink() {
  const on = useOnward()
  const { state, from } = usePassed()
  const { v } = useHx()
  if (state === 'none') return <Lost is="no-link" words={<Whole>No agent has this link. Ask whoever sent it for a new one.</Whole>} on={on} />
  if (state !== 'back') return <Reading />
  const yours = v.signedIn && !v.guest && v.me?.public?.name === from
  return yours ? <Lost is="taken-back" words="You took this link back." on={{ href: '/agent/pass', words: 'Make another' }} /> : <Lost is="taken-back" words={<Whole>{`${from} took this link back. Ask them for a new one.`}</Whole>} on={on} />
}

function Reading() {
  const { state } = usePassed()
  const on = useOnward()
  useStage({ place: 'corner', ring: null })
  const late = useLasting(state === 'loading', 500)
  return (
    <Page data-page="agent">
      <Side>
        <Who>
          <h1>For you</h1>
          <p className="lead">{state === 'failed' ? 'It didn’t load. Trying again.' : late ? 'Reading what it knows.' : null}</p>
        </Who>
        <Do>
          <Main>
            <Btn href={on.href}>{on.words}</Btn>
          </Main>
        </Do>
      </Side>
    </Page>
  )
}

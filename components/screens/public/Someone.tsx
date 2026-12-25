'use client'

import { Fragment, useCallback, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useHx } from '@/components/app/state'
import { useStage, type Id } from '@/components/stage'
import { Btn, Do, Door, Doors, Main, Money, Page, Side, TextLink, Who } from '@/components/ui/kit'
import { LUCK_ODDS } from '@/lib/agent/readiness'
import { usd } from '@/lib/client/format'
import { TEST_TRADES } from '@/lib/live/livetest'
import { aboutReady, each, luckWords } from '../agent/now'
import { useDays } from '../past/days'
import { sumOf, type Trade } from '../past/trades'
import { count, sideWords } from '../past/words'
import { send } from './copy'
import { Names } from './Names'
import { useRulesOf } from './rules'
import { useOnward, useTheirs, useTheirTrades } from './who'
import './public.css'

/**
 * Somebody's agent, for anyone: the same climb and ring as your own, under its name, which stands where its trader typed
 * it (../share/Share.tsx). Where it stands is one sentence, and everything behind it is a door away, losses too: its
 * rules, its practice, its real trades and its trader's.
 */
export function Someone() {
  const t = useTheirs()
  const a = t.a!
  const trades = useTheirTrades()
  const { v } = useHx()
  const on = useOnward()
  const { dayIn } = useDays()
  const rules = useRulesOf(t).n
  const trading = t.its === 'Trading'
  const { you, practice, real, before } = trades
  const all = useMemo(() => new Map([you, practice, before, real].flat().map(x => [x.id, x])), [you, practice, before, real])
  const what = useCallback(
    (id: Id) => {
      const x = all.get(String(id))
      return x ? { words: `${sideWords(x.symbol, x.side)}, ${usd(x.pnl, { sign: true })}`, ...(x.view ? { href: `${t.base}/trades/${x.id}` } : {}) } : null
    },
    [all, t.base],
  )
  useStage({ place: 'agent', ring: t.ring, climb: t.climb, inside: trading, tell: what })

  const now = useMemo(() => aboutIt(t.its, a, rules > 0, practice, real), [t.its, a, rules, practice, real])
  /** You're looking at your own, as others see it. */
  const own = v.me?.public?.on && v.me.public.name === a.name
  const done = real.length + trades.open.real.length
  const practised = practice.length ? practice : before
  return (
    <Page data-page="agent">
      <Names you={you} practice={practice} rules={rules > 0} trading={trading} ring={t.its} />
      <Side>
        <Who>
          <p className="is-a">An AI trading agent, public since {dayIn(a.publicSince)}</p>
          <h1 className="named" style={{ '--n': Math.max(7, a.name.length) } as CSSProperties}>
            {a.name}
          </h1>
          <Lead {...now} pot={a.climb.pot} />
          <Doors>
            {rules > 0 && (
              <Door href={`${t.base}/rules`} short={count(rules, 'rule')}>
                {count(rules, 'rule')} from its trader
              </Door>
            )}
            {/* The rest of them are a tap away from there. */}
            {(trading || !practised.length) && done > 0 ? (
              <Door href={`${t.base}/trades?of=real`} short={count(done, 'trade')}>
                {count(done, 'real trade')}
                {real.length > 0 && (
                  <>
                    , <Money n={sumOf(real).pnl} />
                  </>
                )}
              </Door>
            ) : practised.length ? (
              <Door href={`${t.base}/trades`} short={count(practised.length, 'trade')}>
                {count(practised.length, 'practice trade')}, <Money n={sumOf(practised).pnl} />
              </Door>
            ) : (
              you.length > 0 && (
                <Door href={`${t.base}/trades?of=trader`} short={count(you.length, 'trade')}>
                  {count(you.length, 'trade')} of its trader’s
                </Door>
              )
            )}
            {!trading && practised.length > 0 && done > 0 && (
              <Door href={`${t.base}/trades?of=real`} short={a.test?.running ? 'Live test' : `${done} real`} lead={a.test?.running}>
                {a.test?.running ? 'Its live test' : count(done, 'real trade')}
              </Door>
            )}
            {!t.alone && (
              <Door href="/agents" short="Others">
                Other agents
              </Door>
            )}
          </Doors>
        </Who>
        <Do>
          <p className="aside left">Past trades, losses included. Not advice.</p>
          <Main>
            {own ? (
              <>
                <Btn onPress={() => send(a.url, `${a.name}’s agent`)}>Copy the link</Btn>
                <Btn soft href="/agent/share">
                  Change it
                </Btn>
              </>
            ) : (
              <Btn href={on.href}>{on.words}</Btn>
            )}
          </Main>
        </Do>
      </Side>
    </Page>
  )
}

type Now = { words: string; odds?: string; sub: ReactNode }

/** Where it stands, for someone who has never seen it. */
function aboutIt(its: string, a: ReturnType<typeof useTheirs>['a'] & {}, rules: boolean, practice: Trade[], real: Trade[]): Now {
  // Whose money it was comes before the numbers. The door under it says what they made; a phone's is too short for that,
  // so there it stands here.
  const made = (l: Trade[], money: string) => {
    const s = sumOf(l)
    return s.n
      ? `In ${money}, ${each(s) ?? `${s.won} of ${s.n} won`}`.split(/, (?=\d+ lost)/).map((x, i, all) => (
          <Fragment key={x}>
            <span className="in-one">
              {x}
              {i < all.length - 1 ? (
                ','
              ) : (
                <span className="tall">
                  : <Money n={s.pnl} />
                </span>
              )}
            </span>{' '}
          </Fragment>
        ))
      : null
  }
  if (its === 'Trading') return { words: a.agent.mode === 'ask' ? 'It trades its trader’s money, and asks before each trade.' : 'It trades its trader’s money by itself.', sub: made(real, 'real USDC') ?? 'It hasn’t closed a real trade yet.' }
  if (a.test?.running)
    return {
      words: 'It’s learning, and in a live test with real USDC.',
      sub: (
        <>
          {a.test.trades} of {TEST_TRADES} trades so far
          {a.test.closed > 0 && (
            <>
              : <Money n={a.test.pnl} />
            </>
          )}
        </>
      ),
    }
  const { pot } = a.climb
  if (its === 'Ready' || pot >= 2) {
    const r = aboutReady({ pot, sum: sumOf(practice) })
    return { words: `${its === 'Ready' ? 'It’s ready' : 'It’s learning'}. ${r.words}`, odds: r.odds, sub: made(practice, 'practice') }
  }
  if (!rules) return { words: 'It’s learning how its trader trades.', sub: 'It writes its rules after five of their trades.' }
  if (!practice.length) return { words: 'It has its rules, and practises by them now.', sub: null }
  return { words: 'It’s learning. Luck still does as well.', sub: made(practice, 'practice') }
}

/** The sentence, and where it's about luck, what that means one tap away. */
function Lead({ words, odds, sub, pot }: Now & { pot: number }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <p className="lead">
        {words}
        {odds && (
          <>
            {' '}
            <TextLink onPress={() => setOpen(o => !o)} aria-expanded={open}>
              {odds}
            </TextLink>
            .
          </>
        )}
      </p>
      {odds && open ? (
        <p className="sub turn">
          {luckWords(pot)}
          {pot < LUCK_ODDS && ` It’s ready at 1 in ${LUCK_ODDS}.`}
        </p>
      ) : (
        sub && <p className="sub num">{sub}</p>
      )}
    </>
  )
}

'use client'

import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'next/navigation'
import { useMemo, useRef, useState } from 'react'
import { useColumn } from '@/components/app/column'
import { toMarket, useResult } from '@/components/app/held'
import { useHx } from '@/components/app/state'
import { useRing, useStage } from '@/components/stage'
import { Btn, cash, cx, Do, Hold, Its, Main, Money, Page, TextLink, tone, useTo, X } from '@/components/ui/kit'
import { usd } from '@/lib/client/format'
import { useHere } from '@/lib/client/here'
import { TEST_DAYS, TEST_LOSS_USD, TEST_TRADES, type LiveTest } from '@/lib/live/livetest'
import { UnderRing } from '../agent/UnderRing'
import { sumOf, useTrades } from '../past/trades'
import { count, dayIn, sideWords } from '../past/words'
import { Places } from './Places'
import { tenOf } from './ten'
import '../rules/rules.css'
import './test.css'

/**
 * A live test: ten small trades with your own USDC before your agent is ready, because you started it, and only that
 * much. The page shows what it can cost before anything is held down, what it has made while it runs, and why it ended.
 *
 * It unlocks nothing: its practice goes on beside it, and that is still what says it's ready.
 */

const AT = '/agent/test'

export function Test() {
  const h = useHx()
  const { v } = h
  const col = useColumn()
  const to = useTo()
  const t = useTrades()
  const { now, result: comesTo } = useResult()
  const { ring } = useRing()
  useStage({ place: 'corner', ring })

  const { example, its, state } = t
  const visitor = !example ? false : !h.demo
  const test = example ? null : (v.real.test ?? null)
  const running = test && test.endedAt == null ? test : null
  const again = useSearchParams().get('again') != null
  const last = test && !running && !again ? test : null
  const mounted = useHere()
  const restart = (on: boolean) => window.history[on ? 'pushState' : 'replaceState'](null, '', to(on ? `${AT}?again=1` : AT))

  const held = example ? undefined : v.positions().find(p => p.by === 'agent')
  const open = running && held ? (t.open.real[0] ?? null) : null
  const ten = useMemo(() => tenOf(running ?? last, t.real, open), [running, last, t.real, open])

  // ---- what stands in the way of starting one ----
  const here = state === 'here' && (example || !v.loading)
  const needs = example || running || last ? null : v.real.mayTest === false ? 'closed' : its === 'Trading' ? 'trading' : its === 'Ready' ? 'ready' : !t.rules ? 'rules' : !v.funded ? 'deposit' : !v.approved ? 'approve' : null
  const can = here && !example && !running && !last && !needs
  // Sized and checked by the server as it would place it, each time you're about to start, and again once your balance or your limits change.
  const plan = useQuery({ queryKey: ['live-test-plan', v.wallet, v.money.example, Math.floor(v.real.account?.balance ?? 0), v.real.mine?.now], queryFn: () => v.money.testPlan(), enabled: can, staleTime: 0, gcTime: 0, retry: false, refetchOnWindowFocus: false })
  const p = can ? plan.data : undefined
  const refused = can && plan.error ? plan.error.message : null
  // The smallest order there is doesn't fit: more USDC or a wider limit makes room, trying again doesn't.
  const small = refused != null && /With more USDC/.test(refused)
  const pairs = refused != null && /needs another pair/.test(refused)

  const [no, setNo] = useState<string | null>(null)
  const go = async (what: 'start' | 'stop') => {
    setNo(null)
    try {
      await v.money.liveTest(what)
      if (what === 'start' && mounted()) restart(false)
    } catch (e) {
      hold(0)
      setNo(e instanceof Error && e.message ? e.message : 'That didn’t go through. Try again.')
    }
  }
  /** While you hold, your dot goes into the first of the ten. */
  const places = useRef<HTMLDivElement>(null)
  const hold = (k: number) => {
    places.current?.style.setProperty('--k', String(k))
    places.current?.toggleAttribute('data-starting', k > 0)
  }

  /** What it comes to at its stop: the open one's, or the most its next order could lose. */
  const lose = open && held ? (held.stop != null ? comesTo({ ...held, amount: held.real.amount }, held.stop) : null) : p ? -p.worstUsd : null
  const result = running || last ? ten.now : null

  return (
    <Page flow className="rules test" data-page="test">
      <UnderRing name="Live test">{!running ? (last ? `Over, ${dayIn(last.endedAt!)}` : 'Before it’s ready') : `${ten.spots.filter(s => s.is === 'over' || s.is === 'open').length} of ${TEST_TRADES}, ${left(running)}`}</UnderRing>

      <section className="places" aria-label="Its trades, and where it stops">
        <div ref={places}>
          <Places ten={ten} lose={lose} words={lose == null ? null : open ? `At its stop, ${usd(lose, { sign: true })}` : `One trade loses ${p?.upTo ? 'up to ' : ''}${usd(-lose)} at its stop`} />
        </div>
      </section>

      <div className="whose" data-refused={(!running && !last && refused != null) || undefined}>
        {running ? (
          <Now t={running} open={open} held={held ? { words: `${sideWords(held.symbol, held.side)} is open`, href: toMarket(held.marketId), pnl: now(held) } : null} stopped={v.real.today.stopped} limits={() => col.show('limits')} />
        ) : last ? (
          <Over t={last} />
        ) : (
          <Before visitor={visitor} needs={needs} practice={sumOf(t.practice)} stopped={!example && v.real.today.stopped} refused={refused} />
        )}
      </div>

      <Do>
        <div className="order" aria-live="polite">
          {result != null ? (
            <>
              <h1 className={cx('num', result < -0.004 ? 'lost' : result > 0.004 && tone(result))}>{usd(result, { sign: Math.abs(result) > 0.004 })}</h1>
              <p>
                <b>Real USDC</b>, after fees
              </p>
              <Under no={no}>{score((running ?? last)!, open != null)}</Under>
            </>
          ) : (
            here && (
              <>
                <h1 className="num">{usd(TEST_LOSS_USD)}</h1>
                <p>
                  <b>Real USDC</b>, the most it may lose
                </p>
                <Under no={no}>{p ? `Each trade puts in ${cash(p.marginUsd)} at ${p.leverage}×` : 'In the smallest orders there are'}</Under>
              </>
            )
          )}
        </div>
        <Main>
          {!here ? null : running ? (
            <>
              {held && <Btn href={toMarket(held.marketId)}>Watch it</Btn>}
              <Btn soft once doing="Ending it" onPress={() => go('stop')}>
                End it
              </Btn>
            </>
          ) : last ? (
            <Btn onPress={() => restart(true)}>Start another</Btn>
          ) : visitor ? (
            <Btn onPress={() => v.connect()}>Connect wallet</Btn>
          ) : example ? (
            <Btn href="/agent" out>Train your own</Btn>
          ) : needs === 'deposit' ? (
            <Btn onPress={() => col.show('deposit')}>Add USDC</Btn>
          ) : needs === 'approve' ? (
            <Btn onPress={() => col.show('approve')}>Let it place orders</Btn>
          ) : needs === 'rules' ? (
            <Btn href="/agent">Pick a setup</Btn>
          ) : needs ? (
            <Btn href="/agent">Your agent</Btn>
          ) : refused ? (
            <>
              {small && <Btn onPress={() => col.show('deposit')}>Add USDC</Btn>}
              {small ? (
                <Btn soft onPress={() => col.show('limits')}>
                  Your limits
                </Btn>
              ) : pairs ? (
                <Btn href="/agent/rules?rule=pairs">Its pairs</Btn>
              ) : (
                <Btn soft busy={plan.isFetching} onPress={() => plan.refetch()}>
                  Try again
                </Btn>
              )}
              {test && again && <X label="Back to the last one" onPress={() => restart(false)} />}
            </>
          ) : (
            <>
              <Hold disabled={!p} onHeld={() => go('start')} onHolding={hold} doing="Starting it" sure="Press again to start it with real USDC">
                Hold to start
              </Hold>
              {test && again && <X label="Back to the last one" onPress={() => restart(false)} />}
            </>
          )}
        </Main>
      </Do>
    </Page>
  )
}

/** What's under the number, or why what you pressed didn't go through, in the same place: nothing over it moves. */
const Under = ({ no, children }: { no: string | null; children: string }) => (no ? <p role="alert">{no}</p> : <p className="sub num">{children}</p>)

/** "5 days left", and on its last day "3 hours left". */
function left(t: LiveTest) {
  const sec = Math.max(0, t.until - Date.now() / 1000)
  return `${sec > 86_400 ? count(Math.ceil(sec / 86_400), 'day') : count(Math.max(1, Math.ceil(sec / 3600)), 'hour')} left`
}
const score = (t: LiveTest, open: boolean) => (!t.closed ? (open || t.open ? 'Its first trade is open' : 'No trades yet') : `${count(t.closed, 'trade')}, ${t.wins} won${open || t.open ? ', and one open' : ''}`)

/** What it is, before you hold anything down. */
function Before({ visitor, needs, practice, stopped, refused }: { visitor: boolean; needs: string | null; practice: { n: number; pnl: number }; stopped: boolean; refused: string | null }) {
  return (
    <>
      <p>{TEST_TRADES} small trades with your own USDC.</p>
      <ul className="terms still">
        <li>One at a time</li>
        <li>{TEST_DAYS} days at most</li>
        <li>Every one has a stop</li>
        <li>One tap ends it</li>
      </ul>
      {needs === 'closed' ? (
        <p>Live tests aren’t open to everyone yet.</p>
      ) : needs === 'trading' ? (
        <p>It trades your balance already, so there’s nothing to test.</p>
      ) : needs === 'ready' ? (
        <p>It’s ready now, so there’s nothing left to test. You can unlock it.</p>
      ) : needs === 'rules' ? (
        <p>It needs rules first: from five trades of yours, or in your own words.</p>
      ) : refused ? (
        // In its own words where the server has it say them. What would make room is on the buttons.
        <p role="alert">
          {/\b(I|my)\b/.test(refused) && <Its />} {refused.replace(/ With more USDC\b.*$/, '')}
        </p>
      ) : stopped ? (
        <p>Your day has reached its limit, so it would trade from 00:00 UTC.</p>
      ) : (
        <p className="grey">
          It unlocks nothing<span className="rest">: its practice still says when it’s ready</span>.
          {!visitor && practice.n > 0 && (
            <span className="so-far">
              {' '}
              So far that’s{' '}
              <TextLink href="/agent/trades">
                {count(practice.n, 'trade')}, <Money n={practice.pnl} />
              </TextLink>
              .
            </span>
          )}
        </p>
      )}
    </>
  )
}

/** Where a running one stands: what's open, or what it's waiting for. */
function Now({ t, open, held, stopped, limits }: { t: LiveTest; open: unknown; held: { words: string; href: string; pnl: number } | null; stopped: boolean; limits: () => void }) {
  return (
    <>
      <p>
        {held ? (
          <>
            {held.words}, <Money n={held.pnl} /> now.
          </>
        ) : stopped ? (
          'Your day ended at its limit. It trades again at 00:00 UTC.'
        ) : t.open ? (
          'Checking its last trade on the exchange.'
        ) : (
          (t.note?.text ?? 'It looks every minute, and trades when its rules fit.')
        )}
        {!held && !stopped && !t.open && t.note?.limits && (
          <>
            {' '}
            <TextLink onPress={limits}>Your limits</TextLink>
          </>
        )}
      </p>
      <p className="grey">{held || open ? 'End it, and this trade stays open with its stop and target.' : 'It practises on beside this, and that’s still what says it’s ready.'}</p>
    </>
  )
}

const ENDS: Record<NonNullable<LiveTest['end']>, string> = {
  trades: `All ${TEST_TRADES} trades are done.`,
  days: `Its ${TEST_DAYS} days are over.`,
  loss: `One more trade could have taken it past ${usd(-TEST_LOSS_USD, { sign: true })}.`,
  you: 'You ended it.',
  unlocked: 'You unlocked your agent, so the test ended.',
  key: 'You took its key back, so the test ended.',
  strategy: 'Its rules changed, so the test ended.',
}
/** How it ended. */
const Over = ({ t }: { t: LiveTest }) => (
  <>
    <p>
      {ENDS[t.end ?? 'you']}
      {t.open > 0 && t.end !== 'key' && ' Its last trade is still open, with its stop and target.'}
    </p>
    <p className="grey">
      It unlocked nothing: its practice still says when it’s ready.{' '}
      {t.trades > 0 && <TextLink href="/agent/trades?of=real">Its real trades</TextLink>}
    </p>
  </>
)

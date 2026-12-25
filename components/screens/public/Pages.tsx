'use client'

import { useMemo } from 'react'
import { useStage } from '@/components/stage'
import { Btn, cx, Do, Main, Page, Row, Rows, tone } from '@/components/ui/kit'
import { usd } from '@/lib/client/format'
import { UnderRing } from '../agent/UnderRing'
import { LogOf } from '../past/Log'
import { PastOf } from '../past/Past'
import { TradesOf } from '../past/Trades'
import { sumOf } from '../past/trades'
import { useDays } from '../past/days'
import { count } from '../past/words'
import { useRulesOf, type Told } from './rules'
import { useInner, useTheirs, useTheirTrades } from './who'
import '../past/past.css'
import '../rules/rules.css'
import './public.css'

/** The pages behind somebody's agent. They're your own Trades, One trade and Rules, with their data, to look at only. */

export function TheirTrades() {
  const t = useTheirs()
  const trades = useTheirTrades()
  const log = t.a?.steps.length ? (
    <LogOf steps={t.a.steps} here>
      In its own words, to its trader.
    </LogOf>
  ) : undefined
  return <TradesOf t={trades} ring={t.ring} go={useInner()} foot={t.a && <Proof />} log={log} />
}

export function TheirTrade() {
  return <PastOf t={useTheirTrades()} ring={useTheirs().ring} />
}

/** What there is to check its real money by: what was put in, on the chain where its trader shows their wallet. */
function Proof() {
  const a = useTheirs().a!
  const { dayOf } = useDays()
  const tests = a.orders.filter(o => o.test && o.pnl != null)
  if (!a.deposits.length && !tests.length) return null
  const made = Math.round(tests.reduce((s, o) => s + o.pnl!, 0) * 100) / 100
  return (
    <div className="proof">
      {tests.length > 0 && (
        <p className="lead">
          {count(tests.length, 'trade')} of these {tests.length === 1 ? 'was' : 'were'} its live test, before it was ready: {usd(made, { sign: true })}.
        </p>
      )}
      {a.deposits.length > 0 && (
        <>
          <h2>What its trader put in</h2>
          <Rows>
            {a.deposits.map((d, i) => (
              <Row key={`${d.at} ${i}`} words={`${usd(d.amount)} USDC`} right={dayOf(d.at)} href={d.tx ? `https://solscan.io/tx/${d.tx}` : undefined} />
            ))}
            {a.wallet && <Row words="Its trader’s wallet" right="Solscan" href={`https://solscan.io/account/${a.wallet}`} />}
          </Rows>
        </>
      )}
    </div>
  )
}

const Sentences = ({ list }: { list: Told[] }) => (
  <Rows className="told">
    {list.map(r => (
      <Row key={r.key} data-rule={r.key} words={r.words} right={r.why ?? undefined} />
    ))}
  </Rows>
)

/** What it trades by, as the same sentences yours has, and what they've made in its practice. */
export function TheirRules() {
  const t = useTheirs()
  const { rules, own } = useRulesOf(t)
  const on = useInner()
  useStage({ place: 'corner', ring: t.ring })
  const sum = useMemo(() => sumOf(t.practice), [t.practice])
  return (
    <Page flow className="rules theirs">
      <UnderRing name={t.name} href={t.base}>
        Its rules
      </UnderRing>
      <section className="said-so" aria-label="Its rules">
        {rules.length ? <Sentences list={rules} /> : <p className="lead">It has none yet. It writes them after five of its trader’s trades.</p>}
        {own.length > 0 && (
          <>
            <h2>Its trader’s own rules</h2>
            <Sentences list={own} />
          </>
        )}
      </section>
      <Do>
        {sum.n > 0 && (
          <div className="order">
            <h1 className={cx('num', sum.pnl < 0 ? 'lost' : tone(sum.pnl))}>{usd(sum.pnl, { sign: true })}</h1>
            <p>
              <b>Practice money</b> on live prices, after fees
            </p>
            <p className="sub">
              {count(sum.n, 'trade')} by these rules, {sum.won} won.
            </p>
          </div>
        )}
        <Main>
          <Btn href={on.href}>{on.words}</Btn>
        </Main>
      </Do>
    </Page>
  )
}

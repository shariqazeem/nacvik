'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { useAccount } from '@/components/app/account'
import { useColumn, type StepName } from '@/components/app/column'
import { toMarket, usePick, useResult } from '@/components/app/held'
import { useHx } from '@/components/app/state'
import { Btn, cash, Do, Go, IfRoom, Main, Money, Page, Roll, Row, Rows, Side, vars, Whole } from '@/components/ui/kit'
import { shortAddr } from '@/components/venue/lib'
import { priceExact } from '@/components/stage/chart'
import type { Pos } from '@/components/venue/store'
import { useSignIn } from '@/components/wallet/Wallet'
import { sentences, usd } from '@/lib/client/format'
import { REAL_LIMITS, serverNow, sizeOut, WITHDRAW_FEE_USD, type RealAtPrice } from '@/lib/client/real'
import { UnderRing } from '../agent/UnderRing'
import { useMine } from '../agent/mine'
import { feesOf, rate } from '../money/Fees'
import { useHave, whyOld } from '../money/have'
import { share } from '../money/Limits'
import { useReading } from '../money/reading'
import { useListed } from '../money/sending'
import { allStand } from '../past/words'
import { Switches } from './Switches'
import { itsWords, lastMove, tradesWords, until0, type ItsWords } from './words'
import { usePicture } from './usePicture'

/**
 * Your account. On the left what you have, how today went, and your money as one wire: from your wallet, through your
 * trades and your agent's, to you; what each of them came to is under it. In the column, what your agent may do with it and
 * what you can change. Add USDC and Withdraw are always there. Everything else is a row, and what a row opens stands in the
 * column (components/screens/money).
 */
export function Account() {
  const h = useHx()
  const account = useAccount()
  return h.example ? <Example /> : account ? <Yours /> : <Nobody />
}

function Yours() {
  const { v, ready } = useHx()
  const { real } = v
  const { at, show, shut } = useColumn()
  const have = useHave()
  const { me } = useMine()
  const { now } = useResult()
  // Nobody has said anything about this account yet: then no row says it either, nor what your agent may do with it, and
  // none opens on a guess.
  const blank = have.all == null && have.state !== 'silent'
  const row = (s: StepName) => ({ ...(!blank && { on: at === s, onPress: () => (at === s ? shut() : show(s)) }), 'data-row': s })

  const open = v.positions()
  const waiting = real.atPrice.filter(o => o.endedAt == null)
  const [old, then] = sentences(whyOld(have) ?? '')
  const reading = have.state === 'reading'
  const moves = useListed(real.activity)
  const coming = moves.find(a => a.kind === 'deposit' && a.status === 'pending')
  const { pnl, mineStopped, stopUsd } = real.today
  // Half of what may be lost in a day is gone: where it ends is worth a line.
  const near = !old && !mineStopped && pnl != null && stopUsd != null && -pnl >= stopUsd / 2
  const empty = have.state === 'here' && (have.all ?? 0) < 0.005
  const yours = me?.you.stats
  // Your trades are still being read, or they couldn't be: none so far isn't none.
  const { unsure, failed } = useReading()
  const did = me?.agent.real
  const { all: fee } = feesOf(real)
  const [move, more] = lastMove(moves, empty)
  // The line under the number.
  const way = empty && coming ? `${cash(coming.amount)} on its way in` : null
  const none = `No USDC in it ${real.account || moves.length || yours?.trades ? 'now' : 'yet'}`
  const today = pnl == null ? (mineStopped ? 'Your day is over' : 'Today isn’t counted yet') : `${usd(pnl, { sign: true })} today`
  usePicture(have.all == null ? null : { all: have.all, open: open.map(p => ({ by: p.by === 'agent' ? 'agent' : 'you', at: p.openedAt ?? 0, pnl: now(p) })), activity: real.activity })

  return (
    <Sheet
      its={itsWords(real, ready.state, ready.asks, !!did?.trades)}
      ring={me != null && !blank}
      said={old || way ? null : (empty ? none : today).length}
      top={
        <>
          <Balance n={have.all} />
          <p className="lead num">
            {reading ? (
              'Reading your account'
            ) : old ? (
              <>
                {old} <br className="tall" />
                {then}
              </>
            ) : empty ? (
              (way ?? none)
            ) : pnl == null ? (
              today
            ) : (
              <>
                <Money n={pnl} /> today{mineStopped && <span className="wide">, so your day is over</span>}
              </>
            )}
          </p>
          {mineStopped && !old && <Stopped said={pnl == null} />}
          {near && <p className="sub num">Your day ends at {usd(-stopUsd)}</p>}
          {open.length + waiting.length > 0 && have.free != null && have.all != null && have.all - have.free >= 0.01 && <p className="sub num">{`${usd(have.free)} is free, the rest is ${heldIn(open.length, waiting.length)}`}</p>}
        </>
      }
      rows={
        <>
          <Row words="Money in and out" right={blank ? null : <IfRoom more={more}>{move}</IfRoom>} {...row('moves')} />
          <Row words={yours?.trades ? `Your ${tradesWords(yours.trades)}` : 'Your trades'} right={yours && (yours.trades ? <Money n={yours.pnl} /> : unsure || failed ? null : 'None yet')} href="/agent/trades?of=yours" data-row="yours" />
          {did && did.trades > 0 && <Row words={`Its ${tradesWords(did.trades)}`} right={<Money n={did.pnl} />} href="/agent/trades?of=real" data-row="its" />}
          <Open list={open.filter(p => p.by !== 'agent')} whose="Your" />
          <Waits list={waiting} />
          <Open list={open.filter(p => p.by === 'agent')} whose="Its" />
        </>
      }
      settings={
        <>
          <Rows className="small">
            <Row words="Your limits" right={blank ? null : `${share(real.mine.now.riskPct)} a trade, ${real.mine.now.maxLeverage}×`} {...row('limits')} />
            <Row words="Trading key" right={blank ? null : v.approved ? 'On' : 'Off'} {...row(v.approved ? 'key' : 'approve')} />
            <Row words="Fees" right={blank ? null : rate(fee)} {...row('fees')} />
            <Row words="Your wallet" right={real.wallet ? shortAddr(real.wallet) : null} on={at === 'wallet'} onPress={() => (at === 'wallet' ? shut() : show('wallet'))} data-row="wallet" />
            <Exchange />
          </Rows>
          <Switches yours />
        </>
      }
      main={
        <>
          <Btn onPress={() => v.open('deposit')} data-add>
            Add USDC
          </Btn>
          <Btn soft onPress={() => v.open('withdraw')} disabled={!((have.free ?? 0) > WITHDRAW_FEE_USD)} data-withdraw>
            Withdraw
          </Btn>
        </>
      }
      data-have={have.state}
    />
  )
}

/** What your money is in, where not all of it is free. */
const heldIn = (trades: number, orders: number) => (trades && orders ? 'in your trades and orders' : orders ? `held for your ${orders > 1 ? 'orders' : 'order'}` : trades > 1 ? 'in your trades' : 'in a trade')

/** Your orders that wait at a price, on one line: the order, or how many. */
function Waits({ list }: { list: RealAtPrice[] }) {
  const pick = usePick()
  if (!list.length) return null
  const [o] = list
  const id = `pac-${o.symbol}`
  const is = { waiting: 'waiting', filling: 'filling', leaving: 'being cancelled' }[o.is as string] ?? 'on its way'
  return list.length === 1 ? (
    <Row words={`Your ${o.symbol} ${o.side}, ${is}`} right={`at ${priceExact(o.price)}`} href={toMarket(id)} onPress={pick(id)} data-waits={o.symbol} />
  ) : (
    <Row words={`Your ${list.length} orders`} right={allStand(list)} href="/agent/trades?of=yours" data-waits="all" />
  )
}

/** What's open now, on one line: the trade, or how many. */
function Open({ list, whose }: { list: Pos[]; whose: 'Your' | 'Its' }) {
  const pick = usePick()
  const { now } = useResult()
  if (!list.length) return null
  const [p] = list
  const right = <Money n={list.reduce((s, q) => s + now(q), 0)} />
  return list.length === 1 ? (
    <Row words={`${whose} ${p.symbol} ${p.side}, open`} right={right} href={toMarket(p.marketId)} onPress={pick(p.marketId)} data-open={p.symbol} />
  ) : (
    <Row words={`${whose} ${list.length} open trades`} right={right} href={`/agent/trades?of=${whose === 'Its' ? 'real' : 'yours'}`} data-open="all" />
  )
}

/** A day that ended at your own limit: nothing new opens until 00:00 UTC, whoever would open it. It's gone from here as the new one begins. `said`: the line over it says that it's over. */
function Stopped({ said }: { said: boolean }) {
  const [left, setLeft] = useState(() => until0(serverNow()))
  useEffect(() => {
    const t = setInterval(() => setLeft(until0(serverNow())), 10_000)
    return () => clearInterval(t)
  }, [])
  return (
    <>
      <p className="sub num whole wide">
        <span>You can trade again in {left},</span> <span>at 00:00 UTC.</span>
      </p>
      <p className="sub num tall">{said ? `You can trade again in ${left}.` : `Your day is over. Trade again in ${left}.`}</p>
    </>
  )
}

/** What the example's trader put in, to begin with. */
const PUT_IN = 200

/** A labelled example: its trader's trades and its own, on what they put in. Nothing here is anyone's, so nothing opens; its button starts yours. */
function Example() {
  const { v, ready } = useHx()
  const { me } = useMine()
  const yours = me?.you.stats
  const did = me?.agent.real
  const all = yours && did ? PUT_IN + yours.pnl + did.pnl : null
  const signedIn = v.signedIn && !v.guest
  const { warm } = useSignIn()
  usePicture(all == null ? null : { all, open: [], activity: [] })
  return (
    <Sheet
      its={itsWords({ size: sizeOut(), limits: REAL_LIMITS, today: { pnl: 0, stopped: false, mineStopped: false, stopUsd: null, agentStopUsd: 10 }, test: null }, ready.state, ready.asks)}
      top={
        <>
          <Balance n={all} />
          <p className="lead">{all == null ? 'Reading the example' : <span className="wide">From a wallet, trade by trade</span>}</p>
        </>
      }
      rows={
        <>
          <Row words="From a wallet" right={<b className="num money">{usd(PUT_IN, { sign: true })}</b>} />
          <Row words={yours ? `Your ${tradesWords(yours.trades)}` : 'Your trades'} right={yours && <Money n={yours.pnl} />} href="/agent/trades?of=yours" />
          {did && did.trades > 0 && <Row words={`Its ${tradesWords(did.trades)}`} right={<Money n={did.pnl} />} href="/agent/trades?of=real" />}
        </>
      }
      settings={<Anyone />}
      main={
        signedIn ? (
          // A plain link: it leaves the example.
          <a className="btn" href="/account">
            See yours
          </a>
        ) : (
          <Btn onPress={v.connect} onPointerEnter={warm} onFocus={warm}>
            Connect wallet
          </Btn>
        )
      }
      data-have="example"
    />
  )
}

/** What's there for anyone. */
const Anyone = () => (
  <>
    <Rows className="small">
      <Exchange />
    </Rows>
    <Switches />
  </>
)

/** Nobody is signed in: what it's for, and the way in. What belongs to this device can be changed all the same. */
function Nobody() {
  const { v } = useHx()
  const { warm } = useSignIn()
  usePicture({ all: 0, open: [], activity: [] }, true)
  return (
    <Sheet
      top={
        <>
          <h1>Your account</h1>
          <p className="lead">Connect your wallet to see it.</p>
        </>
      }
      settings={<Anyone />}
      aside={<Whole>You sign one message: no transaction, no fee.</Whole>}
      main={
        <Btn onPress={v.connect} onPointerEnter={warm} onFocus={warm}>
          Connect wallet
        </Btn>
      }
      data-have="out"
    />
  )
}

/** Who has the money, and it isn't Nacvik. What that means is written where this leads. */
const Exchange = () => <Row words="Exchange" right="Pacifica" href="/risks#money" data-row="exchange" />

/** All of it, large, and rolling when it changes. A number nobody has read yet is a faint $, never $0.00. */
function Balance({ n }: { n: number | null }) {
  const words = n == null ? null : usd(n)
  return (
    <h1 style={vars({ '--n': words?.length ?? 7 })}>
      <span className="sr">Your account</span>
      {words ? (
        <Roll>{words}</Roll>
      ) : (
        // As tall as the number it's kept for.
        <span className="faint" aria-hidden>
          <Roll>$</Roll>
        </span>
      )}
    </h1>
  )
}

/**
 * The page's places, the same whoever looks: only what stands in them changes. Between the words and the rows is the stage's
 * room, for its picture. On a phone the ring and its words are beside the number: the line under that is short, `said`
 * letters, and its words take what's left; null is a sentence, and then only its name stands there. What's longer is a
 * `sub`, under both.
 */
function Sheet({ top, its, ring = true, said = 0, rows, settings, aside, main, ...rest }: { top: ReactNode; its?: ItsWords; ring?: boolean; said?: number | null; rows?: ReactNode; settings: ReactNode; aside?: ReactNode; main: ReactNode; [k: `data-${string}`]: string | undefined }) {
  return (
    <Page flow className="one" {...rest}>
      <header className="over large" data-over="">
        {top}
      </header>
      <section className="under-it" data-under="">
        {rows && <Rows className="small table">{rows}</Rows>}
        <nav className="ends wide" aria-label="More">
          <Go href="/read">Read any trader</Go>
          <Go href="/agents">Agents in public</Go>
          <Go href="/how">How it works</Go>
          <Go href="/risks">Risks</Go>
          <Go href="/privacy">Privacy</Go>
        </nav>
      </section>
      {its && ring && (
        <UnderRing name={its.name}>
          <span className={said == null || said > 18 ? 'wide' : undefined} style={vars({ '--said': said ?? 0 })}>
            <IfRoom more={its.more}>{its.words}</IfRoom>
          </span>
        </UnderRing>
      )}
      <Side>
        <div className="settings">{settings}</div>
        <Do>
          {aside && <p className="aside left">{aside}</p>}
          <Main>{main}</Main>
        </Do>
      </Side>
    </Page>
  )
}

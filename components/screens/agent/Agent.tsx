'use client'

import { useSearchParams } from 'next/navigation'
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { step } from '@/components/app/back'
import { useColumn } from '@/components/app/column'
import { toMarket, useResult } from '@/components/app/held'
import { useHx } from '@/components/app/state'
import { Beside, stage, useRing, useStage, type Id } from '@/components/stage'
import { Btn, cx, Do, Door, Doors, Down, Hold, Main, Money, Page, Side, tell, TextLink, tone, Twice, useTo, Ways, Who, wrong, Wrong } from '@/components/ui/kit'
import type { Pos } from '@/components/venue/store'
import { MIN_TRADES } from '@/lib/agent/readiness'
import { useWatching, type Proposal } from '@/lib/client/agent'
import { wholeName } from '@/lib/agent/setups'
import { usd } from '@/lib/client/format'
import { usePush, useToldOfPractice } from '@/lib/client/push'
import { REAL_LIMITS } from '@/lib/client/real'
import { TEST_TRADES, type LiveTest } from '@/lib/live/livetest'
import { riskCapUsd } from '@/lib/live/limits'
import { useHave, whyOld } from '../money/have'
import { useReading } from '../money/reading'
import { sumOf, useTrades, type Trade, type Trades } from '../past/trades'
import { count, sideWords, wholeWords } from '../past/words'
import { useRules } from '../rules/useRules'
import { useClock, useClose, useLasting } from '../trade/press'
import { Choose } from './Choose'
import { aboutLearning, aboutNew, aboutReady, aboutTrading, doingNow, luckWords, sidesOf, sizeWhy, termsOf, wasReady, type Lead, type May } from './now'
import type { Key } from './setups'
import { useOn, type On } from './useChoices'

/**
 * Your agent. While it has no setup, and whenever you want to look at another one: ./Choose.tsx. With one: how it's doing on it.
 */
export function Agent() {
  const { v, demo } = useHx()
  const asked = useSearchParams().get('setup') as Key | null
  const on = useOn()
  // One you've taken back while it had a trade open: that one still needs you.
  const left = v.positions().some(p => p.by === 'agent')
  const choosing = demo == null && (asked != null || (on.state === 'here' && on.key == null && !left))
  return choosing ? <Choose on={on} asked={asked} /> : <Climb on={on} />
}

/**
 * How it's doing, in one picture for every state: you, your trades, its practice climbing towards Ready, and the ring they're
 * all wound into. Over it, the setup and what it made with it; a tap on its name leads to the others. The words beside it say
 * where it stands, in one sentence; what's behind each number is a door away.
 *
 * Holding the button to unlock takes you up its climb and into the ring; let go early and you come back down. Taking it
 * back is one tap, and always there while it trades.
 */

type Mode = 'auto' | 'ask'
const WAYS = [
  ['auto', 'On its own'],
  ['ask', 'It asks me first'],
] as const satisfies readonly (readonly [Mode, string])[]

/** Where it starts, before there's an account to read. */
const START: May = { tradeUsd: REAL_LIMITS.perTradeUsd, lev: REAL_LIMITS.maxLeverage, riskUsd: null, dayUsd: REAL_LIMITS.dailyLossUsd }

function Climb({ on }: { on: On }) {
  const h = useHx()
  const { v } = h
  const to = useTo()
  const { mine, ring, climb } = useRing()
  const { me, state, example, its } = mine
  const t = useTrades()
  const have = useHave()
  const past = useReading()
  const { shown } = useRules()
  const col = useColumn()
  /** A `?demo=` does what yours would, on the screen only. */
  const playing = h.demo != null
  const trading = its === 'Trading'

  // ---- giving it your money, and taking it back ----
  const [way, setWay] = useState<Mode>('auto')
  const [asked, setAsked] = useState<Mode | 'off' | null>(null)
  const [no, setNo] = useState<string | null>(null)
  const slow = useLasting(asked != null, 400)
  const { setAgentMode } = v.money
  const { setMode } = h
  // Asked for with the page, so its button is there when the page is.
  const told = useToldOfPractice()
  // What it does right now, and what it waits for: nobody's example has that, and it's never another's that's shown.
  const live = !playing && !example && v.preview == null
  const watch = useWatching(live && state === 'here' && me?.agent.learned?.strategy != null && its !== 'Ready')
  // The page shows what you asked for at once. If the server says no, it goes back and says why.
  const put = useCallback(
    async (to: Mode | 'off') => {
      setNo(null)
      if (playing) return setMode(to)
      setAsked(to)
      try {
        await setAgentMode(to)
      } catch (e) {
        stage.hold(0)
        setNo(e instanceof Error && e.message ? e.message : 'That didn’t go through. Try again.')
      } finally {
        setAsked(null)
      }
    },
    [playing, setMode, setAgentMode],
  )

  // ---- the picture ----
  const all = useMemo(() => new Map([t.you, t.practice, t.before, t.real].flat().map(x => [x.id, x])), [t.you, t.practice, t.before, t.real])
  const tell = useCallback(
    (id: Id) => {
      const x = all.get(String(id))
      return x ? { words: `${sideWords(x.symbol, x.side)}, ${usd(x.pnl, { sign: true })}`, href: `/agent/trades/${x.id}` } : null
    },
    [all],
  )
  const held = example ? [] : v.positions()
  const yours = held.find(p => p.by !== 'agent')
  const own = held.filter(p => p.by === 'agent')
  const you = { href: yours ? toMarket(yours.marketId) : '/trade', words: yours ? 'You. See your trade' : 'You. Make a trade' }
  useStage({ place: 'agent', ring, climb, inside: trading, you, tell })

  // Its words come in with the page. What it says once something has changed is there at once, where the words before it stood.
  const before = useRef<string | null>(null)
  const changed = useRef(false)
  if (state === 'here') {
    if (before.current != null && before.current !== its) changed.current = true
    before.current = its
  }
  const still = changed.current

  const late = useLasting(state !== 'here', 700)
  const r = me?.readiness
  if (state !== 'here' || !me || !r)
    return (
      <Page data-page="agent">
        <Side>
          <Who>
            <h1>Agent</h1>
            {late && <p className="lead">{state === 'failed' ? 'Your agent didn’t load. Trying again.' : 'Reading your agent.'}</p>}
          </Who>
          <Do>
            <Main>
              <Btn href="/trade">Trade</Btn>
            </Main>
          </Do>
        </Side>
      </Page>
    )

  const strategy = me.agent.learned?.strategy ?? null
  /** What just changed, for a few seconds, in place of where it stands. A screen reader hears it whatever stands there. */
  const c = h.crossed
  const news =
    slow && asked === 'off'
      ? 'Taking it back.'
      : !c
        ? null
        : c.state === 'trading'
          ? h.mode === 'ask'
            ? 'Unlocked. It asks you before each trade.'
            : 'Unlocked. It trades for you now.'
          : c.to === 'agent'
            ? 'Your agent says it’s ready.'
            : c.state === 'ready'
              ? 'Taken back. It’s still ready when you are.'
              : c.was === 'trading'
                ? 'Taken back. It keeps practising.'
                : 'Back to learning. It keeps practising.'
  const title = (
    <>
      <h1>{its}</h1>
      <p className="sr" role="status">
        {news}
      </p>
    </>
  )
  const names = (
    <>
      {on.key && <Head on={on} t={t} trading={trading} onPick={playing ? null : () => step(to(`/agent?setup=${on.key}`))} />}
      <Names yours={t.you} all={mine.me?.you.stats.trades ?? t.you.length} practice={t.practice} n={r.practice.n} rules={strategy != null} shown={shown} trading={trading} name={mine.name} />
    </>
  )
  /** Its live test: under way, or one you could start. */
  const test = example ? undefined : v.real.test?.endedAt === null ? v.real.test : v.real.mayTest ? null : undefined
  const doors = <Onward t={t} trading={trading} ready={its !== 'Learning'} test={test} />
  /** Taken back with a trade of its own open. */
  const stays = !trading && own.length > 0 && <Stays p={own[0]} more={own.length - 1} close={v.money.close} />
  const see = (soft = false, brief = false) => (
    <Btn href={you.href} soft={soft}>
      {brief ? 'Trade' : yours ? 'See your trade' : me.you.closed.length ? 'Trade' : 'Make a trade'}
    </Btn>
  )
  const may = example ? START : mayOf(v.real)
  /** Nobody has said what's in your account: that's what it says then, never that it's empty. */
  const unread = example || have.all != null ? null : (whyOld(have) ?? 'Reading your account.')

  if (trading) {
    const ask = h.proposal
    const now =
      unread && !ask
        ? { words: unread, sub: null }
        : aboutTrading({
            open: playing && h.agentPos ? [{ symbol: 'SOL', ...h.agentPos }] : own.map(p => ({ ...p, why: v.real.orders.find(o => o.who === 'agent' && o.symbol === p.symbol && o.kind !== 'close' && !o.error)?.why })),
            ask,
            funded: playing || v.funded || unread != null,
            stopped: !playing && v.real.today.stopped,
            strategy,
            asks: h.mode === 'ask',
            near: watch?.near?.words,
          })
    const at = ask?.marketId ?? own[0]?.marketId
    return (
      <Page data-page="agent" still={still}>
        {names}
        <Side>
          <Who>
            {title}
            <p className="lead">{(!ask && news) || now.words}</p>
            {now.sub && <p className="sub">{now.sub}</p>}
            {ask ? <Left ask={ask} /> : !unread && <Today n={h.today} words={playing ? 'example money' : 'real USDC'} />}
            {doors}
          </Who>
          <Do>
            {!unread && <Terms list={termsOf(may, false)} still why={playing ? null : sizeWhy(may, v.real.size)} />}
            <Ways name="How it trades" value={h.mode === 'ask' ? 'ask' : 'auto'} words={WAYS} onPick={put} />
            <Wrong>{no}</Wrong>
            <p className="aside left">{h.mode === 'ask' && !playing ? <Tells /> : BACK}</p>
            <Main>
              <Btn href={at ? toMarket(at) : '/trade'}>{ask ? 'See it' : 'Watch it'}</Btn>
              <Btn soft once onPress={() => put('off')}>
                Take it back
              </Btn>
            </Main>
          </Do>
        </Side>
      </Page>
    )
  }

  if (its === 'Ready') {
    /** What it still needs from you. */
    const needs = example || unread ? null : !v.funded ? 'deposit' : !v.approved ? 'approve' : null
    return (
      <Page data-page="agent" still={still}>
        {names}
        <Side>
          <Who>
            {title}
            <Luck lead={aboutReady({ pot: r.luck.pot })} news={news} pot={r.luck.pot} />
            {doors}
          </Who>
          <Do>
            {stays}
            {!unread && <Terms list={[...termsOf(may, example || !v.real.size.level), 'One tap takes it back']} />}
            {needs ? (
              <>
                <p className="aside left">{needs === 'deposit' ? 'It trades with USDC in your account.' : 'It needs your yes to place orders.'}</p>
                <Main>
                  <Btn onPress={() => col.show(needs)}>{needs === 'deposit' ? 'Add USDC' : 'Let it place orders'}</Btn>
                </Main>
              </>
            ) : (
              <>
                <Ways name="How it trades" value={way} words={WAYS} onPick={setWay} />
                <Wrong>{no}</Wrong>
                <p className="real">{unread ?? (!playing && v.real.today.stopped ? 'Your day ended at its limit. It starts at 00:00 UTC.' : 'With real money. You can lose what you put in.')}</p>
                <Main>
                  <Hold onHeld={() => put(way)} onHolding={stage.hold} doing="Unlocking" sure="Press again to unlock" disabled={unread != null}>
                    Hold to unlock
                  </Hold>
                </Main>
              </>
            )}
          </Do>
        </Side>
      </Page>
    )
  }

  const open = live && strategy ? t.open.practice : []
  const doing = doingNow({ open: open.map(x => ({ symbol: x.symbol, side: x.side, entry: x.view!.entry, pnl: x.pnl })), ...(me.aiPausedUntil ? { held: null, near: null } : { held: watch?.held ?? null, near: watch?.near?.words ?? null }) })
  const lead: Lead = strategy
    ? aboutLearning({ r, given: !me.agent.learned!.inherited && strategy.by === 'you', pausedUntil: me.aiPausedUntil, wasReady: wasReady(me.events), doing })
    : { words: aboutNew({ yours: me.you.closed.length, need: r.need, held: yours != null, reading: !playing && past.first, shown }), sub: null }
  return (
    <Page data-page="agent" still={still}>
      {names}
      <Side>
        <Who>
          {title}
          <Luck lead={lead} news={news} pot={r.luck.pot} />
          {doors}
        </Who>
        <Do>
          {stays}
          <Wrong>{no}</Wrong>
          <Next
            told={live && strategy ? told : null}
            its={open[0] ? toMarket(open[0].marketId) : null}
            test={
              strategy && test !== undefined ? (
                <Btn href="/agent/test" under={test ? `${test.trades} of ${TEST_TRADES}, real money` : 'Small real trades'}>
                  {test ? 'See its live test' : 'Start a live test'}
                </Btn>
              ) : null
            }
            see={see}
            yours={yours != null}
          />
        </Do>
      </Side>
    </Page>
  )
}

/** What it may do with your money: its own limits, and yours where they're tighter. */
function mayOf({ limits, mine, today, account }: ReturnType<typeof useHx>['v']['real']): May {
  if (!account || account.equity < 1) return START
  return { tradeUsd: limits.perTradeUsd, lev: Math.min(limits.maxLeverage, mine.now.maxLeverage), riskUsd: riskCapUsd(account.equity, mine.now), dayUsd: today.agentStopUsd }
}

/** `why`: where the first of them comes from, a tap away. */
function Terms({ list, still, why }: { list: string[]; still?: boolean; why?: string | null }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <ul className={still ? 'terms still' : 'terms'}>
        {list.map((x, i) => (
          <li key={x}>
            {why && !i ? (
              <TextLink onPress={() => setOpen(o => !o)} aria-expanded={open}>
                {x}
              </TextLink>
            ) : (
              x
            )}
          </li>
        ))}
      </ul>
      {why && open && <p className="why num turn">{why}</p>}
    </>
  )
}

/** What it goes by, and what it made with that: as a coin and its price stand over the chart on Trade. */
function Head({ on, t, trading, onPick }: { on: On; t: Trades; trading: boolean; onPick: (() => void) | null }) {
  const { list, money } = recordOf(t, trading)
  const made = sumOf(list).pnl
  const name = (
    <span>
      {on.name}
      {on.plus && <span className="plus"> + {on.plus}</span>}
    </span>
  )
  return (
    <div className="head">
      {onPick ? (
        <button type="button" className="market" aria-label={`${wholeName(on)}. Pick another setup`} onClick={onPick}>
          {name}
          <Down />
        </button>
      ) : (
        <span className="market">{name}</span>
      )}
      {list.length > 0 && <span className={cx('at num', tone(made))}>{usd(made, { sign: true })}</span>}
      {list.length > 0 && <span className="when">in {money}</span>}
    </div>
  )
}
/** What it did with the setup it has: its trades with your money once there are some, and its practice until then. */
function recordOf(t: Trades, trading: boolean): { list: Trade[]; of: string | null; one: string; cut: boolean; money: string } {
  if (trading && t.real.length) return { list: t.real, of: 'real', one: t.example ? 'trade' : 'real trade', cut: t.more.real, money: t.example ? 'example money' : 'real USDC' }
  return { list: t.practice, of: null, one: 'practice trade', cut: t.more.practice, money: 'practice money' }
}

/** One sentence and one under it, and where they're about luck, what that means one tap away. */
function Luck({ lead, news, pot }: { lead: Lead; news: string | null; pot: number }) {
  const [open, setOpen] = useState(false)
  if (news) return <p className="lead">{news}</p>
  const { odds } = lead
  const line = (s: string) => {
    const at = odds ? s.indexOf(odds) : -1
    if (at < 0) return wholeWords(s)
    // The full stop after them stays with them.
    const after = at + odds!.length
    return (
      <>
        {wholeWords(s.slice(0, at))}
        <span style={{ whiteSpace: 'nowrap' }}>
          <TextLink onPress={() => setOpen(o => !o)} aria-expanded={open}>
            {odds}
          </TextLink>
          {s.slice(after, after + 1)}
        </span>
        {wholeWords(s.slice(after + 1))}
      </>
    )
  }
  return (
    <>
      <p className="lead">{line(lead.words)}</p>
      {lead.sub && <p className="sub num">{line(lead.sub)}</p>}
      {odds && open && <p className="sub turn">{luckWords(pot)}</p>}
    </>
  )
}

/** Its day so far. */
const Today = ({ n, words }: { n: number | null; words: string }) => (
  <p className="sub num">
    {n == null ? (
      'Reading today’s result.'
    ) : (
      <>
        <Money n={n} /> today, in {words}
      </>
    )}
  </p>
)

/** What you can do while it practises: see the trade it has open, hear of the next one, or trade yourself. `told`: null where there's nothing to hear of. */
function Next({ told, its, test, see, yours }: { told: ReturnType<typeof useToldOfPractice> | null; its: string | null; test: ReactNode; see: (soft?: boolean, brief?: boolean) => ReactNode; yours: boolean }) {
  const [going, setGoing] = useState(false)
  // No button changes under your finger: they come once it's known whether this browser can tell you.
  const late = useLasting(told != null && !told.known, 1_500)
  if (told && !told.known && !late) return null
  const offers = told != null && told.known && told.can && !told.on
  const turn = () => {
    setGoing(true)
    void told!
      .turn(true)
      .then(() => tell('It tells you here when your setup comes up.', 'ok'), e => tell(wrong(e), 'error'))
      .finally(() => setGoing(false))
  }
  const first = offers && !test && !its
  return (
    <>
      {offers && !first && (
        <p className="aside left">
          <TextLink onPress={turn}>Tell me when it trades</TextLink>
        </p>
      )}
      <Main>
        {first && (
          <Btn onPress={turn} busy={going} doing="Turning it on" className="wider">
            Tell me when it trades
          </Btn>
        )}
        {test}
        {its && (
          <Btn href={its} soft={Boolean(test)}>
            See it
          </Btn>
        )}
        {(!its || (yours && !test)) && see(Boolean(test || its || first), first)}
      </Main>
    </>
  )
}

const BACK = 'One tap takes it back.'
/** Its question waits ten minutes: this device can say so when you aren't here. Once it does, or when it can't, this is what it says anywhere else. */
function Tells() {
  const push = usePush()
  if (push.state !== 'off') return BACK
  const on = () => push.enable().then(() => tell('It tells you here when it asks.', 'ok'), e => tell(wrong(e), 'error'))
  return <TextLink onPress={on}>Tell me when it asks</TextLink>
}

/** How long its question waits for you. */
function Left({ ask }: { ask: Proposal }) {
  const min = Math.ceil((ask.expiresAt - useClock(true)) / 60)
  return <p className="sub num">{min > 0 ? `${min} min left to say yes or no.` : 'Its time to answer has run out.'}</p>
}

/** A trade of its own that's still open after you took it back. */
function Stays({ p, more, close }: { p: Pos; more: number; close: (symbol: string) => Promise<void> }) {
  const { now } = useResult()
  const c = useClose(p, close)
  return (
    <div className="stays">
      <p>
        Its {p.symbol} {p.side} stays open{p.stop == null ? '' : ', with its stop'}.{more > 0 && ` So ${more === 1 ? 'does one more' : `do ${more} more`}.`}
      </p>
      <Wrong>{c.no}</Wrong>
      <Twice soft short sure={`Close it now, about ${usd(now(p), { sign: true })}`} onSure={c.run} busy={c.going != null} doing={c.going === 'checking' ? 'Checking' : 'Closing it'}>
        Close its trade
      </Twice>
    </div>
  )
}

/** Who stands where on the climb: you, your trades, its practice, and your agent. The stage moves them there. */
function Names({ yours, all, practice, n, rules, shown, trading, name }: { yours: Trade[]; all: number; practice: Trade[]; n: number; rules: boolean; shown: boolean; trading: boolean; name: string }) {
  const sides = (l: Trade[]): ReactNode =>
    sidesOf(l).map(s => (
      <span key={s.words} className="wide num">
        {s.words} {s.pnl != null && <Money n={s.pnl} />}
      </span>
    ))
  return (
    <>
      {!trading && (
        <Beside at="start">
          <b>You</b>
        </Beside>
      )}
      <Beside at="yours" className="under">
        {!rules ? (
          yours.length ? (
            `${Math.min(yours.length, MIN_TRADES)} of ${MIN_TRADES} trades`
          ) : (
            `Your first five ${shown ? 'real ' : ''}trades`
          )
        ) : !yours.length ? (
          'No trades yet'
        ) : (
          <>
            <span className="wide">{count(all, 'trade')} of yours</span>
            <span className="tall">{all} of yours</span>
            {/* The account sends the newest hundred: sums of only those would be of something else. */}
            {yours.length === all && sides(yours)}
          </>
        )}
      </Beside>
      {rules && n > 0 && (
        <Beside at="its" className="under">
          {n} in practice
          {practice.length === n && sides(practice)}
        </Beside>
      )}
      <Beside at="ring">
        <b>{name}</b>
      </Beside>
    </>
  )
}

/** The ways on from here, four at most. `test`: its live test, null before the first; undefined where there's none to offer. */
function Onward({ t, trading, ready, test }: { t: Trades; trading: boolean; ready: boolean; test: LiveTest | null | undefined }) {
  const rules = useRules()
  const n = rules.whose === 'basics' ? 0 : rules.settings.length + rules.extras.length
  const way = rules.s.sides.length === 1 ? rules.s.sides[0] : null
  /** One it came with is named over the picture: its rules are only its rules. */
  const from = rules.taught?.setup && rules.whose === 'words' ? null : rules.whose === 'words' ? 'your words' : rules.whose === 'theirs' ? (rules.theirs?.name ?? 'someone else') : 'your trades'
  const { list, of, one, cut } = recordOf(t, trading)
  return (
    <Doors>
      {rules.shown && !t.example && (
        <Door href="/agent/rules" short="What it practises">
          What it practises
        </Door>
      )}
      {n > 0 && (
        <Door href="/agent/rules" short={count(n, 'rule')}>
          {/* The example's rules came from somebody else's trades: what one of them says is worth more there. */}
          {t.example && way ? `${way === 'short' ? 'Short' : 'Long'} only, and ${count(n - 1, 'more rule')}` : `${count(n, 'rule')}${from ? ` from ${from}` : ''}`}
        </Door>
      )}
      {list.length > 0 && (
        <Door href={of ? `/agent/trades?of=${of}` : '/agent/trades'} short={count(list.length, 'trade')}>
          {cut && 'Last '}
          {count(list.length, one)}
          {t.example && of === 'real' && ' of its own'}
        </Door>
      )}
      {/* Real money at work comes first. */}
      {n > 0 && test && (
        <Door href="/agent/test" short="Test" lead>
          Live test, {test.trades} of {TEST_TRADES}
        </Door>
      )}
      {n > 0 && ready && (
        <Door href="/agent/share" short="Share">
          Share it
        </Door>
      )}
      {n > 0 && (
        <Door href="/agent/ask" short="Ask">
          Ask it
        </Door>
      )}
    </Doors>
  )
}

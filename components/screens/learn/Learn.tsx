'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useAccount } from '@/components/app/account'
import { toMarket } from '@/components/app/held'
import { useHx } from '@/components/app/state'
import { useRing, useStage, type RingIn } from '@/components/stage'
import { priceWords, type Handle, type OnChart, type Said } from '@/components/stage/chart'
import { Btn, cx, Do, Go, Main, Money, Page, Row, Rows, Side, Slide, tone, Ways } from '@/components/ui/kit'
import { useCandles } from '@/lib/client/candles'
import { carry } from '@/lib/client/carry'
import { pct, usd } from '@/lib/client/format'
import { feeRate } from '@/lib/client/real'
import { useStart } from '@/lib/client/start'
import { lossAtStop } from '@/lib/live/limits'
import type { Candle } from '@/lib/markets/types'
import { liquidationPrice } from '@/lib/practice/math'
import type { PositionView } from '@/lib/views'
import { useMine } from '../agent/mine'
import { UnderRing } from '../agent/UnderRing'
import { sumOf, useGiven, type Given } from '../past/trades'
import { count } from '../past/words'
import { countOf, FEW, madeOn, reachOf, type Hours, type Plan } from './hours'
import { EXAMPLE_PURSE, fromAnswers, fromTrades, KEEPS, LESSONS, LEV_KEPT, LEV_SHOWN, moneyOf, NOTED, RISK, SAYS, settle, share, STOP, TARGET, times, TOOLS, type Course, type Had, type Lesson } from './lessons'
import { Spray } from './spray'
import { levelOf, markOf, turnedAt } from './turned'
import { useHours } from './useHours'
import './learn.css'

const NONE: PositionView[] = []
const EMPTY: Hours[] = []
const BARE: Candle[] = []
/** Nobody's ring yet: the hoop it starts as. */
const NOBODY: RingIn = { key: 'nobody', loops: [], pot: 1 }
/** A second press this soon after the last one was meant for the lesson before. */
const SOON = 350

/**
 * Learn: one trade, thought through in six lessons on the live chart. Each has one thing to do, and shows what it would
 * have meant on each of the market's last thirty days. What you choose is kept for your agent; at the end the trade goes
 * to Trade, and nothing is open before you open it there.
 */
export function Learn() {
  const h = useHx()
  const { v } = h
  // The market you're on. A token has no leverage and no short, so there it's SOL.
  const marketId = v.marketId.startsWith('pac-') ? v.marketId : 'pac-SOL'
  const market = v.market?.id === marketId ? v.market : v.perps.find(m => m.id === marketId)
  const symbol = market?.symbol ?? marketId.replace(/^pac-/, '')
  const price = v.prices?.[marketId]?.price ?? market?.price ?? null
  const change = v.prices?.[marketId]?.change24h ?? market?.change24h ?? null
  const account = useAccount()
  const { ring } = useRing()
  const start = useStart()
  // Whoever passed you an agent: their trades came with it, and each can be played back.
  const given = useGiven(useMine())
  // On another browser your answers come from your account: until they're here no lesson opens, so none closes again.
  const reading = account && !start.synced

  // ---- what's decided: in the lessons, or else by what you did in your newest trades ----
  const closed = h.example ? NONE : (v.me?.you.closed ?? NONE)
  const traded = useMemo(() => fromTrades(closed), [closed])
  const said = useMemo(() => fromAnswers(start.answers), [start.answers])
  /** What's on the chart and isn't kept yet. */
  const [now, setNow] = useState<Partial<Course>>({})
  const [exit, setExit] = useState(false)
  const base: Course = { side: null, stop: 0.02, lev: 1, risk: 0.01, tool: 'level', target: 0.04, ...traded.course, ...said.course, ...now }
  const c: Course = { ...base, target: now.target ?? (said.course.stop == null && traded.course.target ? traded.course.target : settle(base.stop * 2, TARGET)) }
  const had: Had = { ...traded.had, ...said.had, ...((exit || start.done) && { exit: `${share(c.target)} away` }) }
  const next = (from: number, has: Had) => [...LESSONS.slice(from), ...LESSONS].find(l => !has[l.key])?.key ?? null

  /** Yours when you picked one; without that, the next one there is. */
  const [picked, setPicked] = useState<Lesson | null | undefined>(undefined)
  const on = reading ? null : picked !== undefined ? picked : next(0, had)
  const [noted, setNoted] = useState<Lesson | null>(null)
  const side = c.side ?? 'long'
  /** What's on the chart by now. The question which way is asked before anything else is there. */
  const got = (k: Lesson) => on !== 'sides' && (on === k || had[k] != null)

  // ---- what it means in money ----
  const own = v.funded && (v.real.account?.equity ?? 0) >= 10
  const purse = own ? v.real.account!.equity : EXAMPLE_PURSE
  const fee = feeRate(v.real)
  const money = moneyOf(c, { sized: got('risk'), lev: got('lev'), purse, fee })
  const maxLev = market?.maxLeverage ?? LEV_SHOWN
  const out = got('lev') && c.lev > 1 ? Math.abs(liquidationPrice(1, side, c.lev, maxLev) - 1) : null
  const plan: Plan = useMemo(() => (on === 'sides' ? { side: null, stop: null, target: null, out: null } : { side, stop: got('stop') ? c.stop : null, target: got('exit') ? c.target : null, out }), [on, side, c.stop, c.target, out, had.stop, had.exit]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- its last thirty days ----
  const read = useHours(marketId)
  const days = read.days && read.days.length >= FEW ? read.days : EMPTY
  const counts = useMemo(() => (days.length ? countOf(days, plan) : null), [days, plan])
  const reach = useMemo(() => reachOf(days, 0.062), [days])
  const wide = Math.max(reach, c.stop * 1.2, got('exit') ? c.target * 1.18 : 0)
  const middle = useMiddle(marketId, price, wide * 0.15)

  // ---- where it turned ----
  const candles = useCandles(marketId, '1h', 30_000, true).data ?? BARE
  const newest = candles[candles.length - 1]?.ts ?? 0
  const marks = got('tool')
  const turned = useMemo(() => (marks && middle ? turnedAt(candles, middle, side) : null), [marks, middle, side, newest, marketId]) // eslint-disable-line react-hooks/exhaustive-deps
  const drawn = useMemo(() => (turned ? [markOf(turned, c.tool, candles, side)] : []), [turned, c.tool]) // eslint-disable-line react-hooks/exhaustive-deps
  const seen = useMemo(() => (turned ? [levelOf(turned)] : []), [turned])

  // ---- the stage ----
  const [spray] = useState(() => new Spray())
  useLayoutEffect(() => {
    spray.give({ days, plan, price, reach: wide, size: money.size, made: (e, s) => madeOn(e, s, money) })
  })
  useEffect(() => {
    // Point at a thread, or tap it, and it says which day it was.
    const at = (e: PointerEvent) => {
      const finger = e.pointerType === 'touch'
      if (finger !== (e.type === 'pointerdown')) return
      const el = e.target as HTMLElement
      const box = el.closest?.('.stage')?.getBoundingClientRect()
      spray.pick(box && !el.closest('.pin') && (finger || e.buttons === 0) ? e.clientX - box.left : null, box ? e.clientY - box.top : 0)
    }
    window.addEventListener('pointermove', at, { passive: true })
    window.addEventListener('pointerdown', at, { passive: true })
    return () => {
      window.removeEventListener('pointermove', at)
      window.removeEventListener('pointerdown', at)
      spray.rest()
    }
  }, [spray])

  const k = side === 'long' ? 1 : -1
  const at = (away: number) => (price ?? 0) * (1 + away)
  const holds = on === 'stop' || on === 'tool' ? (['stop'] as const) : on === 'exit' ? (['stop', 'target'] as const) : []
  const trade: OnChart | null =
    on === 'sides' || price == null || !days.length
      ? null
      : {
          kind: 'draft',
          by: 'you',
          id: 'lesson',
          side,
          entry: price,
          stop: plan.stop == null ? null : at(-k * plan.stop),
          target: plan.target == null ? null : at(k * plan.target),
          liq: out == null ? null : at(-k * out),
          moves: [...holds],
          bounds: { stop: [at(-k * STOP[1]), at(-k * STOP[0])], target: [at(k * TARGET[0]), at(k * TARGET[1])] },
        }
  useStage({
    place: 'learn',
    market: { id: marketId, symbol },
    tf: '1h',
    prices: middle ? [middle * (1 - wide), middle * (1 + wide)] : null,
    trade,
    levels: seen,
    marks: drawn,
    thing: spray,
    say: (q: Handle): Said => {
      const away = price ? Math.abs(q.price / price - 1) : 0
      const words = `${priceWords(q.price)}, ${share(settle(away, [0, 1]))} away`
      if (q.key === 'target') {
        const makes = usd(Math.max(0, money.size * (away - 2 * fee)))
        return { name: 'Target', value: `${words}, makes ${makes}`, words: `Make ${makes}`, good: true }
      }
      const loses = usd(Math.min(money.margin, lossAtStop(money.size, away, fee)))
      return { name: 'Stop', value: `${words}, loses ${loses}`, words: `Lose ${loses}` }
    },
    onLine: (_, part, to) => {
      if (!price) return
      const away = Math.abs(to / price - 1)
      setNow(n => (part === 'target' ? { ...n, target: settle(away, TARGET) } : { ...n, stop: settle(away, STOP) }))
    },
    ring: h.example || account ? ring : NOBODY,
    to: { href: '/agent', words: 'Your agent' },
  })

  // ---- keeping one, and on to the next ----
  const kept = useRef(0)
  // With a keyboard: where the button you pressed gives way to another, that one has your next press.
  const keyed = useRef(false)
  useLayoutEffect(() => {
    if (keyed.current && document.activeElement === document.body) document.querySelector<HTMLElement>('.learn .main .btn')?.focus({ preventScroll: true })
    keyed.current = false
  }, [on])
  const keep = (l: Lesson, way?: 'long' | 'short') => {
    if (performance.now() - kept.current < SOON) return
    kept.current = performance.now()
    keyed.current = !!document.activeElement?.matches('.main .btn:focus-visible')
    const course: Course = { ...c, ...(way && { side: way }), lev: Math.min(LEV_KEPT, c.lev) }
    // The stop is on the chart in the last two lessons as well, and goes with them wherever it was pulled to.
    const answer = l === 'sides' ? { sides: [way!] } : l === 'stop' || l === 'exit' ? { stopPct: c.stop } : l === 'lev' ? { lev: course.lev } : l === 'risk' ? { risk: c.risk } : { tool: c.tool, stopPct: c.stop }
    const has: Had = { ...had, [l]: 'kept' }
    const then = next(LESSONS.findIndex(q => q.key === l) + 1, has)
    if (then) start.answer(answer)
    else start.finish(answer)
    if (l === 'exit') setExit(true)
    if (l === 'lev') setNow(n => ({ ...n, lev: course.lev }))
    // Without a way chosen, the lessons after it take a long: now it's yours.
    if (way) setNow(n => ({ ...n, side: way }))
    setNoted(l)
    setPicked(then)
  }
  const open = (l: Lesson) => {
    if (l !== 'sides' && c.side == null) setNow(n => ({ ...n, side: 'long' }))
    setPicked(l)
  }

  const past = turned != null && k * (turned.price - at(-k * c.stop)) > 0
  const last = closed[0] ? `y${closed[0].id}` : given?.trades.find(t => t.view)?.id
  const says = on && SAYS[on]({ symbol, c, money, purse, own, counts, plan, turned, past })
  const inIt = `${usd(money.margin).replace(/\.00$/, '')}${got('lev') && c.lev > 1 ? ` at ${times(c.lev)}` : ''}`
  const threads = days.length
    ? `Every thread is one of ${symbol}’s last ${days.length} days, from where you stand now.`
    : read.failed
      ? `${symbol}’s last days didn’t load. Trying again.`
      : read.days
        ? `${symbol} has traded here for too few days to show them.`
        : `Reading ${symbol}’s last 30 days`

  const control = (l: Lesson) =>
    l === 'lev' ? (
      <Slide name="leverage" min={1} max={Math.min(LEV_SHOWN, maxLev)} value={Math.min(c.lev, maxLev)} show={times} say={x => `${x} times`} onSlide={lev => setNow(n => ({ ...n, lev }))} />
    ) : l === 'risk' ? (
      <Slide name="of the balance at risk" min={RISK[0]} max={RISK[1]} step={0.0025} value={c.risk} show={share} onSlide={risk => setNow(n => ({ ...n, risk }))} />
    ) : l === 'tool' ? (
      <Ways name="How you mark it" value={c.tool} words={TOOLS} onPick={tool => setNow(n => ({ ...n, tool }))} />
    ) : null

  return (
    <Page className="learn" data-is={on ?? (reading ? 'reading' : 'whole')}>
      <h1 className="sr">Learn</h1>
      <div className="head">
        <span className="market">{symbol}</span>
        {price != null && <span className="at num">{priceWords(price)}</span>}
        {price != null && change != null && <span className={cx('day num', tone(change * 100))}>{pct(change, { sign: true })}</span>}
      </div>
      <p className="caption num wide" data-over="">
        {threads}
        {days.length > 0 && <span> Example money: {inIt}, fees in.</span>}
      </p>
      <UnderRing>{noted ? (noted === 'exit' ? 'It has your answers' : NOTED[noted](c)) : 'It notes what you choose'}</UnderRing>
      <Side>
        <div className="lessons">
          <Rows className="picks wide">
            {LESSONS.map(l => (
              <Row key={l.key} words={l.name} right={on === l.key ? null : had[l.key]} open={on === l.key} onOpen={() => open(l.key)} data-lesson={l.key}>
                <p className="num">{SAYS[l.key]({ symbol, c, money, purse, own, counts, plan, turned, past })}</p>
                {control(l.key)}
              </Row>
            ))}
            {given && <Row words={from(given)} right={given.trades.length ? <Money n={sumOf(given.trades).pnl} /> : given.state === 'here' ? 'None yet' : null} href={THEIRS} data-lesson="theirs" />}
          </Rows>
          <Which on={on} had={had} given={given} onPick={open} />
          {on && (
            <div className="now tall">
              <p className="num">{says}</p>
              {control(on)}
              {!control(on) && <p className="sub num">{days.length ? `Example money: ${inIt}, fees in` : threads}</p>}
            </div>
          )}
          {on == null && !reading && <p className="lead">That’s a whole trade. {account ? 'Your agent has noted it.' : 'Connect a wallet, and your agent starts with it.'}</p>}
          <p className="sr" role="status">
            {on ? `${LESSONS.find(l => l.key === on)!.name}. ${NOTES[on]}` : ''}
          </p>
        </div>
        <Do>
          {on == null && !reading && (
            <div className="order">
              <h2>
                {side === 'long' ? 'Long' : 'Short'} <span className="num">{usd(money.margin).replace(/\.00$/, '')}</span> at <span className="num">{times(c.lev)}</span>
              </h2>
              <ul className="facts num">
                <li>
                  Stop {share(c.stop)} away, target {share(c.target)}
                </li>
                <li>Loses {usd(money.loses)} at its stop</li>
              </ul>
            </div>
          )}
          <Main style={reading ? { visibility: 'hidden' } : undefined}>
            {on === 'sides' ? (
              <>
                <Btn onPress={() => keep('sides', 'long')} data-go="long">
                  Long
                </Btn>
                <Btn onPress={() => keep('sides', 'short')} data-go="short">
                  Short
                </Btn>
              </>
            ) : on ? (
              <Btn onPress={() => keep(on)} data-go="keep">
                {KEEPS[on](c)}
              </Btn>
            ) : (
              <Btn href={toMarket(marketId)} onPress={() => carry({ market: marketId, side, stopPct: c.stop, targetPct: c.target, lev: Math.min(LEV_KEPT, c.lev), riskPct: c.risk, from: 'lessons' })} data-go="take">
                Take it to Trade
              </Btn>
            )}
          </Main>
        </Do>
      </Side>
      <nav className="foot ends wide" aria-label="More to learn">
        <Go href="/learn/moves">How {symbol} moves</Go>
        <Go href="/read">Read any trader</Go>
        <Go href={last ? `/agent/trades/${last}` : '/agent/trades?demo=trading'}>Play back a trade</Go>
        <Go href="/how">How it works</Go>
        <Go href="/agents">Agents in public</Go>
        <Go href="/risks">Risks</Go>
        <Go href="/privacy">Privacy</Go>
      </nav>
    </Page>
  )
}

/** The trades that came with an agent someone passed on. */
const THEIRS = '/agent/trades?of=theirs'
const from = (g: Given) => (g.trades.length ? `From ${g.name}, ${count(g.trades.length, 'trade')}` : `From ${g.name}`)

/** What there is to do, for someone who can't see the chart. */
const NOTES: Record<Lesson, string> = {
  sides: 'Choose long or short.',
  stop: 'The stop is a slider on the chart.',
  lev: 'Leverage is a slider.',
  risk: 'What you risk is a slider.',
  tool: 'Choose a level, a zone or a line. The stop is a slider on the chart.',
  exit: 'The stop and the target are sliders on the chart.',
}

/** The six on a phone: one line you can push along, with the one you're on in ink and in view. */
function Which({ on, had, given, onPick }: { on: Lesson | null; had: Had; given: Given | null; onPick: (l: Lesson) => void }) {
  const line = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = line.current
    const it = el?.querySelector<HTMLElement>('[aria-current=true]')
    if (el && it) el.scrollTo({ left: it.offsetLeft - 20, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [on])
  return (
    <nav className="course tall" ref={line} aria-label="Lessons">
      {LESSONS.map(l => (
        <button key={l.key} type="button" aria-current={on === l.key} data-had={had[l.key] ? 'yes' : undefined} onClick={() => onPick(l.key)}>
          {l.name}
          {had[l.key] && <span className="sr">, done</span>}
        </button>
      ))}
      {given && (
        <Go href={THEIRS} data-had="yes">
          From {given.name}
        </Go>
      )}
    </nav>
  )
}

/** The price in the middle of the picture. It follows the live one only when that has gone some way, so the picture stands still. */
function useMiddle(market: string, price: number | null, by: number): number | null {
  const [m, set] = useState<{ market: string; price: number } | null>(null)
  if (price != null && (m?.market !== market || Math.abs(price / m.price - 1) > by)) {
    set({ market, price })
    return price
  }
  return m?.market === market ? m.price : price
}

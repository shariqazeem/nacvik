'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { learnedLines, START_N, START_STEPS, type StartAnswers } from '@/lib/course/start'
import { useStart } from '@/lib/client/start'
import { marginForRisk } from '@/lib/client/real'
import { liquidationPrice } from '@/lib/practice/math'
import { levels } from '@/lib/ta/structure'
import { pct, px, usd } from '@/lib/client/format'
import type { Candle } from '@/lib/markets/types'
import { lineAt, type ChartMark } from '@/lib/client/marks'
import { heldOf, levelBand, lineBand, touchTol, zoneBand } from '@/lib/agent/held'
import { cx } from '../bits'
import { useHx } from '../state'
import { FirstOrderSetup } from '../desk/AccountDesk'
import { Its, Lab } from '../desk/kit'
import { useMoves } from './HowItMoves'
import type { TicketState } from './useTicket'
import { setLevelsShown, useLevelsShown, type StartPic } from './NChart'

/**
 * Start here: seven steps for a newcomer, on this chart and this ticket with example money. Each step is the chart
 * doing something (a picture it passes up: the side a trade earns on, a day's range and liquidation, what the stop
 * risks), a title, one line, one control, three figures at most and Next. What your agent noted from your answer sits
 * under it; the longer sentences open from Its words. Your answers write its starting strategy (lib/course/start.ts),
 * which it practises until your own trades write one.
 */

const ACCOUNTS = [100, 500, 1000]
const RISKS = [0.005, 0.01, 0.02]
const UP = 'var(--up)'
const DOWN = 'var(--down)'

const signedUsd = (x: number) => `${x < 0 ? '−' : '+'}${usd(Math.abs(x))}`
/** 0.5%, 1%, 2%: no trailing zero. */
const p = (x: number) => `${+(x * 100).toFixed(2)}%`
/** Dollars without cents when whole: $500. */
const whole = (x: number) => usd(x).replace(/\.00$/, '')
/** A fee: cents, or tenths of a cent when it's under one. */
const fee = (x: number) => (x >= 0.01 ? usd(x) : `$${x.toFixed(3)}`)
const times = (n: number) => (n === 2 ? 'twice' : `${n} times`)

export type StartTool = 'level' | 'zone' | 'trend'

type Fig = { l: string; v: string; tone?: string; s?: string }
type Step = {
  title: string
  line: string
  control: ReactNode
  figs: Fig[]
  /** Under the figures, where its data came from. */
  credit?: ReactNode
  /** A line that has to be seen: past your limit, an order too small for the stop. */
  warn?: ReactNode
  /** What your agent noted from your answer ("3×"), or a whole line in its voice. */
  noted?: string | null
  agentLine?: string | null
  /** The longer sentences, behind Its words. */
  words?: ReactNode
  picture: StartPic | null
  ready: boolean
}

export function StartHere({ t, hourly, marks, onPic, onMark, onMarkEnd, onLeave }: { t: TicketState; hourly: Candle[] | undefined; marks: ChartMark[]; onPic: (p: StartPic | null) => void; onMark: (k: StartTool) => void; onMarkEnd: () => void; onLeave: () => void }) {
  const st = useStart()
  const { v } = useHx()
  const moves = useMoves(t.sym).data
  const i = Math.min(st.step, START_N)
  const key = i < START_N ? START_STEPS[i].key : null
  const n = t.n
  const a = st.answers
  const set = (x: StartAnswers) => st.answer(x)
  const next = () => {
    // Leverage left where it stood is an answer too: Next takes it.
    if (key === 'lev' && a.lev == null) set({ lev: Math.min(t.lev, t.maxLev) })
    st.go(i + 1)
  }
  // Your first real trade: up to $25 at 3× (or the leverage you chose, if lower), fitted to your limit a trade.
  const firstLev = Math.min(3, a.lev ?? 3, t.maxLev)
  const setFirst = () => t.fitTo({ lev: firstLev, amount: Math.max(n?.least ?? 10, 25), stopPct: a.stopPct ?? t.d.stopPct })

  // The marking this lesson opened closes when you move on; the ticket below matches step 7 when you reach it.
  const marked = useRef(false)
  useEffect(() => {
    if (key !== 'chart' && marked.current) {
      marked.current = false
      onMarkEnd()
    }
    if (key === 'first') setFirst()
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  // The stop you drag on the chart is an answer too.
  const drags = useRef(t.dragSeq)
  useEffect(() => {
    if (key === 'stop' && t.dragSeq !== drags.current && n) set({ stopPct: n.stopDist })
    drags.current = t.dragSeq
  }, [t.dragSeq]) // eslint-disable-line react-hooks/exhaustive-deps

  // A mark made on this step is checked against the swing points on the hourly chart.
  const seen = useRef<number | null>(null)
  useEffect(() => {
    if (key === 'chart' && seen.current == null) seen.current = marks.length
  }, [key, marks.length])
  const drawn = key === 'chart' && seen.current != null && marks.length > seen.current ? [...marks].sort((x, y) => y.at - x.at)[0] : null
  useEffect(() => {
    if (drawn && (drawn.kind === 'level' || drawn.kind === 'zone' || drawn.kind === 'trend') && a.tool !== drawn.kind) set({ tool: drawn.kind })
  }, [drawn?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useLevelsShown()
  const levelsWere = useRef<boolean | null>(null)
  useEffect(() => {
    const hide = key === 'chart' && !drawn
    if (hide && levelsWere.current == null) {
      levelsWere.current = shown
      setLevelsShown(false)
    } else if (!hide && levelsWere.current != null) {
      setLevelsShown(levelsWere.current)
      levelsWere.current = null
    }
  }, [key, drawn?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      if (levelsWere.current != null) setLevelsShown(levelsWere.current)
    },
    [],
  )

  // The chart step teaches three ways to read it: a level, a zone, a line.
  const [tool, setTool] = useState<StartTool>('level')
  const [acct, setAcct] = useState(500)
  const [peek, setPeek] = useState<number | null>(null)
  const [hours, setHours] = useState(8)
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [key])

  const s = n && t.price != null && t.market ? stepOf() : null
  // The step's picture goes up to the chart, and comes off when the lesson closes.
  const picKey = s?.picture ? JSON.stringify(s.picture) : ''
  useEffect(() => onPic(s?.picture ?? null), [picKey]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onPic(null), []) // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return null

  function stepOf(): Step {
    const nn = n!
    const market = t.market!
    const price = t.price!
    const long = t.d.side === 'long'
    const sym = t.sym
    if (key === 'side') {
      const pick = (sides: ('long' | 'short')[]) => {
        if (sides.length === 1) t.set({ side: sides[0] })
        set({ sides })
      }
      const on = (x: 'long' | 'short' | 'both') => (x === 'both' ? a.sides?.length === 2 : a.sides?.length === 1 && a.sides[0] === x)
      const move = nn.size * 0.01
      return {
        title: 'Long or short',
        line: 'Long earns when price rises. Short earns when it falls.',
        control: (
          <div className="k-seg" role="group" aria-label="Which way">
            {(['long', 'short', 'both'] as const).map(x => (
              <button key={x} type="button" aria-pressed={on(x)} onClick={() => pick(x === 'both' ? ['long', 'short'] : [x])} data-start-side={x}>
                {x === 'long' ? 'Long' : x === 'short' ? 'Short' : 'Both ways'}
              </button>
            ))}
          </div>
        ),
        figs: [
          { l: `${sym} +1%`, v: signedUsd(long ? move : -move), tone: long ? UP : DOWN },
          { l: `${sym} −1%`, v: signedUsd(long ? -move : move), tone: long ? DOWN : UP },
        ],
        words: (
          <>
            A perp follows the price either way. This {t.d.side}: {usd(t.d.amount)} at {t.lev}× is a {usd(nn.size)} position, so each 1% {sym} moves is {usd(move)}.
          </>
        ),
        noted: a.sides?.length ? (a.sides.length === 2 ? 'both ways' : a.sides[0] === 'long' ? 'longs only' : 'shorts only') : null,
        picture: { k: 'sides', side: t.d.side },
        ready: Boolean(a.sides?.length),
      }
    }
    if (key === 'lev') {
      const top = Math.max(t.maxLev, Math.min(20, market.maxLeverage))
      const at = peek ?? t.lev
      const over = at > t.maxLev
      const choose = (x: number) => {
        if (x <= t.maxLev) {
          t.set({ lev: x })
          set({ lev: x })
          setPeek(null)
        } else setPeek(x)
      }
      const liq = at !== t.lev ? liquidationPrice(price, t.d.side, at, market.maxLeverage) : nn.liq
      const dist = Math.abs(price - liq) / price
      const m = moves && !moves.none && !moves.error && moves.normal != null && moves.rough != null ? moves : null
      const rough = m != null && dist <= m.rough!
      const move = t.d.amount * at * 0.01
      return {
        title: 'Leverage',
        line: 'Every move is multiplied. Liquidation comes closer.',
        control: <LevSlider at={at} top={top} limit={t.maxLev} onChange={choose} />,
        figs: [
          { l: `${sym} +1%`, v: signedUsd(long ? move : -move), tone: long ? UP : DOWN },
          { l: `${sym} −1%`, v: signedUsd(long ? -move : move), tone: long ? DOWN : UP },
          { l: 'Liquidation', v: `${long ? '−' : '+'}${pct(dist, { dp: 1 })}`, tone: rough ? DOWN : undefined, s: rough ? `1 day in 20, ${sym} moves this far.` : undefined },
        ],
        credit: m ? <p className="k-small mt-2">Normal and rough days: Data by CoinGecko API</p> : null,
        warn: over ? <>Past your {t.maxLev}× limit. Nacvik won’t open it.</> : null,
        words: (
          <>
            At {at}×, a 1% move is {at}% of your money, and liquidation is {px(liq)}, {pct(dist, { dp: 1 })} {long ? 'below' : 'above'}: where your margin is gone.
            {m && (
              <>
                {' '}
                A normal {sym} day moves {pct(m.normal!, { dp: 1 })}, a rough one (1 day in 20) {pct(m.rough!, { dp: 1 })}.
              </>
            )}
          </>
        ),
        noted: a.lev != null ? `${a.lev}×` : null,
        picture: { k: 'bands', normal: m?.normal ?? null, rough: m?.rough ?? null, liq: { price: liq, lev: at, side: t.d.side, dist } },
        ready: !over,
      }
    }
    if (key === 'stop') {
      const read = hourly && hourly.length >= 40 ? levels(hourly.slice(-130)).filter(l => l.touches >= 2) : []
      const past = read.filter(l => (long ? l.price < price : l.price > price)).sort((x, y) => (long ? y.price - x.price : x.price - y.price))[0]
      const pastPct = past ? Math.round(((long ? price - past.price * 0.997 : past.price * 1.003 - price) / price) * 1000) / 1000 : null
      const usable = pastPct != null && pastPct >= 0.003 && pastPct < nn.liqDist * 0.94
      const choose = (stopPct: number) => {
        t.set({ stopPct })
        set({ stopPct })
      }
      const yours = t.ready && t.equity > 0
      const acc = yours ? t.equity : acct
      return {
        title: 'The stop',
        line: 'Your stop closes the trade. It sets your loss.',
        control: (
          <div className="grid gap-1.5">
            <div className="k-seg" role="group" aria-label="Stop">
              {[0.01, 0.02, 0.03].map(x => (
                <button key={x} type="button" aria-pressed={a.stopPct != null && Math.abs(t.d.stopPct - x) < 1e-9} onClick={() => choose(x)} data-start-stop={x}>
                  {pct(x, { dp: 0 })}
                </button>
              ))}
              {usable && (
                <button type="button" aria-pressed={a.stopPct != null && Math.abs(t.d.stopPct - pastPct!) < 1e-9} onClick={() => choose(pastPct!)} data-start-stop="level">
                  Past {px(past!.price)}
                </button>
              )}
            </div>
            <p className="k-small">Or drag it on the chart.</p>
          </div>
        ),
        figs: [
          { l: 'If it fills', v: `−${usd(nn.risk)}`, tone: DOWN, s: `at ${px(nn.stop)}` },
          { l: yours ? 'Of your account' : `Of ${whole(acct)}`, v: p(nn.risk / acc) },
        ],
        words: (
          <>
            Decide the worst case before you open. The stop sits at {px(nn.stop)}, {pct(nn.stopDist, { dp: 1 })} away; if it fills, the trade closes at {usd(nn.risk)} down, fees in.
            {usable && (
              <>
                {' '}
                At {px(past!.price)} price turned {times(past!.touches)} before.
              </>
            )}
          </>
        ),
        noted: a.stopPct != null ? `a ${p(a.stopPct)} stop` : null,
        picture: { k: 'risk', stop: nn.stop },
        ready: a.stopPct != null,
      }
    }
    if (key === 'size') {
      const equity = t.ready && t.equity > 0 ? t.equity : null
      const acc = equity ?? acct
      const risk = a.risk ?? null
      const fit = (r: number) => {
        const m = marginForRisk({ riskUsd: acc * r, stopPct: nn.stopDist, leverage: t.lev, fee: t.takerFee })
        t.set({ amount: Math.max(nn.least, Math.floor(m * 100) / 100) })
        set({ risk: r })
      }
      const small = risk != null && nn.leastRisk > acc * risk + 0.005
      return {
        title: 'Size',
        line: 'Risk a small part of your account a trade.',
        control: (
          <div className="grid gap-2.5">
            {equity == null && (
              <div className="grid gap-1">
                <Lab>Example account</Lab>
                <div className="k-seg" role="group" aria-label="Example account">
                  {ACCOUNTS.map(x => (
                    <button key={x} type="button" aria-pressed={acct === x} onClick={() => (setAcct(x), risk != null && setTimeout(() => fit(risk)))} data-start-acct={x}>
                      {whole(x)}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="grid gap-1">
              <Lab>At the stop, of the account</Lab>
              <div className="k-seg" role="group" aria-label="At risk">
                {RISKS.map(x => (
                  <button key={x} type="button" aria-pressed={risk === x} onClick={() => fit(x)} data-start-risk={x}>
                    {p(x)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ),
        figs:
          risk == null
            ? []
            : [
                { l: 'At the stop', v: `−${usd(small ? nn.leastRisk : nn.risk)}`, tone: DOWN },
                { l: 'Position', v: usd(nn.size), s: `${usd(t.d.amount)} at ${t.lev}×` },
              ],
        warn: small ? (
          <>
            The smallest order here loses {usd(nn.leastRisk)} at this stop: more than {p(risk!)} of {whole(acc)}. A bigger account, or a closer stop.
          </>
        ) : null,
        words:
          risk == null ? null : (
            <>
              {p(risk)} of {whole(acc)} is {usd(acc * risk)} at the stop: {usd(t.d.amount)} of yours at {t.lev}×, a {usd(nn.size)} position. 1% or 2% is a common most.
            </>
          ),
        noted: risk != null ? `${p(risk)} at the stop` : null,
        picture: { k: 'risk', stop: nn.stop },
        ready: risk != null,
      }
    }
    if (key === 'costs') {
      const funding = v.market ? (v.prices?.[v.market.id]?.funding ?? v.market.funding ?? null) : null
      const big = t.d.amount * Math.min(20, market.maxLeverage)
      const pays = funding != null && funding >= 0 === long
      const fund = funding != null ? nn.size * Math.abs(funding) * hours : null
      return {
        title: 'Costs',
        line: 'A fee in and out. Funding each hour it stays open.',
        control: funding != null ? <HoursSlider hours={hours} onChange={setHours} /> : null,
        figs: [
          { l: 'In', v: fee(nn.fee) },
          { l: 'Out', v: fee(nn.fee) },
          ...(fund != null ? [{ l: `Funding · ${hours} h`, v: `${pays ? '−' : '+'}${fee(fund)}`, tone: pays ? DOWN : UP }] : []),
        ],
        words: (
          <>
            The fee is on the whole {usd(nn.size)} position, not your {usd(t.d.amount)}: the same {usd(t.d.amount)} at {Math.min(20, market.maxLeverage)}× is a {usd(big)} position, about {fee(big * t.takerFee)} each way.
            {funding != null && (
              <>
                {' '}
                Funding on {sym} now: {pct(Math.abs(funding), { dp: 4 })} an hour, paid by {funding >= 0 ? 'longs' : 'shorts'}.
              </>
            )}
          </>
        ),
        agentLine: 'Your agent counts both in every result it shows you.',
        picture: null,
        ready: true,
      }
    }
    if (key === 'chart') {
      let figs: Fig[] = []
      let words: ReactNode = null
      // What price did at what you drew, on the hourly chart: each visit turned or went through.
      if (drawn && drawn.kind === tool && hourly && hourly.length >= 40) {
        const cs = hourly.slice(-120)
        const tol = touchTol(hourly)
        const days = Math.max(1, Math.round(cs.length / 24))
        const found = levels(hourly.slice(-130)).filter(l => l.touches >= 2)
        const zone = drawn.kind === 'zone' && drawn.price2 != null
        const lo = zone ? Math.min(drawn.price, drawn.price2!) : drawn.price * (1 - tol)
        const hi = zone ? Math.max(drawn.price, drawn.price2!) : drawn.price * (1 + tol)
        const hit = drawn.kind === 'trend' ? undefined : found.filter(l => l.price >= lo && l.price <= hi).sort((x, y) => y.touches - x.touches)[0]
        const band =
          drawn.kind === 'trend' && drawn.t1 != null && drawn.t2 != null
            ? lineBand(sec => lineAt(drawn, sec), Math.min(drawn.t1, drawn.t2), tol)
            : zone
              ? zoneBand(lo, hi)
              : levelBand(drawn.price, tol)
        const h = heldOf(cs, band, { away: tol })
        const it = zone ? 'the zone' : 'it'
        figs = [
          { l: 'Turned', v: `${h.turned}×` },
          { l: 'Went through', v: `${h.through}×` },
        ]
        words =
          drawn.kind === 'trend' ? (
            <>While a line holds, so does the trend; a close through it is the first sign the trend is over. Your agent reads where it runs now, and trades at it.</>
          ) : hit ? (
            <>
              {zone ? 'Your zone holds' : 'You found'} a level: price turned at {px(hit.price)} {times(hit.touches)} on the hourly chart. {zone ? 'A zone allows for the cents price overshoots by.' : 'Its levels are back on the chart to compare.'}
            </>
          ) : h.turned >= 2 && h.turned > h.through ? (
            <>{zone ? 'A zone that holds' : 'That’s a level'}: price turned at {it} more often than it went through.</>
          ) : h.through > 0 ? (
            <>
              Price went through {it} {h.through > h.turned ? 'more often than' : 'as often as'} it turned, so {zone ? 'it isn’t holding yet' : 'it isn’t a level yet'}. Look for where the candles stopped and turned back.
            </>
          ) : h.came ? (
            <>A level turns price more than once. Look for where the candles stopped and turned back twice or more.</>
          ) : (
            <>Price hasn’t come to {it} in {days} days. Look for where the candles stopped and turned back, and mark that.</>
          )
      }
      return {
        title: 'Read the chart',
        line: tool === 'zone' ? 'A zone is the band where price turned.' : tool === 'trend' ? 'A line joins the dips, or the bounces.' : 'A level is where price turned more than once.',
        control: (
          <div className="flex flex-wrap items-center gap-2">
            <div className="k-seg" role="group" aria-label="How to read it">
              {(['level', 'zone', 'trend'] as const).map(k => (
                <button key={k} type="button" aria-pressed={tool === k} onClick={() => setTool(k)} data-start-tool={k}>
                  {k === 'level' ? 'Level' : k === 'zone' ? 'Zone' : 'Line'}
                </button>
              ))}
            </div>
            <button type="button" className="k-btn md line press" onClick={() => ((marked.current = true), onMark(tool))} data-start-mark>
              {tool === 'zone' ? 'Draw a zone' : tool === 'trend' ? 'Draw a line' : 'Mark a level'}
            </button>
          </div>
        ),
        figs,
        words,
        noted: a.tool ? (a.tool === 'zone' ? 'your zones' : a.tool === 'trend' ? 'your lines' : 'your levels') : null,
        picture: null,
        ready: Boolean(a.tool),
      }
    }
    if (key === 'first') {
      const setUp = () => {
        setFirst()
        document.querySelector('[data-ticket]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      }
      const limit = pct(t.mine.riskPct, { dp: 1 })
      const tight = Boolean(nn.squeezed || nn.over || nn.tooSmall)
      return {
        title: 'Your first real trade',
        line: 'Real USDC. A stop on every order.',
        control:
          !t.ready || !v.real.key.bound ? (
            <div className="-mx-4">
              <FirstOrderSetup />
            </div>
          ) : (
            <button type="button" className="k-btn md press" onClick={setUp} data-start-setup>
              Set up my first trade
            </button>
          ),
        figs:
          st.connected && t.ready && !tight
            ? [
                { l: 'Your trade', v: `${usd(t.d.amount)} at ${t.lev}×` },
                { l: 'At the stop', v: `−${usd(nn.risk)}`, tone: DOWN },
                { l: 'Your limit', v: usd(nn.cap) },
              ]
            : [],
        warn: st.connected && t.ready && tight ? <>Even the smallest {t.sym} order could lose more than your limit ({usd(nn.cap)}) at this stop. Add USDC, or set a closer stop.</> : null,
        words: !st.connected ? (
          <>Up to $25 at {firstLev}×, with a stop. You place it; until you do, nothing moves.</>
        ) : !t.ready ? (
          <>
            Your limit lets one trade lose {limit} of the account: $10 fits a small trade with a close stop, $25 a small trade, and $100 fits $25 at {firstLev}×.
          </>
        ) : (
          <>The ticket below is set, inside your limit. The order is yours to place.</>
        ),
        agentLine: 'Your agent learns from every real trade you close.',
        picture: null,
        ready: true,
      }
    }
    return {
      title: 'Start here: done',
      line: 'Your agent practises what your lessons wrote.',
      control: null,
      figs: [],
      picture: null,
      ready: true,
    }
  }

  const lines = learnedLines(a)
  return (
    <div className="px-4 py-3.5" style={{ opacity: t.settled && st.synced ? 1 : 0, transition: 'opacity 0.25s ease' }} inert={!(t.settled && st.synced) || undefined} data-start={key ?? 'done'}>
      <div className="flex items-center justify-between gap-3">
        <Lab>{key ? `Start here · ${i + 1} of ${START_N}` : 'Start here'}</Lab>
        <button type="button" className="k-small underline underline-offset-2" onClick={onLeave} data-start-leave>
          {key ? 'Leave for now' : 'Close'}
        </button>
      </div>
      <div className="flex gap-1 mt-2" aria-hidden>
        {START_STEPS.map((x, j) => (
          <span key={x.key} className="h-[3px] flex-1 rounded-full" style={{ background: j <= i - 1 || !key ? 'var(--ink)' : j === i ? 'var(--ink-3)' : 'var(--line)', transition: 'background .3s ease' }} />
        ))}
      </div>
      <div key={key ?? 'done'} className="k-viewin">
        <p className="k-start-t">{s.title}</p>
        <p className="k-start-l">{s.line}</p>
        {s.control && <div className="mt-3">{s.control}</div>}
        {s.figs.length > 0 && (
          <div className="k-sfigs" style={{ ['--n' as string]: s.figs.length }} data-start-figs>
            {s.figs.map(f => (
              <div key={f.l} className="min-w-0">
                <span className="k-lab block">{f.l}</span>
                <span className="v" style={f.tone ? { color: f.tone } : undefined}>
                  {f.v}
                </span>
                {f.s && <span className="block k-small">{f.s}</span>}
              </div>
            ))}
          </div>
        )}
        {s.credit}
        {s.warn && (
          <p className="text-[13.5px] leading-[19px] mt-2.5 font-[560]" style={{ color: 'var(--down)' }} data-start-warn>
            {s.warn}
          </p>
        )}
        {key && (s.noted || s.agentLine) && (
          <p key={s.noted ?? s.agentLine ?? ''} className="k-noted k-viewin" data-start-agent>
            <Its />
            {s.noted ? (
              <span>
                Your agent noted <b>{s.noted}</b>
              </span>
            ) : (
              <span>{s.agentLine}</span>
            )}
          </p>
        )}
        {!key && lines.length > 0 && (
          <div className="mt-3 grid gap-1.5" data-start-strategy>
            {lines.map(l => (
              <p key={l.key} className="k-small flex items-start gap-2">
                <span className="mt-[4px] shrink-0">
                  <Its />
                </span>
                <span>{l.text}</span>
              </p>
            ))}
            <p className="k-small">From your lessons, until your real trades write one.</p>
          </div>
        )}
        {key && key !== 'first' && <p className="k-small mt-2.5">Example money. Nothing is placed.</p>}
      </div>
      {key && (
        <>
          <div className="flex items-center gap-2 mt-3.5">
            {i > 0 && (
              <button type="button" className="k-btn md q press" onClick={() => st.go(i - 1)} data-start-back>
                Back
              </button>
            )}
            <button type="button" className="k-btn md press" disabled={!s.ready} onClick={next} data-start-next>
              {key === 'costs' ? 'Got it' : key === 'first' ? 'Done' : 'Next'}
            </button>
            {s.words && (
              <button type="button" className="k-btn md q press ml-auto" aria-expanded={open} onClick={() => setOpen(o => !o)} data-start-words>
                Its words <i className="k-chev" aria-hidden />
              </button>
            )}
            {i === 0 && (
              <button type="button" className={cx('k-small underline underline-offset-2 whitespace-nowrap', !s.words && 'ml-auto')} onClick={() => (st.skip(), onLeave())} data-start-skip>
                I know perps
              </button>
            )}
          </div>
          {s.words && (
            <div className={cx('k-fold', open && 'on')} inert={!open}>
              <div>
                <p className="text-[14px] leading-[20px] k-num pt-3" style={{ color: 'var(--ink-2)' }}>
                  {s.words}
                </p>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** Leverage on a slider, 1× to 20×, your limit marked: past it, the chart and figures show it, and the order can't be. */
function LevSlider({ at, top, limit, onChange }: { at: number; top: number; limit: number; onChange: (x: number) => void }) {
  const f = (x: number) => (x - 1) / Math.max(1, top - 1)
  return (
    <div className="k-lev" data-start-lev>
      <span className="k-num text-[30px] leading-[34px] font-[780] min-w-[52px]" style={{ color: at > limit ? 'var(--down)' : 'var(--ink)' }}>
        {at}×
      </span>
      <div className="min-w-0">
        <input type="range" min={1} max={top} step={1} value={at} onChange={e => onChange(Number(e.target.value))} className={cx('k-range', at > limit && 'over')} style={{ ['--fill' as string]: `${f(at) * 100}%` }} aria-label="Leverage" aria-valuetext={`${at}×${at > limit ? ', past your limit' : ''}`} />
        <div className="k-lev-scale" aria-hidden>
          {f(limit) > 0.22 && <span style={{ left: 0 }}>1×</span>}
          <span className="lim" style={{ left: `${f(limit) * 100}%` }}>
            your limit {limit}×
          </span>
          <span style={{ right: 0 }}>{top}×</span>
        </div>
      </div>
    </div>
  )
}

/** How long a trade stays open, for its funding: an hour to three days. */
function HoursSlider({ hours, onChange }: { hours: number; onChange: (x: number) => void }) {
  return (
    <div className="grid gap-1" data-start-hours>
      <div className="flex items-baseline justify-between">
        <span className="k-lab">Held open</span>
        <span className="k-num text-[14px] font-[680]">{hours < 24 ? `${hours} h` : `${Math.round((hours / 24) * 10) / 10} days`}</span>
      </div>
      <input type="range" min={1} max={72} step={1} value={hours} onChange={e => onChange(Number(e.target.value))} className="k-range" style={{ ['--fill' as string]: `${((hours - 1) / 71) * 100}%` }} aria-label="Hours held open" />
    </div>
  )
}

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
import { useHx } from '../state'
import { FirstOrderSetup } from '../desk/AccountDesk'
import { Its, Lab } from '../desk/kit'
import { useMoves } from './HowItMoves'
import type { TicketState } from './useTicket'
import { setLevelsShown, useLevelsShown } from './NChart'

/**
 * Start here: seven steps for a newcomer, on this chart and this ticket with example money. Each step is one thing to
 * do, its result in dollars at once, and what your agent learned from your choice. Your answers write its starting
 * strategy (lib/course/start.ts), which it practises until your own trades write one.
 */

const ACCOUNTS = [100, 500, 1000]
const RISKS = [0.005, 0.01, 0.02]
const LEVS = [1, 2, 3, 5]
const PEEK = [10, 20]

const signedUsd = (x: number) => `${x < 0 ? '−' : '+'}${usd(Math.abs(x))}`
/** 0.5%, 1%, 2%: no trailing zero. */
const p = (x: number) => `${+(x * 100).toFixed(2)}%`
/** Dollars without cents when whole: $500. */
const whole = (x: number) => usd(x).replace(/\.00$/, '')
/** A fee: cents, or tenths of a cent when it's under one. */
const fee = (x: number) => (x >= 0.01 ? usd(x) : `$${x.toFixed(3)}`)
const times = (n: number) => (n === 2 ? 'twice' : `${n} times`)

export type StartTool = 'level' | 'zone' | 'trend'

export function StartHere({ t, hourly, marks, onMark, onMarkEnd, onLeave }: { t: TicketState; hourly: Candle[] | undefined; marks: ChartMark[]; onMark: (k: StartTool) => void; onMarkEnd: () => void; onLeave: () => void }) {
  const st = useStart()
  const { v } = useHx()
  const moves = useMoves(t.sym).data
  const i = Math.min(st.step, START_N)
  const key = i < START_N ? START_STEPS[i].key : null
  const n = t.n
  const a = st.answers
  const said = (k: string) => learnedLines(a).find(l => l.key === k)?.text ?? null
  const set = (x: StartAnswers) => st.answer(x)
  const next = () => st.go(i + 1)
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
  if (!n || t.price == null || !t.market) return null
  const price = t.price
  const long = t.d.side === 'long'
  const sym = t.sym

  let title: string
  let line: string
  let control: ReactNode = null
  let result: ReactNode = null
  let agent: string | null = null
  let agentHead = 'Your agent learned'
  let ready = true

  if (key === 'side') {
    title = 'Long or short'
    line = `A perp follows the price either way. A long earns when ${sym} rises, a short when it falls.`
    const pick = (sides: ('long' | 'short')[]) => {
      if (sides.length === 1) t.set({ side: sides[0] })
      set({ sides })
    }
    const on = (s: 'long' | 'short' | 'both') => (s === 'both' ? a.sides?.length === 2 : a.sides?.length === 1 && a.sides[0] === s)
    control = (
      <div className="k-seg" role="group" aria-label="Which way">
        {(['long', 'short', 'both'] as const).map(s => (
          <button key={s} type="button" aria-pressed={on(s)} onClick={() => pick(s === 'both' ? ['long', 'short'] : [s])} data-start-side={s}>
            {s === 'long' ? 'Long' : s === 'short' ? 'Short' : 'Both ways'}
          </button>
        ))}
      </div>
    )
    const move = n.size * 0.01
    result = (
      <>
        This {t.d.side}: {usd(t.d.amount)} at {t.lev}× is a {usd(n.size)} position. {sym} up 1% is <b>{signedUsd(long ? move : -move)}</b>, down 1% is <b>{signedUsd(long ? -move : move)}</b>.
      </>
    )
    agent = said('side')
    ready = Boolean(a.sides?.length)
  } else if (key === 'lev') {
    title = 'Leverage'
    line = `Leverage multiplies the move, and the loss. At ${t.lev}×, a 1% move is ${t.lev}% of your money. Liquidation is where your margin is gone.`
    control = (
      <div className="grid gap-2">
        <div className="k-seg" role="group" aria-label="Leverage">
          {LEVS.filter(x => x <= t.maxLev).map(x => (
            <button key={x} type="button" aria-pressed={a.lev === x} onClick={() => (t.set({ lev: x }), set({ lev: x }), setPeek(null))} data-start-lev={x}>
              {x}×
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 k-small">
          <span>And at</span>
          {PEEK.filter(x => x <= t.market!.maxLeverage).map(x => (
            <button key={x} type="button" className="k-chip press" aria-pressed={peek === x} style={peek === x ? { boxShadow: 'inset 0 0 0 1px var(--ink)', color: 'var(--ink)' } : undefined} onClick={() => setPeek(peek === x ? null : x)} data-start-peek={x}>
              {x}×
            </button>
          ))}
        </div>
      </div>
    )
    const at = peek ?? t.lev
    const liq = peek ? liquidationPrice(price, t.d.side, peek, t.market.maxLeverage) : n.liq
    const dist = Math.abs(price - liq) / price
    const m = moves && !moves.none && !moves.error && moves.normal != null && moves.rough != null ? moves : null
    result = (
      <>
        At {at}×, liquidation is {px(liq)}, <b>{pct(dist, { dp: 1 })}</b> {long ? 'below' : 'above'}.
        {m && (
          <>
            {' '}
            A normal {sym} day moves {pct(m.normal!, { dp: 1 })}, a rough one (1 day in 20) {pct(m.rough!, { dp: 1 })}
            {dist <= m.rough! ? <>: <b style={{ color: 'var(--down)' }}>a rough day would wipe it out</b>.</> : '.'}
          </>
        )}
        {peek && <> Your limit is {t.maxLev}×, so Nacvik won’t open {peek}×.</>}
        {m && <span className="block k-small mt-1">Data by CoinGecko API</span>}
      </>
    )
    agent = said('lev')
    ready = a.lev != null
  } else if (key === 'stop') {
    title = 'The stop'
    line = 'Decide the worst case before you open. Drag the stop on the chart, or pick one.'
    const read = hourly && hourly.length >= 40 ? levels(hourly.slice(-130)).filter(l => l.touches >= 2) : []
    const past = read.filter(l => (long ? l.price < price : l.price > price)).sort((x, y) => (long ? y.price - x.price : x.price - y.price))[0]
    const pastPct = past ? Math.round(((long ? price - past.price * 0.997 : past.price * 1.003 - price) / price) * 1000) / 1000 : null
    const usable = pastPct != null && pastPct >= 0.003 && pastPct < n.liqDist * 0.94
    const choose = (stopPct: number) => {
      t.set({ stopPct })
      set({ stopPct })
    }
    control = (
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
    )
    result = (
      <>
        If the stop fills: <b style={{ color: 'var(--down)' }}>−{usd(n.risk)}</b>, fees in. It sits at {px(n.stop)}, {pct(n.stopDist, { dp: 1 })} away
        {usable && <>; at {px(past!.price)} price turned {times(past!.touches)} before</>}.
      </>
    )
    agent = said('stop')
    ready = a.stopPct != null
  } else if (key === 'size') {
    title = 'Size'
    line = 'Size the trade so the stop costs a small part of the account. 1% or 2% is a common most.'
    const equity = t.ready && t.equity > 0 ? t.equity : null
    const acc = equity ?? acct
    const risk = a.risk ?? null
    const fit = (r: number) => {
      const m = marginForRisk({ riskUsd: acc * r, stopPct: n.stopDist, leverage: t.lev, fee: t.takerFee })
      t.set({ amount: Math.max(n.least, Math.floor(m * 100) / 100) })
      set({ risk: r })
    }
    control = (
      <div className="grid gap-2">
        {equity == null && (
          <div className="k-seg" role="group" aria-label="Example account">
            {ACCOUNTS.map(x => (
              <button key={x} type="button" aria-pressed={acct === x} onClick={() => (setAcct(x), risk != null && setTimeout(() => fit(risk)))} data-start-acct={x}>
                {whole(x)} account
              </button>
            ))}
          </div>
        )}
        <div className="k-seg" role="group" aria-label="At risk">
          {RISKS.map(x => (
            <button key={x} type="button" aria-pressed={risk === x} onClick={() => fit(x)} data-start-risk={x}>
              {p(x)} at the stop
            </button>
          ))}
        </div>
      </div>
    )
    result =
      risk == null ? (
        <>Pick how much of {equity != null ? 'your' : `a ${whole(acc)}`} account a stop may cost.</>
      ) : n.leastRisk > acc * risk + 0.005 ? (
        <>
          The smallest order here is {usd(n.least)} of yours, which loses {usd(n.leastRisk)} at this stop: more than {p(risk)} of {whole(acc)}. A bigger account, or a closer stop.
        </>
      ) : (
        <>
          {p(risk)} of {whole(acc)} is <b>{usd(acc * risk)}</b> at the stop: {usd(t.d.amount)} of yours at {t.lev}×, a {usd(n.size)} position.
        </>
      )
    agent = said('size')
    ready = risk != null
  } else if (key === 'costs') {
    title = 'Costs'
    line = 'Each trade pays a fee on the whole position, in and out, and funding for every hour it stays open.'
    const funding = v.market ? (v.prices?.[v.market.id]?.funding ?? v.market.funding ?? null) : null
    const big = t.d.amount * Math.min(20, t.market.maxLeverage)
    result = (
      <>
        This {usd(n.size)} position pays about <b>{fee(n.fee)}</b> in and {fee(n.fee)} out. The same {usd(t.d.amount)} at {Math.min(20, t.market.maxLeverage)}× is a {usd(big)} position: about {fee(big * t.takerFee)} each way.
        {funding != null && (
          <>
            {' '}
            Funding on {sym} now: {pct(Math.abs(funding), { dp: 4 })} an hour, about {fee(n.size * Math.abs(funding))} an hour here, paid by {funding >= 0 ? 'longs' : 'shorts'}.
          </>
        )}
      </>
    )
    agentHead = 'Your agent'
    agent = 'counts fees and funding in every result it shows you.'
  } else if (key === 'chart') {
    title = 'Read the chart'
    line =
      tool === 'zone'
        ? 'Price rarely turns at the exact cent. A zone is the band where it turned: drag across it.'
        : tool === 'trend'
          ? 'In an uptrend each dip stops higher, in a downtrend each bounce stops lower. Touch two of them for a line.'
          : 'A level is a price where the market turned more than once. Tap where the price turned.'
    control = (
      <div className="flex flex-wrap items-center gap-2">
        <div className="k-seg" role="group" aria-label="How to read it">
          {(['level', 'zone', 'trend'] as const).map(k => (
            <button key={k} type="button" aria-pressed={tool === k} onClick={() => setTool(k)} data-start-tool={k}>
              {k === 'level' ? 'Level' : k === 'zone' ? 'Zone' : 'Line'}
            </button>
          ))}
        </div>
        <button type="button" className="k-btn sm line press" onClick={() => ((marked.current = true), onMark(tool))} data-start-mark>
          {tool === 'zone' ? 'Draw a zone' : tool === 'trend' ? 'Draw a line' : 'Mark a level'}
        </button>
      </div>
    )
    // What price did at what you drew, on the hourly chart: where it turned, or each visit turned or went through.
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
      // Its answer above says what price did there; this says what that means.
      const h = heldOf(cs, band, { away: tol })
      const it = zone ? 'the zone' : 'it'
      result =
        drawn.kind === 'trend' ? (
          <>While a line holds, so does the trend; a close through it is the first sign the trend is over. Your agent reads where it runs now, and trades at it.</>
        ) : hit ? (
          <>
            {zone ? 'Your zone holds' : 'You found'} a level: price turned at {px(hit.price)} <b>{times(hit.touches)}</b> on the hourly chart.{' '}
            {zone ? 'A zone allows for the cents price overshoots by.' : 'Its levels are back on the chart to compare.'}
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
    agent = said('chart') ? `${said('chart')}${st.connected ? '' : ' Your marks are kept for it once you connect.'}` : null
    ready = Boolean(a.tool)
  } else if (key === 'first') {
    title = 'Your first real trade'
    line = `All of it, for real and small: up to $25 at ${firstLev}×, with a stop. You place it, and your agent learns from it.`
    const setUp = () => {
      setFirst()
      document.querySelector('[data-ticket]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
    const limit = pct(t.mine.riskPct, { dp: 1 })
    const nn = t.n
    // Connect, add USDC, approve trading: the Account page's three rows, each with its button, ticking as they're done.
    control = !t.ready || !v.real.key.bound ? (
      <div className="-mx-4">
        <FirstOrderSetup />
      </div>
    ) : (
      <button type="button" className="k-btn sm press" onClick={setUp} data-start-setup>
        Set up my first trade
      </button>
    )
    result = !st.connected ? (
      <>Until you place it, nothing moves.</>
    ) : !t.ready ? (
      <>
        Your limit lets one trade lose {limit} of the account: $10 fits a small trade with a close stop, $25 a small trade, and $100 fits $25 at {firstLev}×.
      </>
    ) : nn && (nn.squeezed || nn.over || nn.tooSmall) ? (
      <>
        Even the smallest {t.sym} order could lose more than your limit ({usd(nn.cap)}) at a {pct(t.d.stopPct, { dp: 1 })} stop. Add USDC, or set a closer stop on the ticket.
      </>
    ) : nn ? (
      <>
        Set: {usd(t.d.amount)} at {t.lev}×, stop {pct(t.d.stopPct, { dp: 1 })}. At the stop it loses {usd(nn.risk)}, inside your limit of {usd(nn.cap)}. The order is yours to place.
      </>
    ) : (
      <>The ticket below is set; the order is yours to place.</>
    )
    agentHead = 'Your agent'
    agent = 'learns from every real trade you close, starting with this one.'
  } else {
    title = 'Start here: done'
    line = st.connected ? 'Your agent practises the strategy your lessons wrote, with practice money, until your own trades write one.' : 'Connect a wallet and your agent practises the strategy your lessons wrote, until your own trades write one.'
  }

  const lines = learnedLines(a)
  return (
    <div className="px-4 py-3" data-start={key ?? 'done'}>
      <div className="flex items-center justify-between gap-3">
        <Lab>{key ? `Start here · ${i + 1} of ${START_N}` : 'Start here'}</Lab>
        <button type="button" className="k-small underline underline-offset-2" onClick={onLeave} data-start-leave>
          {key ? 'Leave for now' : 'Close'}
        </button>
      </div>
      <div className="flex gap-1 mt-2" aria-hidden>
        {START_STEPS.map((s, j) => (
          <span key={s.key} className="h-[3px] flex-1 rounded-full" style={{ background: j <= i - 1 || !key ? 'var(--ink)' : j === i ? 'var(--ink-3)' : 'var(--line)' }} />
        ))}
      </div>
      <p className="text-[17px] leading-[23px] font-[680] mt-3">{title}</p>
      <p className="text-[14px] leading-[20px] mt-0.5" style={{ color: 'var(--ink-2)' }}>
        {line}
      </p>
      {control && <div className="mt-3">{control}</div>}
      {result && <p className="text-[14px] leading-[20px] k-num mt-2.5">{result}</p>}
      {key && agent && (
        <p className="k-small mt-2.5 flex items-start gap-2" data-start-agent>
          <span className="mt-[4px] shrink-0">
            <Its />
          </span>
          <span>
            <b style={{ color: 'var(--agent)' }}>{agentHead}</b> {agent.charAt(0).toLowerCase() + agent.slice(1)}
          </span>
        </p>
      )}
      {!key && lines.length > 0 && (
        <div className="mt-2.5 grid gap-1.5" data-start-strategy>
          {lines.map(l => (
            <p key={l.key} className="k-small flex items-start gap-2">
              <span className="mt-[4px] shrink-0">
                <Its />
              </span>
              <span>{l.text}</span>
            </p>
          ))}
          <p className="k-small">From your lessons. It never counts toward ready; your real trades replace it.</p>
        </div>
      )}
      {key && (
        <div className="flex items-center gap-2 mt-3">
          {i > 0 && (
            <button type="button" className="k-btn sm q press" onClick={() => st.go(i - 1)} data-start-back>
              Back
            </button>
          )}
          <button type="button" className="k-btn sm press" disabled={!ready} onClick={next} data-start-next>
            {key === 'costs' ? 'Got it' : key === 'first' ? 'Done' : 'Next'}
          </button>
          {i === 0 && (
            <button type="button" className="k-small ml-auto underline underline-offset-2" onClick={() => (st.skip(), onLeave())} data-start-skip>
              I know perps
            </button>
          )}
        </div>
      )}
    </div>
  )
}

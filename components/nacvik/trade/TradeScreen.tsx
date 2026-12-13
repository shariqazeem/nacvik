'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Tf } from '@/lib/markets/types'
import { compact, pct, px, usd } from '@/lib/client/format'
import { keepSample, samplesBetween } from '@/lib/client/samples'
import { runbackOf, type How } from '@/lib/client/runback'
import { feeRate } from '@/lib/client/real'
import { fundingText } from '@/components/venue/lib'
import { MarketPane } from '@/components/venue/Markets'
import { tell } from '@/components/venue/bits'
import type { Pos } from '@/components/venue/store'
import { ProposalActions, ProposalCard, useCoaching } from '../Proposal'
import { cx, Dot, Ex, priceChecks, Ring, signed, tone } from '../bits'
import { verdictOf } from '@/lib/agent/judge'
import { useNow } from '@/components/kit'
import { useHx } from '../state'
import { nextStep } from '@/lib/agent/next'
import { NextCard } from '../Today'
import { levelsOf, type ChartLine, type LiqMark, type RunbackView } from './TradeChart'
import { CandleToggle, LevelsToggle, NChart, type YourMark } from './NChart'
import { useArm, useMachineRef, type ArmDraft, type ArmTrade } from './useArm'
import { useTicket } from './useTicket'
import { useMarks } from '@/lib/client/marks'
import { useCandles } from '@/components/venue/Chart'
import { useExampleClose } from './useExampleClose'
import { Ticket } from '../desk/Ticket'
import { useRemember } from './useRemember'
import { RememberRow } from './Remember'
import { CloseSheet, fine, livePnl, pnlNow, PositionCard, ResultCard } from './Cards'
import { ArmLog, NowLine } from './Strip'

/**
 * The trade screen. On a phone: the market and its price in the top bar, the candle sizes and Its levels, one
 * chart with your agent's levels and its reading ring on the last candle, its line about this entry, and one
 * panel that changes job (the ticket, then your open trade, then its result). On a desktop the same parts with
 * room: the market list, the chart, the ticket column with how the market moves, and what your agent is doing.
 */

const TFS: Tf[] = ['15m', '1h', '4h', '1d']
const TF_LABEL: Record<string, string> = { '15m': '15m', '1h': '1h', '4h': '4h', '1d': '1D' }

/** Phone or desktop, known only in the browser: until then the screen waits as a skeleton, never the wrong layout. */
function useLayout(): 'phone' | 'wide' | null {
  const [w, setW] = useState<boolean | null>(null)
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)')
    const on = () => setW(mq.matches)
    on()
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return w == null ? null : w ? 'wide' : 'phone'
}

function Boot() {
  return (
    <div className="tr-boot" aria-busy data-trade-boot>
      <span className="skel block h-[30px] w-[170px] mt-1" />
      <span className="skel block h-[12px] w-[240px] mt-3 opacity-60" />
      <span className="skel block h-[40dvh] w-full mt-4 opacity-[.08]" />
    </div>
  )
}

export function TradeScreen({ home = false }: { home?: boolean }) {
  const h = useHx()
  const { v } = h
  const layout = useLayout()
  const wide = layout === 'wide'
  const [tf, setTf] = useState<Tf>('1h')
  const [closeOpen, setCloseOpen] = useState(false)
  const t = useTicket()
  const machine = useMachineRef()
  // Development only: the machine on window, to play a job by hand while building.
  useEffect(() => {
    if (process.env.NODE_ENV === 'development') (window as unknown as { __machine?: unknown }).__machine = machine
  }, [machine])
  const c = useCoaching()
  // From the landing's Start lesson one (#lesson), or the Desk's Long or Short (#long, #short): the ticket opens on
  // the live chart with that side picked. Nothing is placed.
  useEffect(() => {
    const hash = window.location.hash
    if (hash !== '#lesson' && hash !== '#long' && hash !== '#short') return
    history.replaceState(history.state, '', window.location.pathname + window.location.search)
    t.set({ side: hash === '#short' ? 'short' : 'long' })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // The price this browser sees, every two seconds and on every change, kept for an hour: what a short trade's
  // run-back is drawn from. A price that held still is a reading too.
  const priceNow = useRef(v.price)
  priceNow.current = v.price
  useEffect(() => {
    keepSample(v.marketId, v.price)
  }, [v.price, v.marketId])
  useEffect(() => {
    const id = setInterval(() => keepSample(v.marketId, priceNow.current), 2000)
    return () => clearInterval(id)
  }, [v.marketId])

  const ex = h.example
  const stranger = !ex && !v.preview && !v.loading && (!v.signedIn || v.guest)
  const open = v.positions().filter(p => p.marketId === v.marketId)
  const mine = ex ? null : (open.find(p => p.by === 'you') ?? null)
  // In the example, the trade your agent placed when you said yes: on the chart like a real one, labelled EXAMPLE.
  const ap = h.agentPos
  const exIts = useMemo<Pos | null>(
    () =>
      ex && ap && v.market
        ? { key: `ex-agent:${ap.openedAt}`, by: 'agent', marketId: v.marketId, symbol: v.market.symbol, icon: v.market.icon ?? null, side: ap.side, lev: ap.lev, margin: ap.margin, entry: ap.entry, liq: null, stop: ap.stop, target: ap.target, openedAt: ap.openedAt, real: { mark: null, upnl: null } as unknown as Pos['real'] }
        : null,
    [ex, ap, v.market, v.marketId],
  )
  const its = ex ? exIts : (open.find(p => p.by === 'agent') ?? null)
  const holding: Pos | null = mine ?? its
  const pr = h.proposal
  // A deposit confirmed on Solana that your account doesn't show yet: said over the ticket, counted in seconds.
  const coming = t.connected && !v.funded ? ((v.real.activity ?? []).find(a => a.kind === 'deposit' && a.status === 'pending') ?? null) : null
  const asked = pr != null && !holding && pr.marketId === v.marketId
  const sym = v.market?.symbol ?? 'SOL'
  const levels = useMemo(() => levelsOf(h.read, v.marketId), [h.read, v.marketId])

  // Your marks: hold the chart, let go, Mark it. Saved when you're signed in; on this screen only otherwise.
  const mk = useMarks(v.market?.symbol ?? null, ex || stranger)
  const [marking, setMarking] = useState(false)
  const [pending, setPending] = useState<number | null>(null)
  const [moving, setMoving] = useState<Record<string, number>>({})
  const [asking, setAsking] = useState<string | null>(null)
  // Its answer to the mark you just made, kept in the bar until you touch the chart again.
  const [answer, setAnswer] = useState<string | null>(null)
  const hourly = useCandles(v.marketId, '1h').data
  // How close counts as one level: a third of the market's usual hourly move, between 0.3% and 1.2%.
  const tol = useMemo(() => {
    const cs = (hourly ?? []).slice(-48)
    if (cs.length < 6) return 0.006
    const atr = cs.reduce((a, c) => a + (c.h - c.l) / c.c, 0) / cs.length
    return Math.min(0.012, Math.max(0.003, atr / 3))
  }, [hourly])
  const nearIts = (p: number) => levels.find(l => Math.abs(l.price - p) / p <= tol) ?? null
  const yours = useMemo(() => {
    const out: YourMark[] = mk.marks.map(m => {
      const price = moving[String(m.id)] ?? m.price
      const its = levels.find(l => Math.abs(l.price - price) / price <= tol)
      return { key: String(m.id), price, both: Boolean(its), on: its?.price }
    })
    if (marking && pending != null) out.push({ key: 'pending', price: pending, pending: true })
    return out
  }, [mk.marks, moving, marking, pending, levels, tol])
  /** What your agent makes of a level you marked: its own, or what price did there, in its words. */
  const answerMark = (p: number) => {
    const f = (x: number) => px(x).replace('$', '')
    const its = nearIts(p)
    if (its) return `You marked ${f(p)}. ${f(its.price) === f(p) ? 'I had it too' : `I had ${f(its.price)}`}. One level, both of us.`
    const cs = (hourly ?? []).slice(-120)
    let n = 0
    let last: number | null = null
    let prev = false
    for (const c of cs) {
      const touch = Math.abs(c.h - p) / p <= tol || Math.abs(c.l - p) / p <= tol
      if (touch && !prev) ((n += 1), (last = c.ts))
      prev = touch
    }
    const days = Math.max(1, Math.round(cs.length / 24))
    if (!n || last == null) return `I don’t have ${f(p)}. Price hasn’t turned there in ${days} days. I’ll watch it.`
    const on = new Date(last).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    return `I don’t have ${f(p)}. Price came to it ${n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`}, last on ${on}. I’ll watch it.`
  }
  const markIt = async () => {
    if (pending == null) return
    const p = pending
    try {
      await mk.add(p)
      setPending(null)
      const a = answerMark(p)
      setAnswer(a)
      machine.say(a, 'Notes', `mark:${p.toFixed(6)}`)
    } catch (e) {
      tell(e instanceof Error ? e.message : 'That mark didn’t save. Try again.')
    }
  }
  const funding = v.market ? (v.prices?.[v.market.id]?.funding ?? v.market.funding ?? null) : null
  // ?demo=closed: the ticket's first trade, opened two hours ago on this market's real prices and closed, labelled Example.
  const [exDone, setExDone] = useState(false)
  const exClose = useExampleClose({ on: h.demo === 'closed' && !exDone && !holding && !asked && v.market != null, marketId: v.marketId, symbol: sym, feeRate: feeRate(v.real), funding })
  const closed = exClose ? exClose.closed : !ex && !holding && v.closed && v.closed.marketId === v.marketId ? v.closed : null
  const lesson = exClose ? exClose.lesson : closed ? v.lessonOf(closed) : null

  // The run-back: the closed trade, point by point, from the prices recorded while it was open.
  const runback = useMemo<RunbackView | null>(() => {
    if (!closed) return null
    const openedAt = (lesson?.opened_at ?? closed.openedAt ?? closed.at - 60) * 1000
    const closedAt = (lesson?.closed_at ?? closed.at) * 1000
    const entry = lesson?.entry ?? closed.entry
    const exit = lesson?.exit ?? closed.exit ?? closed.entry
    const how: How = lesson ? (lesson.reason === 'stop' ? 'stop' : lesson.reason === 'target' ? 'target' : lesson.reason === 'liquidated' ? 'liquidated' : 'hand') : closed.how === 'you' ? 'hand' : closed.stop != null && Math.abs(exit - closed.stop) < Math.abs(exit - (closed.target ?? Infinity)) ? 'stop' : 'target'
    const pad = Math.max(60_000, (closedAt - openedAt) * 0.6)
    const samples = exClose ? exClose.samples : samplesBetween(closed.marketId, openedAt - pad, closedAt + 2000)
    const rb = runbackOf({ side: closed.side, entry, exit, openedAt, closedAt, how, samples, fmt: x => px(x).replace('$', '') })
    return { rb, side: closed.side, entry, exit, stop: lesson?.stop ?? closed.stop, openedAt, closedAt, every: exClose ? '5m' : undefined }
  }, [closed?.at, closed?.symbol, lesson?.id, lesson?.exit, exClose?.samples]) // eslint-disable-line react-hooks/exhaustive-deps

  // The open trade, as the machine measures it.
  const armTrade = useMemo<ArmTrade | null>(() => {
    if (!holding) return null
    const size = holding.margin * holding.lev
    const fees = size * feeRate(v.real) * 2
    const stopUsd = holding.stop != null ? Math.max(0, -(livePnl(holding, holding.stop) - fees)) : null
    const targetUsd = holding.target != null ? livePnl(holding, holding.target) - fees : null
    return { key: holding.key, side: holding.side, entry: holding.entry, stop: holding.stop, target: holding.target, stopUsd, targetUsd, size, check: priceChecks.get(holding.marketId) ?? null, agents: holding.by === 'agent' }
  }, [holding?.key, holding?.stop, holding?.target]) // eslint-disable-line react-hooks/exhaustive-deps

  // The ticket is on the page now, on a phone too: while nothing is open, asked or just closed, you are deciding.
  const deciding = !holding && !asked && !closed && !!t.n
  // A closed trade on screen (its result and run-back) puts the ticket away: nothing to measure until the next one.
  const draft: ArmDraft = !holding && !closed && t.n ? { side: t.d.side, stop: t.n.stop, stopUsd: t.n.risk, target: t.n.target, targetUsd: t.n.win, seq: t.dragSeq, lev: t.lev, liq: t.n.liq } : null
  // The ticket remembers: what this order repeats from your own trades, and the course's lesson for it.
  const fmtPx = (x: number) => px(x).replace('$', '')
  const checkDraft = useMemo(
    () => (deciding && t.n && v.price != null ? { symbol: sym, side: t.d.side, lev: t.lev, margin: t.d.amount, size: t.n.size, price: v.price, stop: t.n.stop, stopUsd: t.n.risk, target: t.n.target, fee: t.n.fee, liq: t.n.liq } : null),
    [deciding, sym, t.d.side, t.lev, t.d.amount, t.n?.size, t.n?.stop, t.n?.risk, t.n?.target, t.n?.fee, t.n?.liq, v.price], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const yoursClosed = useMemo(() => (ex ? [] : (v.me?.you.closed ?? [])), [ex, v.me?.you.closed])
  const rem = useRemember({ on: deciding, marketId: v.marketId, draft: checkDraft, levels, closed: yoursClosed, rules: h.rules, fmt: fmtPx })
  const waitNow = () => {
    const c = rem.check
    if (!c) return
    h.waited(c.key, { kind: c.kind, market: sym })
    machine.say(c.rule ? 'Waited. That counts as keeping your rule.' : 'Waited. I’ll count it the day you make it a rule.', 'Notes', `waited:${c.kind}`)
  }
  const watchNow = (id: number) => h.setReplay({ kind: 'trade', id, fresh: false })

  const traceKey = closed ? `${closed.symbol}:${closed.at}` : null
  const arm = useArm({
    machine,
    marketId: v.marketId,
    symbol: sym,
    tf,
    levels,
    days: h.read?.days ?? null,
    price: v.price,
    funding,
    fmt: x => px(x).replace('$', ''),
    trade: armTrade,
    draft,
    trace: runback && traceKey ? { key: traceKey, line: runback.rb.line } : null,
    ask: asked && pr ? { key: `${pr.id}:${pr.marginUsd}:${pr.leverage}`, stop: pr.stop, target: pr.target, worstUsd: pr.worstUsd, bestUsd: pr.bestUsd, why: pr.why } : null,
    marks: stranger ? null : { you: h.ready.you, calls: h.ready.calls, yes: h.ready.yes },
    lead: rem.lead,
  })
  // Where your leverage closes you out: while you decide (once your agent has measured it), and while your trade is open.
  const liq: LiqMark | null = deciding && t.n
    ? arm.liqReady
      ? { price: t.n.liq, lev: t.lev, side: t.d.side, dist: t.n.liqDist }
      : null
    : holding && holding.liq != null && v.price != null && !closed
      ? { price: holding.liq, lev: holding.lev, side: holding.side, dist: Math.abs(v.price - holding.liq) / v.price }
      : null

  // What the chart draws besides the candles: your draft's stop and take profit while you write it, or the open trade's lines.
  const lines: ChartLine[] = useMemo(() => {
    const out: ChartLine[] = []
    if (holding) {
      out.push({ k: 'entry', price: holding.entry, label: `In ${px(holding.entry).replace('$', '')}` })
      const agents = holding.by === 'agent'
      if (holding.stop != null && armTrade?.stopUsd != null) out.push({ k: 'stop', price: holding.stop, label: `${agents ? 'Its stop' : 'Stop'} ${signed(-armTrade.stopUsd)}` })
      if (holding.target != null && armTrade?.targetUsd != null) out.push({ k: 'target', price: holding.target, label: `${agents ? 'Its take profit' : 'Take profit'} ${signed(armTrade.targetUsd)}${!agents && levels.some(l => Math.abs(l.price - holding.target!) / holding.target! < 0.0004) ? ' · its level' : ''}` })
    } else if (asked && pr) {
      // What it asks you to take, drawn before you answer: its stop and its target, in dollars, fees in.
      out.push({ k: 'stop', price: pr.stop, label: `Its stop ${signed(-pr.worstUsd)}` })
      if (pr.target != null && pr.bestUsd != null) out.push({ k: 'target', price: pr.target, label: `Its target ${signed(pr.bestUsd)}` })
    } else if (t.n && !asked && !closed) {
      out.push({ k: 'stop', price: t.n.stop, label: `Stop ${signed(-t.n.risk)}`, drag: true })
      if (t.n.target != null && t.n.win != null) out.push({ k: 'target', price: t.n.target, label: `Take profit ${signed(t.n.win)}${t.offer?.on ? ' · its level' : ''}`, drag: true })
    }
    return out
  }, [holding?.key, holding?.stop, holding?.target, holding?.entry, armTrade, t.n, t.offer?.on, asked, pr, closed, levels])

  const onDrag = useCallback((k: 'stop' | 'target' | 'entry', p: number) => (k === 'stop' ? t.dragStop(p) : k === 'target' ? t.dragTarget(p) : undefined), [t])
  const replayId = exClose ? null : (lesson?.id ?? null)
  const next = () => {
    if (exClose) setExDone(true)
    else v.setClosed(null)
    machine.reset()
  }

  const chart = (
    <NChart
      eye={asked ? 'asking' : undefined}
      marketId={v.marketId}
      tf={tf}
      live={v.price}
      levels={levels}
      machine={machine}
      lines={lines}
      you={holding ? { price: holding.entry, ts: holding.openedAt ? holding.openedAt * 1000 : null } : null}
      runback={runback}
      onDrag={onDrag}
      onDragEnd={t.dragEnd}
      fmt={x => px(x).replace('$', '')}
      marks={stranger ? null : { you: h.ready.you, calls: h.ready.calls, yes: h.ready.yes }}
      liq={liq}
      bare
      yours={yours}
      marking={marking && !runback}
      onPend={p => (setAsking(null), setAnswer(null), setPending(p))}
      onMoveMark={(k, p) => setMoving(m => ({ ...m, [k]: p }))}
      onMoveMarkEnd={k => {
        const p = moving[k]
        if (p == null) return
        mk.move(Number(k), p)
          .then(() => {
            const a = answerMark(p)
            setAnswer(a)
            machine.say(a, 'Notes', `mark:${p.toFixed(6)}`)
          })
          .catch(e => tell(e instanceof Error ? e.message : 'That mark didn’t move. Try again.'))
          .finally(() => setMoving(m => {
            const { [k]: _gone, ...rest } = m // eslint-disable-line @typescript-eslint/no-unused-vars
            return rest
          }))
      }}
      onTapMark={k => (setPending(null), setAsking(k))}
      className="h-full"
    />
  )
  const tfRow = (
    <div className="flex items-center justify-between gap-2 h-10" data-tf-row>
      {runback ? (
        <span className="text-[12.5px] font-medium truncate min-w-0" style={{ color: 'var(--ink-3)' }} data-runback-src>
          {runback.every === '5m' ? `${sym}’s real prices, every 5 minutes` : 'Prices as this page saw them, every 2 s'}
        </span>
      ) : (
        <div className="k-tf -ml-1" role="group" aria-label="Candle size">
          {TFS.map(x => (
            <button key={x} type="button" onClick={() => setTf(x)} aria-pressed={tf === x} className="press k-num">
              {TF_LABEL[x]}
            </button>
          ))}
        </div>
      )}
      <span className="flex items-center gap-1 shrink-0">
        {runback ? (
          <span className="flex items-center gap-1.5 text-[12.5px] font-semibold whitespace-nowrap" style={{ color: 'var(--agent)' }}>
            <svg width="16" height="8" aria-hidden>
              <line x1="1" x2="15" y1="4" y2="4" stroke="var(--agent)" strokeWidth="1.5" strokeLinecap="round" />
              <circle cx="8" cy="4" r="2.6" fill="var(--paper)" stroke="var(--agent)" strokeWidth="1.4" />
            </svg>
            Its trace
          </span>
        ) : (
          <>
            <LevelsToggle />
            <button type="button" className="k-chip press" aria-pressed={marking} onClick={() => (setMarking(!marking), setPending(null), setAsking(null), setAnswer(null))} data-mark-toggle>
              <i className="k-you" />
              <span>
                Mark<span className="max-lg:hidden"> a level</span>
              </span>
            </button>
          </>
        )}
        {!runback && <CandleToggle />}
      </span>
    </div>
  )
  const strip = <NowLine machine={machine} onOpen={() => h.go('agent')} />
  // Marking: the mark you are placing, Mark it or Cancel; a mark you tapped, Remove or Keep.
  const asked2 = asking != null ? yours.find(y => y.key === asking) ?? null : null
  const markBar = asked2 ? (
    <div className="k-next" data-mark-ask>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold k-num">Your mark at {px(asked2.price)}</p>
        <p className="k-small">Remove it from the chart? Trades you took keep it in their record.</p>
      </div>
      <button type="button" className="k-btn sm q" onClick={() => setAsking(null)}>
        Keep
      </button>
      <button
        type="button"
        className="k-btn sm"
        onClick={() => {
          const k = asked2.key
          setAsking(null)
          setAnswer(null)
          mk.remove(Number(k)).catch(e => tell(e instanceof Error ? e.message : 'That mark is still there. Try again.'))
        }}
        data-mark-remove
      >
        Remove
      </button>
    </div>
  ) : marking && !runback && answer != null && pending == null ? (
    <div className="k-next" data-mark-answer>
      <i className="k-its self-start mt-[5px]" />
      <div className="min-w-0 flex-1">
        <p className="text-[14px] leading-[19px] k-num">{answer}</p>
        <p className="k-small mt-0.5">Tap a mark to remove it, or touch the chart for another.</p>
      </div>
      <button type="button" className="k-btn sm q" onClick={() => (setAnswer(null), setMarking(false))}>
        Done
      </button>
    </div>
  ) : marking && !runback ? (
    <div className="k-next" data-mark-bar>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold k-num">{pending != null ? `Mark ${px(pending)}` : 'Touch the chart where price turned.'}</p>
        <p className="k-small">{pending != null ? 'Drag to adjust it.' : mk.saved ? 'Your marks are saved, and every trade records the ones near it.' : stranger ? 'On this screen only until you connect.' : 'An example: kept on this screen only.'}</p>
      </div>
      <button type="button" className="k-btn sm q" onClick={() => (pending != null ? setPending(null) : setMarking(false))}>
        {pending != null ? 'Cancel' : 'Done'}
      </button>
      {pending != null && (
        <button type="button" className="k-btn sm" disabled={mk.busy} onClick={markIt} data-mark-it>
          Mark it
        </button>
      )}
    </div>
  ) : null
  // Its answer stands in for the now line while it shows: the same voice, said once.
  const answering = marking && !runback && answer != null && pending == null && asking == null
  // What your own levels have done for you, once two trades of yours were taken at them.
  const ownF = mk.marks.length ? ([...(h.learned?.best ?? []), ...(h.learned?.mistakes ?? [])].find(f => f.key === 'own-levels') ?? null) : null
  const finding = ownF ? (
    <div className="k-rec" data-own-levels>
      <span className="t">yours</span>
      <span className="w">
        <i className="k-you" />
      </span>
      <span className="x">
        <b>{ownF.title}.</b>
        <span className="why">{ownF.detail}</span>
      </span>
      <span className="v" style={{ color: tone(ownF.impact) }}>
        {signed(ownF.impact)}
      </span>
    </div>
  ) : null

  const panel = asked ? (
    <div className="min-w-0 rounded-[20px] p-4" style={{ background: 'var(--panel)' }} data-asked>
      <ProposalCard p={pr} c={c} actions={false} />
      <ProposalActions p={pr} c={c} className="mt-3" />
    </div>
  ) : holding ? (
    <PositionCard p={holding} onClose={() => (holding.key.startsWith('ex-') ? tell('This one is an example. A real trade closes from here.') : setCloseOpen(true))} />
  ) : closed ? (
    <ResultCard c={closed} lesson={lesson} onNext={next} onReplay={replayId != null ? () => h.setReplay({ kind: 'trade', id: replayId, fresh: false }) : null} onRule={() => machine.say('Written into the playbook. I’ll hold us both to it.', 'Notes', 'rule-made')} example={exClose != null} />
  ) : (
    <>
      {coming && <OnItsWay amount={coming.amount} at={coming.at} />}
      <RememberRow check={rem.check} machine={machine} onWatch={watchNow} onWait={waitNow} className="mb-2.5" withLine={wide} />
      <Ticket t={t} wide={wide} />
    </>
  )

  if (layout == null) return <Boot />

  if (wide)
    return (
      <div className="tr-wide" data-trade-screen>
        <aside className="tr-list min-w-0" data-area="list">
          <MarketPane />
        </aside>
        <section className="tr-center min-w-0">
          <div className="px-1">{tfRow}</div>
          <div className="tr-chart-box">{chart}</div>
          {markBar && <div className="-mx-1 mt-1" style={{ borderTop: '1px solid var(--line)' }}>{markBar}</div>}
          {(!answering || finding) && (
            <div className={cx('-mx-1 k-strip', !markBar && 'mt-1')} style={{ borderTop: markBar ? undefined : '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
              {!answering && strip}
              {finding}
            </div>
          )}
          <BelowChart holding={holding} />
        </section>
        <aside className="tr-side min-w-0">
          <div className="min-w-0">{panel}</div>
          <div className="mt-6 pt-5" style={{ borderTop: '1px solid var(--line)' }}>
            <ArmLog machine={machine} />
          </div>
        </aside>
        <CloseSheet p={holding} open={closeOpen} onDone={() => setCloseOpen(false)} onCancel={() => setCloseOpen(false)} />
      </div>
    )

  return (
    <div className="tr-phone" data-trade-screen data-open={holding ? '1' : undefined} data-closed={closed ? '1' : undefined}>
      {tfRow}
      <div className={cx('tr-chart-box', (holding || closed) && 'tr-chart-short', home && !holding && !closed && 'tr-chart-home')}>{chart}</div>
      {markBar && <div className="-mx-4" style={{ borderTop: '1px solid var(--line)' }}>{markBar}</div>}
      {(!answering || finding) && (
        <div className="-mx-4 k-strip" style={{ borderTop: markBar ? undefined : '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
          {!answering && strip}
          {finding}
        </div>
      )}
      <div className="pt-3 pb-4">{panel}</div>
      <CloseSheet p={holding} open={closeOpen} onDone={() => setCloseOpen(false)} onCancel={() => setCloseOpen(false)} />
    </div>
  )
}

/** A deposit confirmed on Solana that your account doesn't show yet: counted, never a blank. */
function OnItsWay({ amount, at }: { amount: number; at: number }) {
  const now = useNow()
  // useNow ticks in seconds, like the activity's own time.
  const secs = Math.max(0, now - at)
  return (
    <div className="rounded-[6px] px-3.5 py-3 mb-3" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-on-its-way>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[15px] font-semibold num">Your {usd(amount)} is on its way</span>
        <span className="num text-[14px]" style={{ color: 'var(--ink-3)' }}>
          {secs < 120 ? `${secs}s` : `${Math.floor(secs / 60)}m`}
        </span>
      </div>
      <p className="mt-1 text-[13.5px] leading-snug" style={{ color: 'var(--ink-2)' }}>
        Confirmed on Solana. You can place a trade the moment your account shows it, usually within a minute.
      </p>
    </div>
  )
}

/** Under the chart on a desktop: your open trades and its calls, as a venue lists them. */
function BelowChart({ holding }: { holding: Pos | null }) {
  const h = useHx()
  const { v } = h
  const [tab, setTab] = useState<'positions' | 'calls' | 'history'>('positions')
  const all = v.positions()
  const calls = h.example ? [] : (v.me?.agent.open ?? [])
  const hist = h.example ? [] : (v.me?.you.closed ?? []).slice(0, 6)
  void holding
  const head = 'text-[11.5px] font-medium text-left py-2'
  return (
    <div className="mt-4 min-w-0" data-below>
      <div className="flex items-center gap-5" role="tablist">
        {(
          [
            ['positions', `Positions${all.length ? ` ${all.length}` : ''}`],
            ['calls', `Its calls${calls.length ? ` ${calls.length} open` : ''}`],
            ['history', 'History'],
          ] as const
        ).map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className="press relative h-10 text-[14px]" style={{ color: tab === k ? 'var(--ink)' : 'var(--ink-3)', fontWeight: tab === k ? 700 : 500 }}>
            {label}
            {tab === k && <span className="absolute left-0 right-0 bottom-1 h-[2px] rounded-full" style={{ background: 'var(--ink)' }} />}
          </button>
        ))}
        <button onClick={() => h.go('replays')} className="press h-10 text-[14px] font-medium" style={{ color: 'var(--ink-3)' }}>
          Learn
        </button>
      </div>
      <div style={{ borderTop: '1px solid var(--line)' }}>
        <table className="w-full num">
          <thead>
            <tr style={{ color: 'var(--ink-3)' }}>
              <th className={head}>Trade</th>
              <th className={head}>Size</th>
              <th className={head}>Entry</th>
              <th className={head}>{tab === 'history' ? 'Exit' : 'Mark'}</th>
              <th className={head}>{tab === 'history' ? 'Result' : 'Result now'}</th>
              <th className={head}>Stop</th>
              <th className={head}>Take profit</th>
            </tr>
          </thead>
          <tbody className="text-[13.5px]">
            {tab === 'positions' &&
              (all.length ? (
                all.map(p => {
                  const pnl = pnlNow(v, p)
                  return (
                    <tr key={p.key} style={{ borderTop: '1px solid var(--line-2)' }}>
                      <td className="py-2.5 font-semibold">
                        <span className="flex items-center gap-2">
                          {p.by === 'agent' ? <Ring size={10} /> : <Dot size={8} />}
                          {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} {p.lev}× <span className="font-normal" style={{ color: 'var(--ink-3)' }}>{p.by === 'agent' ? 'its trade' : 'you'}</span>
                        </span>
                      </td>
                      <td>{usd(p.margin * p.lev)}</td>
                      <td>{px(p.entry)}</td>
                      <td>{p.real.mark != null ? px(p.real.mark) : '…'}</td>
                      <td className="font-semibold" style={{ color: tone(pnl) }}>
                        {fine(pnl)}
                      </td>
                      <td style={{ color: 'var(--down)' }}>{p.stop != null ? px(p.stop) : 'none'}</td>
                      <td style={{ color: p.target != null ? 'var(--up)' : 'var(--ink-3)' }}>{p.target != null ? px(p.target) : 'none'}</td>
                    </tr>
                  )
                })
              ) : (
                <Empty>No open trades. Your next one shows here, with its stop.</Empty>
              ))}
            {tab === 'calls' &&
              (calls.length ? (
                calls.map(p => (
                  <tr key={p.id} style={{ borderTop: '1px solid var(--line-2)' }}>
                    <td className="py-2.5 font-semibold">
                      <span className="flex items-center gap-2">
                        <Ring size={10} /> {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} {p.leverage}× <span className="cap text-[10.5px] px-1.5 py-[1px] rounded-[4px]" style={{ border: '1px solid var(--line)', color: 'var(--ink-3)' }}>No money</span>
                      </span>
                    </td>
                    <td>{usd(p.size)}</td>
                    <td>{px(p.entry)}</td>
                    {verdictOf(p.context) == null ? (
                      // You judge a call before you see how it goes: the mark and the result wait for your answer.
                      <td colSpan={2}>
                        <button type="button" onClick={() => h.go('agent')} className="press font-semibold underline underline-offset-4" data-judge-call={p.id}>
                          Judge it first
                        </button>
                      </td>
                    ) : (
                      <>
                        <td>{p.mark != null ? px(p.mark) : '…'}</td>
                        <td className="font-semibold" style={{ color: tone(p.upnl ?? 0) }}>
                          {signed(p.upnl ?? 0)}
                        </td>
                      </>
                    )}
                    <td style={{ color: 'var(--down)' }}>{p.stop != null ? px(p.stop) : 'none'}</td>
                    <td style={{ color: p.target != null ? 'var(--up)' : 'var(--ink-3)' }}>{p.target != null ? px(p.target) : 'none'}</td>
                  </tr>
                ))
              ) : (
                <Empty>{h.ready.step === 0 ? 'Its calls start after it writes your strategy, from your 5 trades. No money on them.' : 'No call open. It makes one when your strategy fits.'}</Empty>
              ))}
            {tab === 'history' &&
              (hist.length ? (
                hist.map(p => (
                  <tr key={p.id} style={{ borderTop: '1px solid var(--line-2)' }} className="cursor-pointer" onClick={() => h.setReplay({ kind: 'trade', id: p.id })}>
                    <td className="py-2.5 font-semibold">
                      <span className="flex items-center gap-2">
                        <Dot size={8} /> {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} {p.leverage}×
                      </span>
                    </td>
                    <td>{usd(p.size)}</td>
                    <td>{px(p.entry)}</td>
                    <td>{p.exit != null ? px(p.exit) : '…'}</td>
                    <td className="font-semibold" style={{ color: tone(p.pnl ?? 0) }}>
                      {signed(p.pnl ?? 0)}
                    </td>
                    <td style={{ color: 'var(--down)' }}>{p.stop != null ? px(p.stop) : 'none'}</td>
                    <td style={{ color: p.target != null ? 'var(--up)' : 'var(--ink-3)' }}>{p.target != null ? px(p.target) : 'none'}</td>
                  </tr>
                ))
              ) : (
                <Empty>Your closed trades show here. Each opens in What if.</Empty>
              ))}
          </tbody>
        </table>
      </div>
      {h.example && <Ex className="mt-2" />}
    </div>
  )
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <tr>
      <td colSpan={7} className="py-4 text-[13.5px]" style={{ color: 'var(--ink-3)' }}>
        {children}
      </td>
    </tr>
  )
}


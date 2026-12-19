'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Tf } from '@/lib/markets/types'
import { grossPnl } from '@/lib/practice/math'
import type { PositionView } from '@/lib/views'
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
import { levelsOf, type ChartLine, type LiqMark, type RunbackView } from './TradeChart'
import { CandleToggle, LevelsToggle, NChart, type ChartPoint, type StartPic, type YourMark } from './NChart'
import { useArm, useMachineRef, type ArmDraft, type ArmTrade } from './useArm'
import { useTicket } from './useTicket'
import { lineAt, useMarks, type MarkKind, type MarkMove } from '@/lib/client/marks'
import { useCandles } from '@/components/venue/Chart'
import { useExampleClose } from './useExampleClose'
import { Ticket } from '../desk/Ticket'
import { useRemember } from './useRemember'
import { RememberRow } from './Remember'
import { CloseSheet, fine, livePnl, pnlNow, PositionCard, PracticeCard, ResultCard } from './Cards'
import { ArmLog, NowLine } from './Strip'
import { StartHere } from './StartHere'
import { zoneHalfOf } from '@/lib/agent/style'
import { heldOf, heldWords, levelBand, lineBand, times, touchTol, zoneBand } from '@/lib/agent/held'

/**
 * The trade screen. On a phone: the market and its price in the top bar, the candle sizes and Its levels, one
 * chart with your agent's levels and its reading ring on the last candle, its line about this entry, and one
 * panel that changes job (the ticket, then your open trade, then its result). On a desktop the same parts with
 * room: the market list, the chart, the ticket column with how the market moves, and what your agent is doing.
 */

const TFS: Tf[] = ['15m', '1h', '4h', '1d']
const TF_LABEL: Record<string, string> = { '15m': '15m', '1h': '1h', '4h': '4h', '1d': '1D' }

/** Phone or desktop, known only in the browser: until then the screen waits as a skeleton, never the wrong layout. */
/** What you are marking, before it's saved. */
type Pend = { kind: MarkKind; price: number; price2: number | null; t1: number | null; t2: number | null }
const TOOLS: { k: MarkKind; label: string }[] = [
  { k: 'level', label: 'Level' },
  { k: 'zone', label: 'Zone' },
  { k: 'trend', label: 'Line' },
  { k: 'note', label: 'Note' },
]
const TOOL_HINT: Record<MarkKind, string> = {
  level: 'Touch where price turned.',
  zone: 'Drag across the band price turned in.',
  trend: 'Touch one turn, then the next.',
  note: 'Touch the candle your note is about.',
}
/** "Mark $57.62", "Zone $57.40–$58.20", "Line from $56.10 to $57.30". */
function pendWords(m: Pend): string {
  if (m.kind === 'zone' && m.price2 != null) return `Zone ${px(Math.min(m.price, m.price2))}–${px(Math.max(m.price, m.price2))}`
  if (m.kind === 'trend') return m.t2 == null || m.price2 == null ? 'Now touch the next turn.' : `Line from ${px(m.t1! <= m.t2 ? m.price : m.price2)} to ${px(m.t1! <= m.t2 ? m.price2 : m.price)}`
  return `Mark ${px(m.price)}`
}
/** A mark you tapped, named: "Your mark at $57.62", "Your zone …", "Your line, at $57.30 now", or the note. */
function markWords(m: YourMark): string {
  if (m.kind === 'zone' && m.price2 != null) return `Your zone ${px(Math.min(m.price, m.price2))}–${px(Math.max(m.price, m.price2))}`
  if (m.kind === 'trend') {
    const now = lineAt(m, Date.now() / 1000)
    return now != null ? `Your line, at ${px(now)} now` : 'Your line'
  }
  if (m.kind === 'note') return `“${m.text ?? ''}”`
  return `Your mark at ${px(m.price)}`
}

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
  // One of its practice trades, opened from the list under the chart: drawn on its market's chart beside yours.
  const [seeIts, setSeeIts] = useState<number | null>(null)
  const seen = seeIts != null && !ex ? ((v.me?.agent.open ?? []).find(p => p.id === seeIts) ?? null) : null
  const seenHere = seen && seen.market_id === v.marketId ? seen : null
  useEffect(() => {
    if (seen && seen.market_id !== v.marketId) setSeeIts(null)
  }, [v.marketId]) // eslint-disable-line react-hooks/exhaustive-deps
  const pr = h.proposal
  // A deposit confirmed on Solana that your account doesn't show yet: said over the ticket, counted in seconds.
  const coming = t.connected && !v.funded ? ((v.real.activity ?? []).find(a => a.kind === 'deposit' && a.status === 'pending') ?? null) : null
  const asked = pr != null && !holding && pr.marketId === v.marketId
  const sym = v.market?.symbol ?? 'SOL'
  // Drawn like yours: zones your width when zones are how you analyse (lib/agent/style.ts).
  const zoneHalf = h.example ? null : zoneHalfOf(v.me?.agent.style)
  const levels = useMemo(() => levelsOf(h.read, v.marketId, zoneHalf), [h.read, v.marketId, zoneHalf])

  // Your marks: pick a level, a zone, a line or a note, touch the chart, Mark it. Saved when you're signed in; on
  // this screen only otherwise.
  const mk = useMarks(v.market?.symbol ?? null, ex || stranger)
  const [marking, setMarking] = useState(false)
  // Start here (/trade?start): its lesson card stands in for the now line, on this chart and this ticket.
  const [startOpen, setStartOpen] = useState(false)
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('start')) setStartOpen(true)
  }, [])
  const leaveStart = useCallback(() => {
    setStartOpen(false)
    const u = new URL(window.location.href)
    u.searchParams.delete('start')
    window.history.replaceState(null, '', u)
  }, [])
  const [tool, setTool] = useState<MarkKind>('level')
  // Start here's picture of its step, on the chart while the lesson is open.
  const [pic, setPic] = useState<StartPic | null>(null)
  const [pending, setPending] = useState<Pend | null>(null)
  const [note, setNote] = useState('')
  const [moving, setMoving] = useState<Record<string, MarkMove>>({})
  const [asking, setAsking] = useState<string | null>(null)
  // Its answer to the mark you just made, kept in the bar until you touch the chart again.
  const [answer, setAnswer] = useState<string | null>(null)
  const hourly = useCandles(v.marketId, '1h').data
  // How close counts as one level: a third of the market's usual hourly move, between 0.3% and 1.2%.
  const tol = useMemo(() => touchTol(hourly ?? []), [hourly])
  const nearIts = (p: number) => levels.find(l => Math.abs(l.price - p) / p <= tol) ?? null
  const yours = useMemo(() => {
    const out: YourMark[] = mk.marks.map(m0 => {
      const m = { ...m0, ...moving[String(m0.id)] }
      const kind = m.kind ?? 'level'
      const its = kind === 'level' ? levels.find(l => Math.abs(l.price - m.price) / m.price <= tol) : undefined
      return { key: String(m.id), kind, price: m.price, price2: m.price2, t1: m.t1, t2: m.t2, text: m.text, both: Boolean(its), on: its?.price }
    })
    if (marking && pending) out.push({ key: 'pending', ...pending, text: pending.kind === 'note' ? note : null, pending: true })
    return out
  }, [mk.marks, moving, marking, pending, levels, tol, note])
  // Where a touch puts what you are marking. A zone: a tap is a band a little either side, a drag sets its edges.
  // A line: press on one turn and drag to the next, or touch one and then the other. Lines and notes take the wick
  // a touch is on.
  const onPend = (at: ChartPoint, phase: 'down' | 'move', from: ChartPoint) => {
    setAsking(null)
    setAnswer(null)
    const snap = (q: ChartPoint) => q.wick ?? q.price
    setPending(cur => {
      if (tool === 'level') return { kind: 'level', price: at.price, price2: null, t1: null, t2: null }
      if (tool === 'note') return { kind: 'note', price: snap(at), price2: null, t1: at.t, t2: null }
      if (tool === 'zone') {
        if (phase === 'down') return { kind: 'zone', price: at.price * (1 - tol / 2), price2: at.price * (1 + tol / 2), t1: null, t2: null }
        if (Math.abs(at.price - from.price) / from.price < tol / 4) return cur
        return { kind: 'zone', price: from.price, price2: at.price, t1: null, t2: null }
      }
      if (phase === 'down') {
        if (cur?.kind === 'trend' && cur.t1 != null && (cur.t2 == null || cur.t2 === cur.t1)) return at.t != null && at.t !== cur.t1 ? { ...cur, price2: snap(at), t2: at.t } : cur
        return { kind: 'trend', price: snap(at), price2: null, t1: at.t, t2: null }
      }
      if (!cur || cur.kind !== 'trend' || cur.t1 == null) return cur
      return at.t != null && at.t !== cur.t1 ? { ...cur, price2: snap(at), t2: at.t } : { ...cur, price2: null, t2: null }
    })
  }
  const pendReady = (m: Pend | null): boolean =>
    !m
      ? false
      : m.kind === 'zone'
        ? m.price2 != null && Math.abs(m.price2 - m.price) / Math.min(m.price, m.price2) >= 0.0005
        : m.kind === 'trend'
          ? m.t1 != null && m.t2 != null && m.price2 != null && m.t1 !== m.t2
          : m.kind === 'note'
            ? m.t1 != null && note.trim().length > 0
            : true
  /**
   * What your agent makes of a level you marked: its own, or what price did there on the chart, in its words. Each
   * time price came to it, it turned or went through (lib/agent/held.ts): the lesson of whether a level holds.
   */
  const answerMark = (p: number) => {
    const f = (x: number) => px(x).replace('$', '')
    const its = nearIts(p)
    if (its) return `You marked ${f(p)}. ${f(its.price) === f(p) ? 'I had it too' : `I had ${f(its.price)}`}. One level, both of us.`
    const cs = (hourly ?? []).slice(-120)
    const days = Math.max(1, Math.round(cs.length / 24))
    const h = heldOf(cs, levelBand(p, tol), { away: tol })
    if (!h.came) return `I don’t have ${f(p)}. Price hasn’t come to it in ${days} days. I’ll watch it.`
    const w = heldWords(h)
    return `I don’t have ${f(p)}. Price came to it ${times(h.came)} in ${days} days${w ? `: ${w}` : ''}. I’ll watch it.`
  }
  /** What it makes of a zone, a line or a note you drew: what price did there, in its words. */
  const answerFor = (m: Pend & { text?: string | null }): string => {
    if (m.kind === 'level') return answerMark(m.price)
    const f = (x: number) => px(x).replace('$', '')
    const cs = (hourly ?? []).slice(-120)
    const days = Math.max(1, Math.round(cs.length / 24))
    const day = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    if (m.kind === 'zone' && m.price2 != null) {
      const lo = Math.min(m.price, m.price2)
      const hi = Math.max(m.price, m.price2)
      const its = levels.find(l => l.price >= lo * (1 - tol / 2) && l.price <= hi * (1 + tol / 2))
      if (its) return `Your zone ${f(lo)}–${f(hi)} holds my level at ${f(its.price)}. One place, both of us.`
      const h = heldOf(cs, zoneBand(lo, hi), { away: tol })
      if (!h.came) return `Price hasn’t been in ${f(lo)}–${f(hi)} in ${days} days. I’ll watch it.`
      const w = heldWords(h)
      return `Price came into ${f(lo)}–${f(hi)} ${times(h.came)} in ${days} days${w ? `: ${w}` : ''}. I’ll watch it.`
    }
    if (m.kind === 'trend' && m.t1 != null && m.t2 != null && m.price2 != null) {
      const first = Math.min(m.t1, m.t2)
      const since = cs.length && first * 1000 >= cs[0].ts
      const h = heldOf(cs, lineBand(sec => lineAt(m, sec), first, tol), { away: tol })
      const now = lineAt(m, Date.now() / 1000)
      const at = now != null ? ` Your line is at ${f(now)}${h.now ? '' : ' now'}.` : ''
      const when = since ? 'since its first point' : `in ${days} days`
      const w = heldWords(h)
      return h.came ? `Price came to your line ${times(h.came)} ${when}${w ? `: ${w}` : ''}.${at} I’ll watch it.` : `Price hasn’t come to your line ${when}.${at} I’ll watch it.`
    }
    if (m.kind === 'note' && m.t1 != null) {
      const d = new Date(m.t1 * 1000)
      const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
      return `Noted, on the ${d.toDateString() === new Date().toDateString() ? time : `${day(d.getTime())} ${time}`} candle.`
    }
    return 'Noted.'
  }
  const markIt = async () => {
    const pd = pending
    if (!pd || !pendReady(pd)) return
    try {
      await mk.add({ kind: pd.kind, price: pd.price, price2: pd.price2, t1: pd.t1, t2: pd.t2, text: pd.kind === 'note' ? note : null })
      setPending(null)
      setNote('')
      const a = answerFor(pd)
      setAnswer(a)
      machine.say(a, 'Notes', `mark:${pd.kind}:${pd.price.toFixed(6)}`)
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
  const deciding = !holding && !asked && !closed && !seenHere && !!t.n
  // A closed trade on screen (its result and run-back) puts the ticket away: nothing to measure until the next one.
  // While its practice trade shows, your ticket is put away: your agent doesn't measure what you can't see.
  const draft: ArmDraft = !holding && !closed && !seenHere && t.n ? { side: t.d.side, stop: t.n.stop, stopUsd: t.n.risk, target: t.n.target, targetUsd: t.n.win, seq: t.dragSeq, lev: t.lev, liq: t.n.liq } : null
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
    marks: stranger ? null : { you: Math.min(5, h.readiness?.yours ?? 0), practice: h.readiness?.practice.n ?? 0 },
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
    } else if (t.n && !asked && !closed && !seenHere) {
      out.push({ k: 'stop', price: t.n.stop, label: `Stop ${signed(-t.n.risk)}`, drag: true })
      if (t.n.target != null && t.n.win != null) out.push({ k: 'target', price: t.n.target, label: `Take profit ${signed(t.n.win)}${t.offer?.on ? ' · its level' : ''}`, drag: true })
    }
    if (seenHere) {
      // Its practice trade, in its colour, with what it makes or loses at each line (practice money, as in the list).
      const at = (x: number) => grossPnl(seenHere.side, seenHere.qty, seenHere.entry, x) - seenHere.funding
      out.push({ k: 'entry', price: seenHere.entry, label: `Its practice in ${px(seenHere.entry).replace('$', '')}`, its: true })
      if (seenHere.stop != null) out.push({ k: 'stop', price: seenHere.stop, label: `Its stop ${signed(at(seenHere.stop))}`, its: true })
      if (seenHere.target != null) out.push({ k: 'target', price: seenHere.target, label: `Its take profit ${signed(at(seenHere.target))}`, its: true })
    }
    return out
  }, [holding?.key, holding?.stop, holding?.target, holding?.entry, armTrade, t.n, t.offer?.on, asked, pr, closed, levels, seenHere?.id, seenHere?.stop, seenHere?.target, seenHere?.funding])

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
      marks={stranger ? null : { you: Math.min(5, h.readiness?.yours ?? 0), practice: h.readiness?.practice.n ?? 0 }}
      liq={pic?.k === 'bands' && pic.liq ? pic.liq : liq}
      pic={pic}
      bare
      yours={yours}
      marking={marking && !runback}
      onPend={onPend}
      onMoveMark={(k, part, at) =>
        setMoving(m => {
          const cur = { ...mk.marks.find(x => String(x.id) === k), ...m[k] }
          const snap = at.wick ?? at.price
          // A line's two points stay on different candles.
          const patch: MarkMove =
            part === 'hi'
              ? { price2: at.price }
              : part === 'a'
                ? { price: snap, ...(at.t != null && at.t !== cur.t2 ? { t1: at.t } : {}) }
                : part === 'b'
                  ? { price2: snap, ...(at.t != null && at.t !== cur.t1 ? { t2: at.t } : {}) }
                  : part === 'n'
                    ? { price: snap, ...(at.t != null ? { t1: at.t } : {}) }
                    : { price: at.price }
          return { ...m, [k]: { ...m[k], ...patch } }
        })
      }
      onMoveMarkEnd={k => {
        const p = moving[k]
        const cur = mk.marks.find(x => String(x.id) === k)
        if (p == null || !cur) return
        mk.move(Number(k), p)
          .then(() => {
            const a = answerFor({ ...cur, ...p })
            setAnswer(a)
            machine.say(a, 'Notes', `mark:${cur.kind}:${(p.price ?? cur.price).toFixed(6)}`)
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
            <LevelsToggle zones={zoneHalf != null} />
            <button type="button" className="k-chip press" aria-pressed={marking} onClick={() => (setMarking(!marking), setPending(null), setNote(''), setAsking(null), setAnswer(null))} data-mark-toggle>
              <i className="k-you" />
              <span>
                Mark<span className="max-lg:hidden"> the chart</span>
              </span>
            </button>
          </>
        )}
        {!runback && <CandleToggle />}
      </span>
    </div>
  )
  const lessonOn = startOpen && !holding && !closed
  const strip = lessonOn ? (
    <StartHere t={t} hourly={hourly} marks={mk.marks} onPic={setPic} onMark={k => (setMarking(true), setTool(k), setPending(null), setNote(''), setAsking(null), setAnswer(null))} onMarkEnd={() => (setPending(null), setNote(''), setMarking(false))} onLeave={leaveStart} />
  ) : (
    <NowLine machine={machine} onOpen={() => h.go('agent')} />
  )
  // Marking: the mark you are placing, Mark it or Cancel; a mark you tapped, Remove or Keep.
  const asked2 = asking != null ? yours.find(y => y.key === asking) ?? null : null
  const markBar = asked2 ? (
    <div className="k-next" data-mark-ask>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold k-num truncate">{markWords(asked2)}</p>
        <p className="k-small">{asked2.kind === 'note' ? 'Remove this note from the chart?' : 'Remove it from the chart? Trades you took keep it in their record.'}</p>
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
  ) : marking && !runback && answer != null && !pending ? (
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
    <div className="k-next" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10 }} data-mark-bar>
      <div className="k-seg slide" style={{ '--n': TOOLS.length, '--i': TOOLS.findIndex(x => x.k === tool) } as React.CSSProperties} role="group" aria-label="What to mark">
        {TOOLS.map(x => (
          <button key={x.k} type="button" aria-pressed={tool === x.k} onClick={() => (setTool(x.k), setPending(null), setNote(''), setAnswer(null))} data-mark-tool={x.k}>
            {x.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          {pending?.kind === 'note' ? (
            <input
              value={note}
              onChange={e => setNote(e.target.value.slice(0, 140))}
              onKeyDown={e => {
                if (e.key === 'Enter') markIt()
              }}
              maxLength={140}
              placeholder="What you saw here"
              aria-label="Your note"
              className="h-9 w-full rounded-[6px] px-3 text-[14px] outline-none"
              style={{ boxShadow: 'inset 0 0 0 1px var(--line)', background: 'var(--paper)', color: 'var(--ink)' }}
              data-mark-note
            />
          ) : (
            <>
              <p className="text-[14px] font-semibold k-num">{pending ? pendWords(pending) : TOOL_HINT[tool]}</p>
              <p className="k-small">
                {pending
                  ? pending.kind === 'trend' && pending.t2 == null
                    ? 'Or press on the first and drag to the next.'
                    : pending.kind === 'trend'
                      ? 'It runs on to the right. Drag to adjust it.'
                      : 'Drag to adjust it.'
                  : !mk.saved
                    ? stranger
                      ? 'On this screen only until you connect.'
                      : 'An example: kept on this screen only.'
                    : tool === 'note'
                      ? 'Saved with this chart, for you.'
                      : 'Saved. Your agent looks at your marks before its own levels.'}
              </p>
            </>
          )}
        </div>
        <button type="button" className="k-btn sm q" onClick={() => (pending ? (setPending(null), setNote('')) : setMarking(false))}>
          {pending ? 'Cancel' : 'Done'}
        </button>
        {pending && (
          <button type="button" className="k-btn sm" disabled={mk.busy || !pendReady(pending)} onClick={markIt} data-mark-it>
            {pending.kind === 'note' ? 'Pin it' : 'Mark it'}
          </button>
        )}
      </div>
    </div>
  ) : null
  // Its answer stands in for the now line while it shows: the same voice, said once.
  const answering = marking && !runback && answer != null && !pending && asking == null
  // What your own marks have done for you, once two trades of yours were taken at them.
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
  ) : seenHere ? (
    // The practice trade you opened from the list, even on a market where a real trade is open: that one stays on
    // the chart, and one tap brings its card back.
    <PracticeCard
      p={seenHere}
      apart={holding ? (holding.by === 'agent' ? 'its real trade here' : 'your real trade here') : null}
      back={holding ? (holding.by === 'agent' ? 'Back to its real trade' : 'Back to your trade') : closed ? 'Back to your result' : 'Back to your ticket'}
      onAnswer={() => h.go('agent')}
      onBack={() => setSeeIts(null)}
    />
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
          {(!answering || finding || lessonOn) && (
            <div className={cx('-mx-1 k-strip', !markBar && 'mt-1')} style={{ borderTop: markBar ? undefined : '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
              {(!answering || lessonOn) && strip}
              {finding}
            </div>
          )}
          <BelowChart
            holding={holding}
            seeing={seenHere?.id ?? null}
            onSee={p => {
              if (p.market_id !== v.marketId) v.pick(p.market_id)
              setSeeIts(cur => (cur === p.id && p.market_id === v.marketId ? null : p.id))
            }}
            onPosition={p => {
              if (p.marketId !== v.marketId) v.pick(p.marketId)
              setSeeIts(null)
            }}
          />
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
      {(!answering || finding || lessonOn) && (
        <div className="-mx-4 k-strip" style={{ borderTop: markBar ? undefined : '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
          {(!answering || lessonOn) && strip}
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

/**
 * Under the chart on a desktop: your open trades and its practice trades, as a venue lists them. A trade opens on
 * its own market's chart: yours with its lines, its practice trade with its lines in its colour.
 */
function BelowChart({ holding, seeing, onSee, onPosition }: { holding: Pos | null; seeing: number | null; onSee: (p: PositionView) => void; onPosition: (p: Pos) => void }) {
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
            ['calls', `Its practice${calls.length ? ` ${calls.length} open` : ''}`],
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
                  const here = p.marketId === v.marketId
                  return (
                    <tr
                      key={p.key}
                      style={{ borderTop: '1px solid var(--line-2)', background: here ? 'var(--panel)' : undefined }}
                      className="cursor-pointer hover:bg-paper-2"
                      onClick={() => onPosition(p)}
                      title={here ? undefined : `Open ${p.symbol}’s chart`}
                      data-position-row={p.key}
                    >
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
                  <tr
                    key={p.id}
                    style={{ borderTop: '1px solid var(--line-2)', background: seeing === p.id ? 'var(--panel)' : undefined }}
                    className="cursor-pointer hover:bg-paper-2"
                    onClick={() => onSee(p)}
                    aria-pressed={seeing === p.id}
                    title={seeing === p.id ? 'Back to your ticket' : `See it on ${p.symbol}’s chart`}
                    data-practice-row={p.id}
                  >
                    <td className="py-2.5 font-semibold">
                      <span className="flex items-center gap-2">
                        <Ring size={10} /> {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} {p.leverage}× <span className="cap text-[10.5px] px-1.5 py-[1px] rounded-[4px]" style={{ border: '1px solid var(--line)', color: 'var(--ink-3)' }}>Practice</span>
                      </span>
                    </td>
                    <td>{usd(p.size)}</td>
                    <td>{px(p.entry)}</td>
                    <td>{p.mark != null ? px(p.mark) : '…'}</td>
                    <td className="font-semibold" style={{ color: tone(p.upnl ?? 0) }}>
                      {signed(p.upnl ?? 0)}
                      {verdictOf(p.context) == null && (
                        <button type="button" onClick={e => (e.stopPropagation(), h.go('agent'))} className="press ml-2 k-small underline underline-offset-4" data-would-practice={p.id}>
                          Would you take it?
                        </button>
                      )}
                    </td>
                    <td style={{ color: 'var(--down)' }}>{p.stop != null ? px(p.stop) : 'none'}</td>
                    <td style={{ color: p.target != null ? 'var(--up)' : 'var(--ink-3)' }}>{p.target != null ? px(p.target) : 'none'}</td>
                  </tr>
                ))
              ) : (
                <Empty>{h.learned?.strategy ? 'No practice trade open. It opens one when your strategy fits the market.' : 'No practice trade open. Until your trades write its strategy, it practises the basics, or the strategy your Start here lessons wrote, on the busiest pairs. Practice money, no real money.'}</Empty>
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


'use client'

import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { liquidationPrice } from '@/lib/practice/math'
import { usd } from '@/lib/client/format'
import { useGuest, useMe, useSession } from '@/lib/client/hooks'
import { MIN_TRADES } from '@/lib/agent/learn'
import { startDay, stepDay, useDayPreview, type Act, type DayView, type Mode } from '@/lib/client/days'
import { RollingNumber } from '../motion'
import { AgentLine, AgentRing, LearningRing } from '../agent/AgentMarks'
import { cx } from '../ui'
import { DayChart, pctLabel, type DayLevel, type DayMark } from './DayChart'
import { Reveal } from './Reveal'
import { CurvePreview } from '../graduate/CurvePreview'

/**
 * A Hard Day: a real day from crypto history, played blind with $1,000 practice USDC. It opens at the
 * open with the hours before it drawn in pencil and one question: long, short or watch. Your leverage is
 * drawn as the room you have: two liquidation lines either side of the price that close in as you raise
 * it. Then the day plays an hour every couple of seconds; you can get in, get out, pause or skip ahead.
 * When it ends, the coin and the date are revealed.
 */

type Ticket = { amount: number; lev: number; stopPct: number | null }
type Word = 'amount' | 'lev' | 'stop'
type Flash = { tone: 'up' | 'down'; title: string; text: string } | null

const STEP_MS = 1700
const LEVS = [1, 2, 3, 5, 10, 20]
const AMOUNTS = [50, 100, 250, 500]

export function HardDay({ mode = 'free', kind = null, onFirstScreen = false }: { mode?: Mode; kind?: 'crash' | 'pump' | 'quiet' | null; onFirstScreen?: boolean }) {
  const reduce = useReducedMotion()
  const session = useSession()
  const guest = useGuest()
  const signedIn = Boolean(session.data?.wallet)
  const pv = useDayPreview(!signedIn && !session.isLoading)
  const [view, setView] = useState<DayView | null>(null)
  const [playing, setPlaying] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fast, setFast] = useState(false)
  const [flash, setFlash] = useState<Flash>(null)
  const [shake, setShake] = useState(0)
  const [ticket, setTicket] = useState<Ticket>({ amount: 100, lev: 10, stopPct: null })
  const [word, setWord] = useState<Word | null>(null)
  const me = useMe()
  const strategy = me.data?.agent.learned?.strategy ?? null
  const learnedFrom = me.data?.agent.learned?.trades ?? 0
  const [kept, setKept] = useState<Word[]>([])
  const nudged = useRef<{ word: string; action: 'fix' | 'keep' }[]>([])
  const edits = useRef<{ word: string; from: number | string | null; to: number | string | null }[]>([])
  const inflight = useRef(false)
  const creating = useRef(false)

  // Signed in (or a guest already): pick up where you left off, or open today's day at the open.
  useEffect(() => {
    if (!signedIn || view || creating.current) return
    let gone = false
    startDay(mode, kind)
      .then(v => !gone && setView(v))
      .catch(e => !gone && setError(e instanceof Error ? e.message : 'Couldn’t open a Hard Day.'))
    return () => {
      gone = true
    }
  }, [signedIn, mode, kind, view])

  const candles = view?.candles ?? pv.data?.candles ?? null
  const before = view?.before ?? pv.data?.before ?? 24
  const hours = view?.hours ?? pv.data?.hours ?? 48
  const maxLev = view?.maxLeverage ?? pv.data?.maxLeverage ?? 20
  const at = view?.at ?? -1
  const open = view?.state.open ?? null
  const done = Boolean(view?.done)
  const started = Boolean(view && (view.at > -1 || view.decisions.length > 0 || playing))
  const last = candles?.[candles.length - 1]?.c ?? 100
  const levs = LEVS.filter(l => l <= maxLev)

  // Apply a server answer, and say what happened to a trade that closed on its own.
  const apply = useCallback(
    (next: DayView, prev: DayView | null) => {
      const before = prev?.state.closed.length ?? 0
      const closed = next.state.closed.slice(before)
      for (const t of closed) {
        if (t.reason === 'liquidated') {
          setFlash({ tone: 'down', title: `Liquidated · ${usd(t.pnl)}`, text: `At ${t.leverage}×, a ${((Math.abs(t.liq - t.entry) / t.entry) * 100).toFixed(1)}% move against you takes all of it.` })
          setShake(s => s + 1)
        } else if (t.reason === 'stop') setFlash({ tone: 'down', title: `Stopped out · ${usd(t.pnl)}`, text: `Your stop loss closed it. Without it, this was heading for liquidation.` })
        else if (t.reason === 'target') setFlash({ tone: 'up', title: `Took profit · ${usd(t.pnl, { sign: true })}`, text: 'Your take profit closed it for you.' })
      }
      setView(next)
    },
    [],
  )

  const send = useCallback(
    async (act: Act | null, n: number) => {
      if (inflight.current) return
      inflight.current = true
      setBusy(true)
      setError(null)
      try {
        let cur = view
        if (!cur) {
          creating.current = true
          if (!signedIn) await guest.mutateAsync()
          cur = await startDay(mode, kind)
        }
        const next = await stepDay(cur.id, act, n)
        apply(next, cur)
        return next
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Couldn’t reach the day. Try again.')
        setPlaying(false)
      } finally {
        inflight.current = false
        creating.current = false
        setBusy(false)
      }
    },
    [view, signedIn, guest, mode, kind, apply],
  )

  // The clock: an hour every couple of seconds while playing; it stops when you look away.
  useEffect(() => {
    if (!playing || busy || !view || done) return
    const t = setTimeout(() => send(null, 1), fast ? STEP_MS / 2.5 : STEP_MS)
    return () => clearTimeout(t)
  }, [playing, busy, view, done, fast, send])
  useEffect(() => {
    const hide = () => document.visibilityState === 'hidden' && setPlaying(false)
    document.addEventListener('visibilitychange', hide)
    return () => document.removeEventListener('visibilitychange', hide)
  }, [])
  useEffect(() => {
    if (done) setPlaying(false)
  }, [done])

  const setT = (p: Partial<Ticket>) => {
    for (const [k, w] of [['amount', 'amount'], ['lev', 'lev'], ['stopPct', 'stop']] as const) if (k in p && p[k] !== ticket[k]) edits.current.push({ word: w, from: ticket[k], to: p[k] ?? null })
    setTicket(t => ({ ...t, ...p }))
  }

  const go = async (side: 'long' | 'short') => {
    setWord(null)
    setFlash(null)
    const draft = { edits: edits.current.slice(-30), nudges: nudged.current.slice(-10) }
    const next = await send({ kind: 'open', side, leverage: ticket.lev, margin: Math.min(ticket.amount, view?.state.balance ?? 1000), stopPct: ticket.stopPct, targetPct: null, draft }, 0)
    if (next) {
      edits.current = []
      nudged.current = []
      setKept([])
      setPlaying(true)
    }
  }
  const watch = async () => {
    setWord(null)
    setFlash(null)
    const next = await send({ kind: 'wait' }, 1)
    if (next) setPlaying(true)
  }
  const close = () => {
    setFlash(null)
    return send({ kind: 'close' }, 0)
  }

  // Keys on desktop: L long, S short, C close, space pause.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (done || e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey) return
      const k = e.key.toLowerCase()
      if (k === 'l' && !open) go('long')
      else if (k === 's' && !open) go('short')
      else if (k === 'c' && open) close()
      else if (k === ' ' && started) {
        e.preventDefault()
        setPlaying(p => !p)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // What the chart draws: the corridor while you're out, your trade's lines while you're in.
  const liqDist = (lev: number) => Math.abs(last - liquidationPrice(last, 'long', lev, maxLev)) / last
  const { levels, band, zone } = useMemo(() => {
    if (done || !candles) return { levels: [] as DayLevel[], band: null, zone: null }
    if (open) {
      const room = Math.abs(last - open.liq) / last
      const ls: DayLevel[] = [{ price: open.entry, tone: 'entry', tag: false }, { price: open.liq, tone: 'liq', label: `Liquidated here · ${(room * 100).toFixed(1)}% away`, pulse: room < 0.05 }]
      if (open.stop != null) ls.push({ price: open.stop, tone: 'stop', label: 'Your stop loss' })
      if (open.target != null) ls.push({ price: open.target, tone: 'target', label: 'Take profit' })
      return { levels: ls, band: null, zone: { from: last, to: open.stop ?? open.liq, tone: open.stop != null ? ('risk' as const) : ('liq' as const) } }
    }
    const d = liqDist(ticket.lev)
    const lo = last * (1 - d)
    const hi = last * (1 + d)
    const pctTxt = `${(d * 100).toFixed(d < 0.1 ? 1 : 0)}%`
    return {
      levels: [
        { price: hi, tone: 'liq', label: `Shorts liquidated +${pctTxt}`, tag: false, labelAt: 'end' },
        { price: lo, tone: 'liq', label: `Longs liquidated −${pctTxt}`, tag: false, labelAt: 'end' },
      ] as DayLevel[],
      band: { lo, hi, label: `Your room at ${ticket.lev}×` },
      zone: null,
    }
  }, [done, candles, open, last, ticket.lev, maxLev]) // eslint-disable-line react-hooks/exhaustive-deps

  // Your agent's word on this trade, from your own record. Silent until it has learned you.
  const nudge = useMemo(() => {
    if (!strategy || open || done || !candles) return null
    const why = (key: string) => strategy.lines?.find(l => l.key === key)?.why
    if (ticket.lev > strategy.leverage && !kept.includes('lev')) {
      const dd = liqDist(ticket.lev)
      return { word: 'lev' as Word, text: `${why('leverage') ?? `Your strategy uses ${strategy.leverage}×.`} At ${ticket.lev}×, a ${(dd * 100).toFixed(dd < 0.1 ? 1 : 0)}% move takes all ${usd(ticket.amount).replace('.00', '')}.`, fix: { label: `Make it ${Math.min(strategy.leverage, maxLev)}×`, to: { lev: Math.min(strategy.leverage, maxLev) } as Partial<Ticket> }, keep: `Keep ${ticket.lev}×` }
    }
    if (ticket.stopPct == null && !kept.includes('stop')) {
      const sp = Math.min(strategy.stopPct, liqDist(ticket.lev) * 0.8)
      return { word: 'stop' as Word, text: why('stop') ?? 'Your strategy always sets a stop loss.', fix: { label: `Add a ${stopTxt(sp)} stop`, to: { stopPct: Math.round(sp * 1000) / 1000 } as Partial<Ticket> }, keep: 'No stop' }
    }
    return null
  }, [strategy, open, done, candles, ticket, kept, maxLev]) // eslint-disable-line react-hooks/exhaustive-deps

  const marks: DayMark[] = useMemo(() => {
    if (!view) return []
    const out: DayMark[] = []
    for (const t of [...view.state.closed, ...(open ? [open] : [])]) {
      out.push({ i: t.openAt, price: t.entry, who: 'you', kind: 'in' })
      if (t.closedAt != null && t.exit != null) out.push({ i: t.closedAt, price: t.exit, who: 'you', kind: t.reason === 'liquidated' ? 'liq' : 'out' })
    }
    return out
  }, [view, open])

  if (done && view?.result && view.reveal) return <Reveal view={view} onAgain={() => setView(null)} />

  const balance = view?.state.equity ?? 1000
  const d = liqDist(ticket.lev)
  const room = open ? Math.abs(last - open.liq) / last : null
  const label = candles ? `A blind Hard Day, hour ${Math.max(0, at + 1)} of ${hours}. ${pctLabel(last)} since the open.` : 'Loading a Hard Day'

  return (
    <div className="max-w-[1240px] mx-auto px-4 md:px-8 pt-4 md:pt-10 pb-28 md:pb-16">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_420px] gap-x-12 gap-y-5 items-start">
        <div className="min-w-0">
          {/* The intro collapses once the day is moving, and the chart takes the room. */}
          <AnimatePresence initial={false}>
            {!started && (
              <motion.div key="intro" initial={false} exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0, marginBottom: 0 }} transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }} className="overflow-hidden mb-4 md:mb-6">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-2">
                  <span className="h-6 px-2.5 rounded-full bg-ink text-white grid place-items-center text-[11.5px] tracking-[0.06em] uppercase">{view?.exam ? 'The Five' : 'Hard Day'}</span>
                  Coin and date hidden
                </div>
                {view?.exam ? (
                  <>
                    <h1 className="font-heading font-black tight text-[38px] md:text-[64px] leading-[0.98] mt-3">Day {view.exam.n} of 5.</h1>
                    <p className="text-[16px] md:text-[19px] text-ink-2 mt-2.5 leading-snug max-w-[600px]">Blind, like every Hard Day. It passes on rules kept: a stop on every trade, no trade losing over 5% of the balance, no bigger trade straight after a loss, and ending above 90%. A liquidation fails the Five.</p>
                  </>
                ) : (
                  <>
                    <h1 className="font-heading font-black tight text-[38px] md:text-[64px] leading-[0.98] mt-3 [text-wrap:balance]">Trade a real day, blind.</h1>
                    <p className="text-[16px] md:text-[19px] text-ink-2 mt-2.5 leading-snug max-w-[560px]">It really happened. Coin and date stay hidden until it’s over. $1,000 practice USDC.</p>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          {/* the day's numbers, once it's moving */}
          {started && (
          <div className="flex items-end justify-between gap-4">
            <div>
              <div className="text-[12.5px] font-semibold text-ink-3 num">Hour {Math.max(0, at + 1)} of {hours}</div>
              <div className="num font-extrabold tracking-[-0.02em] text-[30px] md:text-[36px] leading-none mt-1 text-ink">
                <RollingNumber value={pctLabel(last)} />
                <span className="text-[13px] font-semibold text-ink-3 ml-2 tracking-normal">since the open</span>
              </div>
            </div>
            <div className="text-right">
              <div className="text-[12.5px] font-semibold text-ink-3">Your balance</div>
              <div className={cx('num font-extrabold text-[20px] md:text-[22px] leading-none mt-1.5', balance > 1000.005 ? 'text-up' : balance < 999.995 ? 'text-down' : 'text-ink')}>
                <RollingNumber value={usd(balance)} />
              </div>
            </div>
          </div>
          )}

          <motion.div animate={shake && !reduce ? { x: [0, -5, 5, -3, 3, 0] } : { x: 0 }} transition={{ duration: 0.36 }} key={`shake${shake}`}>
            {candles ? (
              <DayChart candles={candles} before={before} hours={hours} levels={levels} band={band} zone={zone} marks={marks} label={label} className={cx('transition-[height] duration-300', started ? 'mt-3 h-[330px] md:h-[460px]' : 'h-[236px] md:h-[400px]')} />
            ) : (
              <div className="h-[236px] md:h-[400px] rounded-[18px] bg-paper-2 animate-pulse" />
            )}
          </motion.div>

          {/* the day's progress, and the controls for time */}
          {started && (
            <div className="flex items-center gap-3 mt-2">
              <button onClick={() => setPlaying(p => !p)} className="h-9 w-9 rounded-full bg-ink text-white grid place-items-center press shrink-0" aria-label={playing ? 'Pause the day' : 'Play the day'}>
                {playing ? (
                  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden><rect x="2" y="1.5" width="2.8" height="9" rx="1" fill="currentColor" /><rect x="7.2" y="1.5" width="2.8" height="9" rx="1" fill="currentColor" /></svg>
                ) : (
                  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M3 1.8v8.4L10 6 3 1.8Z" fill="currentColor" /></svg>
                )}
              </button>
              <div className="flex-1 h-[5px] rounded-full bg-paper-2 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={hours} aria-valuenow={at + 1} aria-label="How much of the day has played">
                <motion.div className="h-full bg-ink rounded-full" initial={false} animate={{ width: `${((at + 1) / hours) * 100}%` }} transition={{ duration: 0.3 }} />
              </div>
              <button onClick={() => setFast(f => !f)} className={cx('h-9 px-3 rounded-full text-[13px] font-semibold num press', fast ? 'bg-ink text-white' : 'bg-paper-2 text-ink')} aria-pressed={fast}>
                Faster
              </button>
              {!open && (
                <button onClick={() => send(null, 6)} disabled={busy} className="h-9 px-3 rounded-full bg-paper-2 text-[13px] font-semibold press disabled:opacity-50">
                  Skip 6h
                </button>
              )}
            </div>
          )}
        </div>

        {/* the decision */}
        <aside className="lg:sticky lg:top-[92px] min-w-0">
          <AnimatePresence mode="wait" initial={false}>
            {flash && (
              <motion.div key="flash" initial={reduce ? false : { opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className={cx('rounded-[18px] p-4 mb-3', flash.tone === 'down' ? 'bg-[#FBEDE8]' : 'bg-[#E7F4EE]')} role="status">
                <div className={cx('font-heading font-black text-[19px] tight', flash.tone === 'down' ? 'text-down' : 'text-up')}>{flash.title}</div>
                <p className="text-[14px] text-ink-2 mt-1 leading-snug">{flash.text}</p>
              </motion.div>
            )}
          </AnimatePresence>

          {open ? (
            <div className="rounded-[22px] border border-line p-4 md:p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="font-heading font-black text-[22px] tight leading-none">
                    {open.side === 'long' ? 'Long' : 'Short'} <span className="num">{open.leverage}×</span>
                  </div>
                  <div className="text-[13px] text-ink-3 mt-1.5 num">
                    {usd(open.margin)} in · {open.stop != null ? 'stop loss set' : 'no stop loss'}
                  </div>
                </div>
                <div className={cx('num font-extrabold text-[26px] leading-none tracking-[-0.02em]', open.pnl >= 0 ? 'text-up' : 'text-down')}>
                  <RollingNumber value={usd(open.pnl, { sign: true })} />
                </div>
              </div>
              <div className="mt-4">
                <div className="flex items-center justify-between text-[12.5px] font-semibold">
                  <span className="text-ink-3">Room before liquidation</span>
                  <span className={cx('num', room != null && room < 0.05 ? 'text-down' : 'text-ink')}>{room != null ? `${(room * 100).toFixed(1)}%` : ''}</span>
                </div>
                <div className="mt-1.5 h-[6px] rounded-full bg-paper-2 overflow-hidden">
                  <motion.div className={cx('h-full rounded-full', room != null && room < 0.05 ? 'bg-down' : 'bg-ink')} initial={false} animate={{ width: `${Math.min(100, ((room ?? 0) / Math.max(0.0001, Math.abs(open.entry - open.liq) / open.entry)) * 100)}%` }} transition={{ duration: 0.3 }} />
                </div>
              </div>
              <button onClick={close} disabled={busy} className="mt-4 h-[54px] w-full rounded-[16px] bg-ink text-white text-[17px] font-semibold press disabled:opacity-50">
                Close · <span className="num">{usd(open.pnl, { sign: true })}</span>
              </button>
              <p className="text-center text-[12.5px] text-ink-3 mt-2">Or let it run. The day keeps moving.</p>
            </div>
          ) : (
            <div className={cx(!started && 'lg:mt-[150px]')}>
              <div className="font-heading font-black tight text-[25px] md:text-[28px] leading-[1.36] text-ink">
                {wordBtn('amount', `Amount: ${usd(ticket.amount)}`, word, setWord, <span className="num">{usd(ticket.amount).replace('.00', '')}</span>, nudge?.word === 'amount')} <span className="text-ink-3">at</span>{' '}
                {wordBtn('lev', `Leverage: ${ticket.lev}×`, word, setWord, <span className="num">{ticket.lev}×</span>, nudge?.word === 'lev')}
                <span className="text-ink-3">,</span>{' '}
                {wordBtn('stop', ticket.stopPct != null ? `Stop loss ${stopTxt(ticket.stopPct)}` : 'No stop loss', word, setWord, ticket.stopPct != null ? <span>stop loss <span className="num">{stopTxt(ticket.stopPct)}</span></span> : 'no stop loss', nudge?.word === 'stop')}
                <span className="text-ink-3">.</span>
              </div>

              <AnimatePresence initial={false}>
                {word && (
                  <motion.div key={word} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                    <div className="flex gap-2 flex-wrap pt-3">
                      {word === 'amount' &&
                        AMOUNTS.map(v => (
                          <Chip key={v} on={ticket.amount === v} onClick={() => setT({ amount: v })}>
                            ${v}
                          </Chip>
                        ))}
                      {word === 'lev' &&
                        levs.map(v => (
                          <Chip key={v} on={ticket.lev === v} onClick={() => setT({ lev: v, stopPct: ticket.stopPct != null && ticket.stopPct >= liqDist(v) * 0.9 ? null : ticket.stopPct })}>
                            {v}×
                            <span className={cx('block text-[11px] font-medium', ticket.lev === v ? 'text-white/65' : 'text-ink-3')}>{(liqDist(v) * 100).toFixed(liqDist(v) < 0.1 ? 1 : 0)}% room</span>
                          </Chip>
                        ))}
                      {word === 'stop' && (
                        <>
                          <Chip on={ticket.stopPct == null} onClick={() => setT({ stopPct: null })}>
                            None
                          </Chip>
                          {[0.02, 0.05, 0.1]
                            .filter(v => v < d * 0.9)
                            .map(v => (
                              <Chip key={v} on={ticket.stopPct === v} onClick={() => setT({ stopPct: v })}>
                                {Math.round(v * 100)}%
                              </Chip>
                            ))}
                        </>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {nudge ? (
                <div className="rounded-[20px] bg-paper-2 p-4 mt-4">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-3">
                    <AgentRing size={14} />
                    Your agent, from your {learnedFrom} trades
                  </div>
                  <p className="mt-2 text-[15.5px] font-semibold text-ink leading-snug">{nudge.text}</p>
                  <div className="mt-3 flex gap-2 flex-wrap">
                    <button
                      onClick={() => {
                        nudged.current.push({ word: nudge.word, action: 'fix' })
                        setT(nudge.fix.to)
                      }}
                      className="h-11 px-4 rounded-[13px] bg-ink text-white text-[15px] font-semibold press"
                    >
                      {nudge.fix.label}
                    </button>
                    <button
                      onClick={() => {
                        nudged.current.push({ word: nudge.word, action: 'keep' })
                        setKept(k => [...k, nudge.word])
                      }}
                      className="h-11 px-4 rounded-[13px] border border-line bg-white text-[15px] font-semibold press"
                    >
                      {nudge.keep}
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-[14.5px] text-ink-2 leading-snug mt-3">
                  {ticket.stopPct != null
                    ? `If it moves ${stopTxt(ticket.stopPct)} against you, your stop takes you out for about ${usd(ticket.amount * ticket.lev * ticket.stopPct)}, not ${usd(ticket.amount)}.`
                    : `At ${ticket.lev}×, a ${(d * 100).toFixed(d < 0.1 ? 1 : 0)}% move against you takes all ${usd(ticket.amount).replace('.00', '')}.`}
                </p>
              )}

              {signedIn && !onFirstScreen && view && (
                <CurvePreview
                  className="mt-3.5"
                  facts={(() => {
                    const lastT = view.state.closed[view.state.closed.length - 1]
                    return {
                      stopPct: ticket.stopPct,
                      riskPct: Math.min(ticket.amount, view.state.balance) / Math.max(1, view.state.equity),
                      leverage: ticket.lev,
                      lastResult: lastT ? (lastT.pnl >= 0 ? ('win' as const) : ('loss' as const)) : null,
                      sinceLastMin: lastT?.closedAt != null ? (at - lastT.closedAt) * 60 * view.hoursPerCandle : null,
                      sizeVsLast: lastT && lastT.margin > 0 ? ticket.amount / lastT.margin : null,
                    }
                  })()}
                />
              )}
              <div className={cx('grid gap-2 mt-4', started ? 'grid-cols-2' : 'grid-cols-3')}>
                <Big onClick={() => go('long')} disabled={busy || !candles} title="Long" note="wins if it rises" arrow="↗" primary />
                <Big onClick={() => go('short')} disabled={busy || !candles} title="Short" note="wins if it falls" arrow="↘" primary />
                {!started && <Big onClick={watch} disabled={busy || !candles} title="Watch" note="no trade yet" />}
              </div>
              {signedIn && me.data && !onFirstScreen && (
                <div className="flex items-center gap-2.5 mt-3.5 text-[13px] text-ink-2 leading-snug">
                  {strategy ? <AgentRing size={18} /> : <LearningRing done={Math.min(MIN_TRADES, learnedFrom)} size={20} />}
                  <span>{strategy ? 'Your agent sits this day too, on the strategy it learned from you. You see its trades at the end.' : `Your agent is watching. It learns from every trade you make, here and in practice: ${Math.min(MIN_TRADES, learnedFrom)} of ${MIN_TRADES}.`}</span>
                </div>
              )}
              {!started && (
                <p className="text-[12.5px] text-ink-3 mt-3">
                  {onFirstScreen ? 'No account needed. About 90 seconds. ' : ''}Real prices from CoinGecko, played one hour at a time.
                </p>
              )}
            </div>
          )}
          {error && (
            <p className="text-[13.5px] text-down mt-3" role="alert">
              {error}
            </p>
          )}
          {view && view.state.closed.length > 0 && (
            <div className="mt-5">
              <div className="text-[12.5px] font-semibold text-ink-3">Your trades today</div>
              <ul className="mt-1.5 divide-y divide-line">
                {view.state.closed.map((t, i) => (
                  <li key={i} className="flex items-center justify-between py-2 text-[14px]">
                    <span className="font-semibold">
                      {t.side === 'long' ? 'Long' : 'Short'} <span className="num">{t.leverage}×</span>
                      <span className="font-normal text-ink-3"> · {t.reason === 'liquidated' ? 'liquidated' : t.reason === 'stop' ? 'stopped out' : t.reason === 'target' ? 'took profit' : 'closed'} at hour {(t.closedAt ?? 0) + 1}</span>
                    </span>
                    <span className={cx('num font-semibold', t.pnl >= 0 ? 'text-up' : 'text-down')}>{usd(t.pnl, { sign: true })}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}

const stopTxt = (p: number) => `${(p * 100).toFixed(p < 0.1 && Math.round(p * 1000) % 10 !== 0 ? 1 : 0)}%`

function wordBtn(w: Word, label: string, active: Word | null, setActive: (fn: (a: Word | null) => Word | null) => void, children: ReactNode, flagged = false) {
  return (
    <span className="relative inline-flex flex-col items-stretch align-baseline">
      <button
        type="button"
        aria-label={label}
        aria-expanded={active === w}
        onClick={() => setActive(a => (a === w ? null : w))}
        className={cx('rounded-[14px] pl-2.5 pr-1.5 py-0.5 -my-0.5 transition-colors press inline-flex items-center gap-1.5 border', active === w ? 'bg-ink text-white border-ink' : 'bg-paper-2 border-transparent hover:border-line')}
      >
        {children}
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className={cx('shrink-0 transition-transform', active === w ? 'rotate-180 text-white/70' : 'text-ink-3')}>
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {flagged && active !== w && <AgentLine className="absolute left-2 right-2 -bottom-[9px]" />}
    </span>
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className={cx('min-w-[64px] px-3 py-2 rounded-[14px] text-[15px] font-semibold num press transition-colors text-center', on ? 'bg-ink text-white' : 'bg-paper-2 text-ink hover:bg-[#EDEDEA]')}>
      {children}
    </button>
  )
}

function Big({ onClick, disabled, title, note, arrow, primary = false }: { onClick: () => void; disabled?: boolean; title: string; note: string; arrow?: string; primary?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} className={cx('h-[68px] rounded-[16px] px-3 text-left press disabled:opacity-40 transition-colors', primary ? 'bg-ink text-white hover:bg-[#26262A]' : 'border border-line bg-white text-ink hover:border-ink')}>
      <span className="flex items-center justify-between font-heading font-black text-[19px] tight leading-none">
        {title}
        {arrow && <span className="text-[16px] opacity-80">{arrow}</span>}
      </span>
      <span className={cx('block text-[12px] font-medium mt-1.5', primary ? 'text-white/60' : 'text-ink-3')}>{note}</span>
    </button>
  )
}

'use client'

import Link from 'next/link'
import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { px, usd } from '@/lib/client/format'
import { fromView, lessonOf, worstAtStop, type ReplayTrade } from '@/lib/client/replay'
import { shortAddr, useWide } from '@/components/venue/lib'
import { useSignIn } from '@/components/wallet/Wallet'
import { Limits } from './Desk'
import { Money } from './Money'
import { TellMe } from './Push'
import { AgentTrack } from './Ready'
import { ReplayChart, useLessons, useReplayData } from './Replay'
import { cx, Dot, Ex, Ring, signed, SPRING, tone, Voice } from './bits'
import { exampleVerdict, ranFor, useExampleVerdicts } from './Judge'
import { judgedLine, JUDGED_FROM, verdictOf, type JudgeCall } from '@/lib/agent/judge'
import { useHx, type Record2, type Seat } from './state'
import type { RealYes } from '@/lib/client/hooks'
import { REAL_LIMITS } from '@/lib/client/real'

const ENDED: Record<RealYes['reason'], string> = { target: 'took profit', stop: 'stop filled', manual: 'closed', liquidated: 'liquidated' }

/**
 * The step up: your agent earns each step with evidence, and you hand it over with a hold. Its calls lead:
 * trades with no money on live prices, each one replayable on its real candles, with its discipline first
 * (a stop on every call, the most any one could have lost) and "no money" beside every result. Then you
 * and it side by side, then the question and the hold. Taking it back is one tap, because giving work away
 * should take longer than getting it back. Your account (wallet, USDC, approval, limits) follows.
 */

const NEXT: Record<Seat, Seat | null> = { you: 'together', together: 'agent', agent: null }
// Where the dot and the ring sit for each seat, on a 320 × 132 stage: [dot x, dot size, ring x, ring size].
const GEO: Record<Seat, [number, number, number, number]> = { you: [74, 84, 246, 54], together: [160, 44, 160, 116], agent: [58, 28, 196, 116] }

/** Its calls as replays: the newest closed ones, or in an example, trades on real SOL candles it would take. */
function useCalls(): { calls: ReplayTrade[]; more: ReplayTrade[]; loading: boolean } {
  const h = useHx()
  const { v } = h
  const L = useLessons(h.example)
  // The same candles (one request), read for more trades: where the example's yeses come from.
  const W = useLessons(h.example, 6)
  return useMemo(() => {
    if (h.example) {
      // An example's calls: the disciplined lessons only (a stop, at a level or cut short), never the chase.
      const kept = L.lessons.filter(l => !l.key.startsWith('ex-chase')).map(l => ({ ...l, who: 'agent' as const }))
      const calls = kept.slice(0, 5).map(l => ({ ...l, call: true }))
      // `more`: the example's trades you said yes to. Other trades on the same real candles, never one of its
      // calls and never at the same time as one (one position on a market at a time).
      const busy = (t: ReplayTrade) => calls.some(c => c.key === t.key || (t.openedAt < c.closedAt && c.openedAt < t.closedAt))
      const more = W.lessons.filter(l => !l.key.startsWith('ex-chase') && !busy(l)).map(l => ({ ...l, who: 'agent' as const }))
      return { calls, more, loading: L.loading }
    }
    const closed = (v.me?.agent.closed ?? []).map(fromView).filter((t): t is ReplayTrade => t != null)
    return { calls: closed.slice(0, 5).map(t => ({ ...t, call: true })), more: [], loading: false }
  }, [h.example, L.lessons, L.loading, W.lessons, v.me])
}

export function PassView() {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const next = NEXT[h.seat]
  const [prog, setProg] = useState(0)
  const [holding, setHolding] = useState(false)
  const [moment, setMoment] = useState<Seat | null>(null)
  const raf = useRef(0)
  const t0 = useRef(0)
  // Each step is earned on the server too (lib/agent/gates.ts): a strategy, then 5 calls, then 3 real trades you said yes to.
  const why = h.locked
  const can = next != null && why == null
  const ms = h.seat === 'you' ? 1800 : 1500

  const stop = () => {
    cancelAnimationFrame(raf.current)
    setHolding(false)
    setProg(0)
  }
  const start = () => {
    if (!can || !next || holding) return
    setHolding(true)
    t0.current = performance.now()
    const tick = (t: number) => {
      // True speed: the clock decides how far the hold is, never the frame rate.
      const p = Math.min(1, (t - t0.current) / ms)
      setProg(p)
      if (p < 1) raf.current = requestAnimationFrame(tick)
      else {
        setHolding(false)
        setProg(0)
        h.setSeat(next)
        setMoment(next)
      }
    }
    raf.current = requestAnimationFrame(tick)
  }
  useEffect(() => () => cancelAnimationFrame(raf.current), [])
  useEffect(() => {
    if (!moment) return
    // Behind the moment, the page goes back to the top, so the new step's headline is what it fades to.
    const up = setTimeout(() => window.scrollTo({ top: 0 }), 300)
    const t = setTimeout(() => setMoment(null), 2600)
    return () => (clearTimeout(up), clearTimeout(t))
  }, [moment])
  const back = () => (h.setSeat('you'), setMoment('you'))

  const g = h.gates
  const { calls, more, loading } = useCalls()
  // It calls. You judge: a call you haven't judged keeps its result hidden here too, and your answers become a line.
  useExampleVerdicts()
  const from = g?.judgedFrom ?? JUDGED_FROM
  // An example past Shadow mode has judged its calls already (that is how it got here), so they show.
  const hidden = (t: ReplayTrade) => (t.example ? h.step === 1 && exampleVerdict(t.key) == null : verdictOf(t.ctx) == null && t.closedAt >= from)
  const judgedCalls: JudgeCall[] = h.example
    ? calls.map(t => ({ status: 'closed', closed_at: t.closedAt, pnl: t.pnl, context: { review: { verdict: exampleVerdict(t.key) } } }))
    : (v.me?.agent.closed ?? []).filter(p => p.closed_at != null && p.closed_at >= from)
  const judged = judgedLine(judgedCalls)
  const toJudge = calls.filter(hidden).length
  const n = calls.length
  const stops = calls.filter(c => c.stop != null).length
  const worst = Math.max(0, ...calls.map(c => -c.pnl))
  // Before you've judged them, only what the stops allowed: known when each call opened, so it gives nothing away.
  const capped = Math.max(0, ...calls.map(c => worstAtStop(c) ?? 0))
  const up = calls.filter(c => c.pnl > 0).length
  const sum = calls.reduce((s, c) => s + c.pnl, 0)
  const toAsk = g ? Math.max(0, g.callsToAsk - g.calls) : 5
  const toAuto = g ? Math.max(0, g.approvedToAuto - g.approved) : 3
  const need = Math.max(1, g?.need ?? h.learned?.needed ?? 5)
  const callsN = h.example ? n : (g?.calls ?? n)
  const stranger = !h.example && !v.preview && (!v.signedIn || v.guest)
  // The headline already says how far its steps are; the reasons line is for the rest (wallet, USDC, approval, the day).
  const earnedNext = g != null && g.strategy && g.calls >= g.callsToAsk && (next !== 'agent' || g.approved >= g.approvedToAuto)
  const showWhy = why != null && !stranger && earnedNext

  const title =
    h.step === 3 ? 'Your agent trades.' : h.step === 2 ? 'It asks you first now.' : h.step === 1 ? (h.example && loading ? 'Its calls. No money. Live prices.' : `${callsN} ${callsN === 1 ? 'call' : 'calls'}. No money. Live prices.`) : 'Your agent watches.'
  const sub =
    h.step === 3
      ? 'It does the whole trade inside your limits and its own. One tap takes it back, and trades it has open keep their stops.'
      : h.step === 2
        ? toAuto > 0
          ? `Its next trade comes to you as a question. After ${toAuto} more real ${toAuto === 1 ? 'trade' : 'trades'} you say yes to, it can trade on its own, inside the same limits.`
          : 'It has earned trading on its own, inside the same limits. One tap takes it back.'
        : h.step === 1
          ? toAsk > 0
            ? `A call is a trade with no money, on live prices, sized like its real ones. ${toAsk} more, then it can ask you before each real trade.`
            : 'Trades with no money, on live prices, sized like its real ones.'
          : stranger
            ? 'Connect your wallet and it reads your trading history first. Then it writes your strategy and makes calls for you to judge: trades with no money, on live prices.'
            : `It writes your strategy after ${need} more of your ${need === 1 ? 'trade' : 'trades'}. Then it makes calls for you to judge: trades with no money, on live prices.`
  const question = next === 'together' && can ? 'Let it ask you before each real trade?' : next === 'agent' && can ? 'Let it trade on its own?' : null
  const questionSub =
    next === 'together'
      ? `Each ask shows the worst case in dollars. You say yes or no. It starts at ${h.v.real.size.words.size}, 3×, inside your limits, and its size grows only with its real record.`
      : `It starts at ${h.v.real.size.words.size}, ${REAL_LIMITS.maxLeverage}× at most. Your limits come first. It places, manages and closes its trades, you see each one, and one tap takes it back.`

  const head = (
    <div data-pass-head>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[14px] font-semibold flex items-center gap-2" style={{ color: 'var(--agent-ink)' }}>
          <Ring size={11} /> Your agent
          <span className="font-medium" style={{ color: 'var(--ink-3)' }}>
            · the evidence
          </span>
        </span>
        {h.example && <Ex />}
      </div>
      <AgentTrack className="mt-4" />
      <div key={`${h.step}-${callsN}`} style={{ animation: 'rise .24s cubic-bezier(.2,.7,.2,1)' }}>
          <h1 className="wide text-[34px] lg:text-[46px] leading-[1.02] mt-5 [text-wrap:balance]" data-seat-title>
            {/* The calls headline is three beats, one to a line: how many, no money, live prices. */}
            {h.step === 1 ? title.split(/(?<=\.) /).map(x => (
              <span key={x} className="block">
                {x}
              </span>
            )) : title}
          </h1>
          <p className="text-[15.5px] lg:text-[17px] leading-snug mt-2 max-w-[540px]" style={{ color: 'var(--ink-2)' }}>
            {sub}
          </p>
      </div>
    </div>
  )

  // ---- the handover's evidence: the real trades you said yes to, each with how it ended ----------------
  const yesN = h.ready?.yes ?? 0
  const yesRows: RealYes[] = h.example
    ? more.slice(0, yesN).map(t => ({ key: t.key, symbol: t.symbol, side: t.side, pnl: t.pnl, reason: t.reason ?? 'manual', stop: t.stop != null, closedAt: t.closedAt * 1000 }))
    : (v.me?.agent.real.list ?? []).slice(0, 3)
  const yesSum = yesRows.reduce((s, t) => s + t.pnl, 0)
  const yesStops = yesRows.filter(t => t.stop).length
  const earned = h.step === 2 && yesN >= 3
  const yeses =
    h.step >= 2 ? (
      <section data-evidence="yeses" className="min-w-0">
        <div className="text-[12px] font-semibold uppercase tracking-[0.08em]" style={{ color: 'var(--agent-ink)' }}>
          {earned ? 'It has earned the next step' : h.step === 3 ? 'Its last real trades' : 'The trades you said yes to'}
        </div>
        <p className="sent text-[22px] lg:text-[24px] leading-tight mt-1.5" data-yes-line>
          {h.step === 3 ? 'It trades. You watch.' : yesN === 0 ? 'No yes yet.' : `You said yes ${yesN === 1 ? 'once' : yesN === 2 ? 'twice' : `${yesN} times`}.`}
        </p>
        {yesRows.length > 0 ? (
          <>
            <div className="mt-3" data-yes-rows>
              {yesRows.map(t => (
                <div key={t.key} className="flex items-center justify-between gap-3 py-2.5" style={{ borderTop: '1px solid var(--line)' }} data-yes-row>
                  <span className="flex items-center gap-2.5 min-w-0 text-[15px] font-medium">
                    <Ring size={10} />
                    <span className="truncate">
                      {t.side === 'long' ? 'Long' : 'Short'} {t.symbol} · {ENDED[t.reason]}
                    </span>
                  </span>
                  <span className="wide num text-[16px] shrink-0" style={{ color: tone(t.pnl) }}>
                    {signed(t.pnl)}
                  </span>
                </div>
              ))}
            </div>
            <p className="text-[14px] leading-snug pt-2.5 [text-wrap:pretty]" style={{ color: 'var(--ink-2)', borderTop: '1px solid var(--line)' }} data-yes-sum>
              Together {signed(yesSum)} after fees. {yesStops === yesRows.length ? `A stop on ${yesRows.length === 1 ? 'it' : yesRows.length === 2 ? 'both' : `all ${yesRows.length}`}.` : `A stop on ${yesStops} of ${yesRows.length}.`}{yesRows.every(t => t.stop && !t.widened) ? ' Each one inside your limits.' : ''}
              {h.step === 2 && yesN < 3 ? ` ${3 - yesN} more, and it can trade on its own.` : ''}
            </p>
          </>
        ) : (
          <p className="text-[14.5px] leading-snug mt-2" style={{ color: 'var(--ink-2)' }}>
            When it asks and you say yes, the trade lands here with how it ended. Three that close, and it can trade on its own.
          </p>
        )}
      </section>
    ) : null

  // ---- the evidence: its calls, discipline first, each one replayable; then you and it side by side ----
  const evidence = (
    <section data-evidence="calls" className="min-w-0">
      {n > 0 ? (
        <>
          <p className="sent text-[19px] lg:text-[21px] leading-snug" data-discipline>
            {stops !== n
              ? `It set a stop on ${stops} of ${n} calls.`
              : toJudge > 0
                ? `It set a stop on ${n === 1 ? 'its call' : `all ${n}`}, so no call could lose more than ${usd(capped)}.`
                : `It set a stop on ${n === 1 ? 'its call' : `all ${n}`}, so no call lost more than ${usd(worst)}.`}
          </p>
          {judged ? (
            <p className="text-[15px] leading-snug mt-2 [text-wrap:pretty]" data-judged-line>
              {judged}
            </p>
          ) : toJudge > 0 ? (
            <button type="button" onClick={() => h.go('agent', '#call')} className="press mt-2 text-left text-[15px] leading-snug font-semibold underline underline-offset-4" data-judge-first>
              Judge its {toJudge === 1 ? 'call' : `${toJudge} calls`} first: would you have taken {toJudge === 1 ? 'it' : 'them'}?
            </button>
          ) : null}
          {/* Results stay out of the total until every call is judged: a sum would give the hidden ones away. */}
          <p className="text-[14px] mt-1 num flex items-center gap-1.5 flex-wrap" style={{ color: 'var(--ink-2)' }} data-calls-sum>
            {toJudge > 0 ? (
              <>
                {n} {n === 1 ? 'call' : 'calls'} · {toJudge === n ? 'results' : `${toJudge} results`} hidden until you judge {toJudge === 1 ? 'it' : 'them'} · no money
              </>
            ) : (
              <>
                {n} {n === 1 ? 'call' : 'calls'} · {up} up ·{' '}
                <b className="font-semibold" style={{ color: tone(sum) }}>
                  {signed(sum)}
                </b>{' '}
                no money
              </>
            )}
          </p>
          <div className="mt-3">
            {calls.map((t, i) => (
              <CallRow key={t.key} t={t} n={(h.example ? n : callsN) - i} hidden={hidden(t)} />
            ))}
          </div>
        </>
      ) : loading ? (
        <div className="grid gap-3">
          <span className="skel block h-[20px] w-[80%]" />
          <span className="skel block h-[60px] w-full rounded-[12px]" />
          <span className="skel block h-[60px] w-full rounded-[12px]" />
        </div>
      ) : (
        <div className="rounded-[20px] px-4 py-5 grid gap-3" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
          <div className="flex items-center gap-3 text-[15px]" style={{ color: 'var(--ink-2)' }}>
            <Ring size={12} /> {h.step === 0 ? 'Its calls start once it has your strategy.' : 'Its first call is coming: a trade with no money, on live prices.'}
          </div>
          <p className="text-[13px]" style={{ color: 'var(--ink-3)' }}>
            You judge each call before you see how it did, then it plays back here on its real candles.
          </p>
        </div>
      )}
      {h.record && !(h.example && loading) && (h.record.you.trades > 0 || h.record.agent.trades > 0) && <SideBySide r={h.record} it={h.example ? { trades: n, pnl: sum } : undefined} hidden={toJudge > 0} />}
    </section>
  )

  const hold = (
    <div className="grid gap-3" data-hold-panel>
      {question && (
        <div>
          <h2 className="sent text-[22px] lg:text-[26px] leading-tight">{question}</h2>
          <p className="text-[14.5px] leading-snug mt-1.5" style={{ color: 'var(--ink-2)' }}>
            {questionSub}
          </p>
        </div>
      )}
      {next && !can && showWhy && (
        <p className="text-[14.5px] leading-snug flex items-start gap-2.5" style={{ color: 'var(--ink-2)' }} data-why>
          <Ring size={11} className="mt-[5px] shrink-0" /> {why}
        </p>
      )}
      {next && can && (
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2.5">
          <button type="button" onClick={() => h.go('desk')} className="press h-[60px] px-5 rounded-[20px] text-[16px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1.5px var(--line)' }} data-not-yet>
            Not yet
          </button>
          <button
            data-hold
            onPointerDown={e => {
              e.currentTarget.setPointerCapture?.(e.pointerId)
              start()
            }}
            onPointerUp={stop}
            onPointerCancel={stop}
            onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && !e.repeat && start()}
            onKeyUp={e => (e.key === 'Enter' || e.key === ' ') && stop()}
            onContextMenu={e => e.preventDefault()}
            className="relative w-full min-h-[60px] rounded-[20px] overflow-hidden text-[16px] lg:text-[17px] font-semibold select-none touch-none"
            style={{ background: 'var(--ink)', color: 'var(--on-ink)', WebkitTouchCallout: 'none' }}
          >
            <span aria-hidden className="absolute inset-y-0 left-0" style={{ width: `${prog * 100}%`, background: 'var(--on-ink)', opacity: 0.24 }} />
            <span className="relative flex items-center justify-center gap-3 px-4 py-3">
              <span className="block rounded-full shrink-0" style={{ width: 10, height: 10, background: 'var(--on-ink)' }} />
              <span className="leading-tight">{holding ? 'Keep holding' : next === 'together' ? 'Hold to let it ask' : 'Hold to hand it over'}</span>
            </span>
          </button>
        </div>
      )}
      {next && can && (
        <p className="text-[12.5px] text-center" style={{ color: 'var(--ink-3)' }}>
          Let go early and nothing changes. Real USDC: only what you put in is at risk, and you can lose it.
        </p>
      )}
      {h.seat !== 'you' && (
        <div className={cx('grid gap-2.5', next && can ? 'grid-cols-1' : 'grid-cols-2')}>
          <button data-takeback onClick={back} className="press h-[56px] px-5 rounded-[18px] text-[16px] font-semibold flex items-center justify-center gap-2.5" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)', background: 'var(--paper)' }}>
            <Dot size={10} /> Take it back
          </button>
          {!(next && can) && (
            <button type="button" onClick={() => h.go('desk')} className="press h-[56px] rounded-[18px] text-[16px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-back-chart>
              Back to the chart
            </button>
          )}
        </div>
      )}
      {h.seat !== 'you' && (
        <p className="text-[12.5px] text-center" style={{ color: 'var(--ink-3)' }}>
          One tap switches your agent off. Trades it has open keep their stops.
        </p>
      )}
      {h.seat === 'you' && !(next && can) && stranger && (
        <div>
          <button type="button" onClick={v.connect} className="press w-full h-[58px] rounded-[20px] text-[17px] font-semibold flex items-center justify-center gap-2.5" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-pass-connect>
            <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: 'var(--on-ink)' }} />
            Connect your Solana wallet
          </button>
          <p className="text-[13px] mt-2 text-center font-medium" style={{ color: 'var(--ink-3)' }}>
            Real USDC. You can lose what you put in. The first lessons cost cents.
          </p>
        </div>
      )}
      {h.seat === 'you' && !(next && can) && !stranger && (
        <button type="button" onClick={() => h.go('desk')} className="press h-[56px] rounded-[18px] text-[16px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1.5px var(--line)' }} data-back-chart>
          Back to the chart
        </button>
      )}
      {(h.seat === 'together' || (next === 'together' && can)) && <TellMe />}
    </div>
  )

  const limits = (
    <section data-limits-section>
      <Limits today={h.today} />
      <p className="text-[12.5px] mt-2 leading-snug" style={{ color: 'var(--ink-3)' }} data-real-markets>
        With real USDC your agent trades only markets CoinGecko also prices, and each order is checked against it first. It doesn’t trade stock, metal, oil or FX perps with real USDC.
      </p>
      <p className="text-[12.5px] mt-2.5 flex gap-4 font-semibold" data-doc-links>
        <Link href="/risks" className="underline underline-offset-[3px]" style={{ color: 'var(--ink-2)' }}>
          What can go wrong
        </Link>
        <Link href="/privacy" className="underline underline-offset-[3px]" style={{ color: 'var(--ink-2)' }}>
          What Nacvik keeps
        </Link>
      </p>
    </section>
  )

  return (
    <div className="px-4 lg:px-0 pb-6" data-pass>
      {wide ? (
        <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,6fr)] gap-x-16 items-start">
          <div className="grid gap-8 sticky top-[100px]">
            {head}
            {hold}
          </div>
          <div className="grid gap-10">
            {yeses}
            {evidence}
            {limits}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-7">
          {head}
          {yeses}
          {evidence}
          {hold}
          {limits}
        </div>
      )}
      <div className="mt-12 lg:mt-16 grid grid-cols-[minmax(0,1fr)] gap-12 lg:gap-14">
        <Checklist />
        <Money />
      </div>
      <AnimatePresence>{moment && <Moment key={moment} seat={moment} />}</AnimatePresence>
    </div>
  )
}

/** One of its calls: the picture, what it did in a line, and the result with "no money" beside it. Tap to replay. */
function CallRow({ t, n, hidden = false }: { t: ReplayTrade; n: number; hidden?: boolean }) {
  const h = useHx()
  const wide = useWide()
  const d = useReplayData(t)
  // Each row says how that call ended, in its own prices and hours, so five rows never read the same.
  const line = d.ready ? (d.moves.find(m => m.key === 'exit')?.line ?? lessonOf(d.t, d.moves, d.held, null, null).you) : `${t.side === 'long' ? 'Long' : 'Short'} ${t.symbol}.`
  const stopPct = t.stop != null ? `${((Math.abs(t.entry - t.stop) / t.entry) * 100).toFixed(1).replace(/\.0$/, '')}%` : null
  return (
    <button type="button" onClick={() => (hidden ? h.go('agent', '#call') : h.setReplay(t.example ? { kind: 'lesson', key: t.key, call: true } : { kind: 'trade', id: Number(t.key.slice(1)) }))} className="press w-full flex items-center gap-4 py-3 text-left" style={{ borderTop: '1px solid var(--line)' }} data-call-row data-hidden={hidden ? '1' : undefined}>
      <span className="shrink-0 w-[96px] lg:w-[132px] h-[56px] lg:h-[64px] rounded-[12px] overflow-hidden" style={{ background: 'var(--panel)' }}>
        {hidden ? (
          <span className="block w-full h-full rounded-[12px]" style={{ background: 'repeating-linear-gradient(45deg, var(--line) 0 1.5px, var(--paper) 1.5px 7px)', boxShadow: 'inset 0 0 0 1px var(--line)' }} aria-hidden />
        ) : d.ready ? (
          <ReplayChart d={d} height={wide ? 64 : 56} variant="thumb" />
        ) : (
          <span className="skel block w-full h-full" />
        )}
      </span>
      <span className="flex-1 min-w-0">
        <span className="block text-[13px] num truncate" style={{ color: 'var(--ink-3)' }}>
          Call {n} · {t.symbol} {t.side}
          {stopPct ? ` · stop ${stopPct}` : ' · no stop'}
        </span>
        <span className="block text-[15.5px] font-semibold leading-snug mt-0.5 [text-wrap:pretty]">{hidden ? `In at ${px(t.entry)}, ${ranFor(Date.now() / 1000 - t.openedAt)} ago. Judge it to see.` : line}</span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block wide num text-[17px]" style={{ color: hidden ? 'var(--ink-3)' : tone(t.pnl) }}>
          {hidden ? 'hidden' : signed(t.pnl)}
        </span>
        <span className="block text-[11.5px] font-medium mt-0.5" style={{ color: 'var(--ink-3)' }}>
          no money
        </span>
      </span>
    </button>
  )
}

/** You and your agent over the same days: your real trades in ink, its calls with no money beside them. */
/** `hidden`: its calls wait for your judgement, so its result stays covered here too. */
function SideBySide({ r: r0, it, hidden = false }: { r: Record2; it?: { trades: number; pnl: number }; hidden?: boolean }) {
  const r = it ? { ...r0, agent: { ...r0.agent, ...it } } : r0
  const rows: { you: ReactNode; k: string; it: ReactNode }[] = [
    { you: `${r.you.trades} ${r.you.trades === 1 ? 'trade' : 'trades'}`, k: 'so far', it: `${r.agent.trades} ${r.agent.trades === 1 ? 'call' : 'calls'}` },
    {
      you: <span style={{ color: tone(r.you.pnl) }}>{signed(r.you.pnl)}</span>,
      k: 'result',
      it: (
        <>
          <span className="text-[13px] font-medium mr-1.5" style={{ color: 'var(--ink-3)' }}>
            no money
          </span>
          {hidden ? <span style={{ color: 'var(--ink-3)' }}>hidden</span> : <span style={{ color: tone(r.agent.pnl) }}>{signed(r.agent.pnl)}</span>}
        </>
      ),
    },
  ]
  return (
    <div className="mt-7" data-side-by-side>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center pb-2 text-[14px] font-semibold" style={{ borderBottom: '1px solid var(--line)' }}>
        <span className="flex items-center gap-2">
          <Dot size={9} /> You
        </span>
        <span />
        <span className="flex items-center gap-2 justify-end" style={{ color: 'var(--agent-ink)' }}>
          Your agent <Ring size={11} />
        </span>
      </div>
      {rows.map(x => (
        <div key={x.k} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center py-3 num" style={{ borderBottom: '1px solid var(--line)' }}>
          <span className="text-[19px] font-semibold">{x.you}</span>
          <span className="text-[13px] px-3" style={{ color: 'var(--ink-3)' }}>
            {x.k}
          </span>
          <span className="text-[19px] font-semibold text-right">{x.it}</span>
        </div>
      ))}
    </div>
  )
}

/** Your account, as the steps it takes: each one opens the real thing. */
function Checklist() {
  const h = useHx()
  const { v } = h
  const signIn = useSignIn()
  const wide = useWide()
  const ex = h.example
  const wallet = ex || Boolean(v.preview) || (!v.guest && Boolean(v.wallet))
  const funded = ex || v.funded
  const approved = ex || v.real.key.bound
  const rows: { k: string; ok: boolean; title: string; note: string; cta: string; go: () => void; ready: boolean }[] = [
    { k: 'wallet', ok: wallet, title: 'Connect wallet', note: wallet ? (v.wallet && !ex ? `${shortAddr(v.wallet, 4, 4)} · Solana` : 'Connected.') : 'A Solana wallet. Your agent reads your trading history by your address.', cta: signIn.busy ? 'Check your wallet…' : 'Connect', go: v.connect, ready: true },
    { k: 'usdc', ok: funded, title: 'Add USDC', note: funded ? (ex ? 'In your account.' : `${usd(v.real.account?.equity ?? 0)} in your account.`) : 'From your wallet to your own trading account, from $10. Withdrawals go to your own wallet.', cta: 'Add USDC', go: () => v.open('deposit'), ready: wallet },
    { k: 'approve', ok: approved, title: 'Approve trading', note: approved ? 'A trading key places orders inside your limits.' : 'You approve a trading key in your wallet. It places orders inside your limits.', cta: 'Approve', go: () => v.open('approve'), ready: wallet && funded },
  ]
  const done = rows.filter(x => x.ok).length
  const nextRow = rows.find(x => !x.ok)
  return (
    <section data-checklist>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="sent text-[22px] lg:text-[24px] leading-none flex items-center gap-3">
          Your account {ex && <Ex />}
        </h2>
        <span className="text-[13.5px] font-medium num" style={{ color: 'var(--ink-3)' }}>
          {done === rows.length ? 'ready' : `${done} of ${rows.length}`}
        </span>
      </div>
      <div className="mt-3 lg:grid lg:grid-cols-3 lg:gap-4">
        {rows.map((x, i) => {
          const isNext = nextRow?.k === x.k
          return (
            <div key={x.k} className="flex lg:flex-col items-start gap-3 py-3.5 lg:p-4 lg:rounded-[20px] border-t lg:border-t-0" style={{ borderColor: 'var(--line)', boxShadow: wide ? `inset 0 0 0 ${isNext ? 1.5 : 1}px ${isNext ? 'var(--ink)' : 'var(--line)'}` : undefined }} data-check={x.k} data-ok={x.ok ? '1' : '0'}>
              <span className="mt-[2px] w-[22px] h-[22px] rounded-full shrink-0 flex items-center justify-center num text-[12px] font-semibold" style={x.ok ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { boxShadow: `inset 0 0 0 1.5px ${isNext ? 'var(--ink)' : 'var(--ink-3)'}`, color: isNext ? 'var(--ink)' : 'var(--ink-3)' }}>
                {x.ok ? (
                  <svg width="11" height="9" viewBox="0 0 11 9" aria-hidden>
                    <path d="M1 4.6 4 7.5 10 1.2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                ) : (
                  i + 1
                )}
              </span>
              <span className="flex-1 min-w-0">
                <span className={cx('block text-[16px] leading-tight', x.ok || isNext ? 'strong' : 'font-medium')} style={{ color: x.ok || isNext ? 'var(--ink)' : 'var(--ink-2)' }}>
                  {x.title}
                </span>
                <span className="block text-[13.5px] leading-snug mt-1 num" style={{ color: 'var(--ink-3)' }}>
                  {x.note}
                </span>
                {x.k === 'usdc' && (
                  <span className="block text-[13.5px] leading-snug mt-1.5" style={{ color: 'var(--ink-2)' }} data-everything>
                    Your agent can trade from everything in your account, inside your limits and its own. Add only what you’d let it trade.
                  </span>
                )}
              </span>
              {!x.ok && (
                <button type="button" onClick={x.go} disabled={ex || !x.ready || (x.k === 'wallet' && signIn.busy)} data-check-go={x.k} className="press shrink-0 h-10 px-4 rounded-full text-[14px] font-semibold disabled:opacity-40 lg:mt-1" style={isNext ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { boxShadow: 'inset 0 0 0 1px var(--line)' }}>
                  {x.cta}
                </button>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

/** The moment itself: the dot and the ring find their new places, full screen, then the app comes back. */
function Moment({ seat }: { seat: Seat }) {
  const g = GEO[seat]
  const from = seat === 'together' ? GEO.you : seat === 'agent' ? GEO.together : GEO.agent
  // The stage is 320 wide: 1.9× on a desktop, and on a phone as large as fits with a margin.
  const k = typeof window === 'undefined' ? 1.9 : Math.min(1.9, (window.innerWidth - 40) / 320)
  const line = { you: 'Back to calls. Its marks stay.', together: 'It asks you first.', agent: 'Your agent trades. You watch.' }[seat]
  const says = { you: 'Understood. You trade. I’ll keep making calls with no money, and learning how you trade.', together: 'I’ll bring you each trade with my reason and its worst case. You say yes or no.', agent: 'I’ll trade your way, inside the limits. One tap takes it back.' }[seat]
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }} className="fixed inset-0 z-[80] flex flex-col items-center justify-center px-6" style={{ background: 'var(--paper)' }} data-moment={seat}>
      <div className="relative" style={{ width: 320 * k, height: 132 * k, maxWidth: '100vw' }}>
        <div className="absolute left-1/2 top-0" style={{ width: 320, height: 132, transform: `translateX(-50%) scale(${k})`, transformOrigin: 'top center' }}>
{/* Your agent's ring is a line, never a fill: it draws itself around its place, then holds. */}
          <svg className="absolute inset-0" width={320} height={132} viewBox="0 0 320 132" style={{ overflow: 'visible' }} aria-hidden>
            <motion.circle cx={g[2]} cy={66} r={g[3] / 2 - 3} fill="none" stroke="var(--agent)" strokeWidth={6} strokeLinecap="round" pathLength={1} strokeDasharray="1 1" initial={{ strokeDashoffset: 1 }} animate={{ strokeDashoffset: 0 }} transition={{ duration: 0.6, ease: 'easeOut', delay: 0.2 }} transform={`rotate(-90 ${g[2]} 66)`} data-moment-ring />
          </svg>
          <motion.span className="absolute top-1/2 left-0 rounded-full" initial={{ x: from[0] - from[1] / 2, y: -from[1] / 2, width: from[1], height: from[1] }} animate={{ x: g[0] - g[1] / 2, y: -g[1] / 2, width: g[1], height: g[1] }} transition={{ type: 'spring', stiffness: 120, damping: 14, delay: 0.15 }} style={{ background: 'var(--ink)' }} />
        </div>
      </div>
      <motion.h2 initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ delay: 0.55, ...SPRING }} className="wide text-[36px] lg:text-[60px] text-center mt-4 leading-none">
        {line}
      </motion.h2>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.95 }} className="mt-4 max-w-[420px] text-center">
        <Voice size={20}>{says}</Voice>
      </motion.div>
    </motion.div>
  )
}

/** The least the record's paper spans, in dollars. */
const MIN_SPAN = 10

/** Two lines on one paper: your trades in ink, your agent's calls in magenta, from the same start. */
export function Beside({ r, height = 120, names = ['You', 'Calls'], units = ['trade', 'call'] }: { r: Record2; height?: number; names?: [string, string]; units?: [string, string] }) {
  const count = (n: number, u: string) => `${n} ${n === 1 ? u : `${u}s`}`
  const W = 340
  const H = height
  const all = [...r.you.curve, ...r.agent.curve, 0]
  // The paper spans at least $10 (about one stop at the first screen's trade), split around what's there, so a
  // first close of −$0.65 is a small dip and a stopped trade a real drop: the size of a move reads true.
  const pad = Math.max(0, MIN_SPAN - (Math.max(...all) - Math.min(...all))) / 2
  const lo = Math.min(...all) - pad
  const hi = Math.max(...all) + pad
  const span = hi - lo || 1
  const n = Math.max(r.you.curve.length, r.agent.curve.length, 2)
  const X = (i: number, _len: number) => 6 + (i / Math.max(1, n - 1)) * (W - 116)
  const Y = (p: number) => 12 + ((hi - p) / span) * (H - 24)
  const path = (c: number[]) => c.map((p, i) => `${i ? 'L' : 'M'}${X(i, c.length).toFixed(1)} ${Y(p).toFixed(1)}`).join(' ')
  const end = (c: number[]) => ({ x: X(c.length - 1, c.length), y: Y(c[c.length - 1] ?? 0) })
  const ye = end(r.you.curve)
  const ae = end(r.agent.curve)
  const close = Math.abs(ye.y - ae.y) < 30
  const yl = close ? (ye.y > ae.y ? ye.y + 12 : ye.y - 12) : ye.y
  const al = close ? (ye.y > ae.y ? ae.y - 12 : ae.y + 12) : ae.y
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ overflow: 'visible' }} role="img" aria-label={`${names[0]} ${signed(r.you.pnl)} in ${count(r.you.trades, units[0])}; ${names[1]} ${signed(r.agent.pnl)} in ${count(r.agent.trades, units[1])}.`}>
      <line x1={0} x2={W - 110} y1={Y(0)} y2={Y(0)} strokeDasharray="2 4" style={{ stroke: 'var(--ink-3)' }} />
      <path d={path(r.you.curve)} fill="none" strokeWidth={2.4} strokeLinejoin="round" pathLength={1} className="hx-draw" style={{ stroke: 'var(--ink)' }} />
      {r.agent.curve.length > 1 && <path d={path(r.agent.curve)} fill="none" strokeWidth={2.4} strokeLinejoin="round" pathLength={1} className="hx-draw" style={{ stroke: 'var(--agent)', animationDelay: '.5s' }} />}
      <circle cx={ye.x} cy={ye.y} r={6} style={{ fill: 'var(--ink)' }} />
      {r.agent.curve.length > 1 && <circle cx={ae.x} cy={ae.y} r={5.5} strokeWidth={3.4} style={{ fill: 'var(--paper)', stroke: 'var(--agent)' }} />}
      <g className="num" fontWeight={800}>
        <text x={ye.x + 14} y={yl - 2} fontSize={15} style={{ fill: 'var(--ink)' }}>
          {names[0]} {signed(r.you.pnl)}
        </text>
        <text x={ye.x + 14} y={yl + 12} fontSize={10.5} fontWeight={600} style={{ fill: 'var(--ink-3)' }}>
          {count(r.you.trades, units[0])}
        </text>
        {r.agent.curve.length > 1 && (
          <>
            <text x={ae.x + 14} y={al - 2} fontSize={15} style={{ fill: 'var(--agent)' }}>
              {names[1]} {signed(r.agent.pnl)}
            </text>
            <text x={ae.x + 14} y={al + 12} fontSize={10.5} fontWeight={600} style={{ fill: 'var(--ink-3)' }}>
              {count(r.agent.trades, units[1])}
            </text>
          </>
        )}
      </g>
    </svg>
  )
}

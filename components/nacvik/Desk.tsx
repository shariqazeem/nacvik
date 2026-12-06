'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { compact, held, pct, px, usd } from '@/lib/client/format'
import { useSteps } from '@/lib/client/agent'
import { feeRate } from '@/lib/client/real'
import { TokenIcon, useNow } from '@/components/kit'
import { tell } from '@/components/venue/bits'
import type { Closed, Pos } from '@/components/venue/store'
import type { Proposal } from '@/lib/client/agent'
import { fundingText, plain, useWide, venueName } from '@/components/venue/lib'
import { MarketPane } from '@/components/venue/Markets'
import type { Fan } from './Picture'
import { PictureArea, Under } from './PictureArea'
import { ProposalActions, ProposalCard, useCoaching, type Coaching } from './Proposal'
import { Ticket } from './Ticket'
import { TellMe } from './Push'
import { clock, cx, Dot, Ex, priceChecks, Ring, signed, SPRING, tone, Voice } from './bits'
import { JOBS, useHx, type JobKey } from './state'
import { Tabs } from './Frame'
import { Ladder, ReadyLine } from './Ready'
import { Six } from './AgentView'
import { useLessons } from './Replay'

/**
 * The desk: your trade as a sentence, the picture of what it can do in dollars, and your agent's work
 * beside it. Who holds the trade decides which side carries the weight. Every order is real USDC on your
 * Pacifica account, inside your limits; when one of your trades closes, the desk debriefs it.
 */
/**
 * On a desktop the picture takes what the screen has left after the sentence and the button, so a sentence
 * that wraps (a take profit added) or a chooser that opens shrinks the chart instead of sliding the reasons
 * under the sticky button. Their heights, and the market's head above the chart, go to CSS (--head-h, --you-h,
 * --ctl-h; globals.css) as they change.
 */
const AREAS = [
  ['head', '--head-h'],
  ['you', '--you-h'],
  ['controls', '--ctl-h'],
] as const
function useFitPicture() {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = root.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      for (const [area, name] of AREAS) {
        const n = el.querySelector<HTMLElement>(`:scope > [data-area="${area}"]`)
        if (n) el.style.setProperty(name, `${n.offsetHeight}px`)
      }
    }
    const ro = new ResizeObserver(measure)
    // The sentence and the button change places with an open trade's: watch whichever are there now.
    const watch = () => {
      ro.disconnect()
      el.querySelectorAll(AREAS.map(([area]) => `:scope > [data-area="${area}"]`).join(', ')).forEach(n => ro.observe(n))
      measure()
    }
    watch()
    const mo = new MutationObserver(watch)
    mo.observe(el, { childList: true })
    return () => {
      ro.disconnect()
      mo.disconnect()
    }
  }, [])
  return root
}

export function Desk() {
  const h = useHx()
  const { v } = h
  const wide = useWide()
  const open = v.positions().filter(p => p.marketId === v.marketId)
  const ex = h.example
  // The EXAMPLE states stand on their own: nothing of a live account joins them.
  const mine = ex ? null : (open.find(p => p.by === 'you') ?? null)
  const its = ex ? null : (open.find(p => p.by === 'agent') ?? null)
  const holding = mine ?? its
  const c = useCoaching()
  const pr = h.proposal
  const prKey = pr ? `${pr.account}:${pr.id}` : null
  // "Write my own trade instead" sets its question aside, until it asks something new.
  const [own, setOwn] = useState<string | null>(null)
  const asked = pr != null && !holding && own !== prKey
  const pick = v.pick
  const askedMarket = asked ? pr.marketId : null
  const marketId = v.marketId
  useEffect(() => {
    if (askedMarket && askedMarket !== marketId) pick(askedMarket)
  }, [askedMarket]) // eslint-disable-line react-hooks/exhaustive-deps
  const root = useFitPicture()
  const debrief = !ex && !holding && v.closed ? v.closed : null
  const [exDone, setExDone] = useState(false)
  return (
    <div ref={root} className="hx-desk px-4 lg:px-0" data-asked={asked ? '1' : undefined} data-open={holding ? '1' : undefined}>
      {wide && (
        <div data-area="list" className="min-w-0">
          <MarketPane />
        </div>
      )}
      <MarketHead wide={wide} />
      {!wide && !asked && (
        <div data-area="rel" className="min-w-0">
          <ReadyLine />
        </div>
      )}
      {asked ? <Asked p={pr} c={c} wide={wide} onOwn={() => setOwn(prKey)} /> : h.demo === 'closed' && !exDone ? <ExampleDebrief onNext={() => setExDone(true)} /> : ex ? <RealYou /> : holding ? <Position key={holding.key} p={holding} /> : debrief ? <Debrief key={`${debrief.symbol}-${debrief.at}`} c={debrief} /> : <Ticket />}
      <AgentSide wide={wide} said={pr ? null : c.reply} card={pr ? <ProposalCard key={prKey} p={pr} c={c} actions={wide || !asked} /> : null} />
      {wide && (
        <div data-area="under" className="min-w-0">
          <Under />
        </div>
      )}
    </div>
  )
}

/** The market you're on, as a venue shows it. On a phone it is one compact row; either way it opens the market sheet. */
function MarketHead({ wide }: { wide: boolean }) {
  const { v } = useHx()
  const m = v.market
  const funding = m ? (v.prices?.[m.id]?.funding ?? m.funding ?? null) : null
  const ch = v.change
  const change = ch != null && (
    <span className="num font-semibold whitespace-nowrap" style={{ color: tone(ch) }}>
      {ch > 0 ? '▲' : ch < 0 ? '▼' : ''} {pct(Math.abs(ch))} 24h
    </span>
  )
  if (!wide)
    return (
      <div data-area="head" className="min-w-0 h-[48px] flex items-center justify-between gap-2" style={{ borderBottom: '1px solid var(--line)' }}>
        <button data-market onClick={() => v.open('market')} className="press min-w-0 flex items-center gap-2 text-left h-full" aria-label="This market. Open it">
          {m ? <TokenIcon src={m.icon} symbol={m.symbol} size={24} /> : <span className="skel block w-[24px] h-[24px] !rounded-full" />}
          <span className="min-w-0 leading-none">
            <span className="flex items-center gap-1.5">
              <span className="sent text-[15px] whitespace-nowrap">{m ? venueName(m) : 'SOL-PERP'}</span>
              <svg width="9" height="9" viewBox="0 0 10 10" aria-hidden>
                <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="var(--ink-3)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <span className="flex items-baseline gap-1.5 mt-[3px] text-[12px] whitespace-nowrap">
              <span className="num font-semibold">{v.price != null ? px(v.price) : <span aria-hidden className="skel inline-block h-[10px] w-[44px] align-middle" />}</span>
              {ch != null && (
                <span className="num font-semibold" style={{ color: tone(ch) }}>
                  {ch > 0 ? '▲' : ch < 0 ? '▼' : ''} {pct(Math.abs(ch))}
                </span>
              )}
            </span>
          </span>
        </button>
        <Tabs />
      </div>
    )
  return (
    <div data-area="head" className="min-w-0">
      <div className="flex items-center gap-3.5">
        {m ? <TokenIcon src={m.icon} symbol={m.symbol} size={44} /> : <span className="skel block w-[44px] h-[44px] !rounded-full" />}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5">
            <h1 className="wide text-[26px] leading-none">{m ? venueName(m) : 'SOL-PERP'}</h1>
            {m?.kind === 'perp' && (
              <span className="num text-[12.5px] font-semibold px-2 h-[22px] rounded-[7px] flex items-center" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
                {m.maxLeverage}×
              </span>
            )}
          </div>
          <button onClick={() => v.open('market')} data-market className="press mt-1.5 text-[13.5px] num flex items-center gap-1.5" style={{ color: 'var(--ink-3)' }}>
            {m ? (
              <>
                {m.kind === 'perp' ? 'Perp · Solana mainnet' : 'Solana token · no perp to trade'} · Vol {compact(m.volume24h)} {m.kind === 'perp' ? `· Funding ${fundingText(funding)}/h` : ''} {m.minOrder != null ? `· Min $${m.minOrder}` : ''}
              </>
            ) : (
              <span aria-hidden className="skel inline-block h-[13px] w-[300px] max-w-full" />
            )}
            <svg width="8" height="10" viewBox="0 0 8 10" aria-hidden>
              <path d="M2 1.5 6 5 2 8.5" fill="none" stroke="var(--ink-3)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
        <div className="text-right shrink-0">
          <div className="wide num text-[28px] leading-none" data-price>
            {v.price != null ? px(v.price) : ''}
          </div>
          <div className="text-[13.5px] mt-1.5">{change}</div>
        </div>
      </div>
    </div>
  )
}

/** Your agent asks. Its card leads; your side is the answer: place it, skip it, or correct it. */
function Asked({ p, c, wide, onOwn }: { p: Proposal; c: Coaching; wide: boolean; onOwn: () => void }) {
  const { v } = useHx()
  const here = p.marketId === v.marketId
  const fan: Fan | null = here && v.price != null ? { who: 'agent', side: p.side, from: v.price, stop: p.stop, stopUsd: p.worstUsd, target: p.target, targetUsd: p.bestUsd, liq: null, margin: p.marginUsd, holding: false } : null
  return (
    <>
      <div data-area="you" className="min-w-0">
        <div className="text-[13px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
          <Dot size={8} /> It’s your call
        </div>
        <h1 className="sent text-[28px] leading-[1.15] mt-2">Place it, skip it, or correct it.</h1>
        <p className="text-[15.5px] leading-snug mt-3" style={{ color: 'var(--ink-2)' }}>
          A correction resizes this trade in front of you, and your agent keeps it as a rule in its Playbook.
        </p>
        <p className="text-[15.5px] leading-snug mt-2" style={{ color: 'var(--ink-2)' }}>
          Real USDC from your account. Only what you put in is at risk, and you can lose it.
        </p>
        <button type="button" data-own onClick={onOwn} className="press mt-4 h-11 px-4 rounded-full text-[14.5px] font-medium" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
          Write my own trade instead
        </button>
      </div>
      <PictureArea fan={fan} who="agent" />
      <div data-area="controls" className="min-w-0">{!wide && <ProposalActions p={p} c={c} />}</div>
    </>
  )
}

function livePnl(p: { side: 'long' | 'short'; entry: number; margin: number; lev: number }, mark: number | null, fee = 0) {
  if (mark == null) return 0
  return ((p.side === 'long' ? 1 : -1) * (p.margin * p.lev * (mark - p.entry))) / p.entry - fee
}
const money = (n: number) => usd(n).replace('.00', '')

/** What an open trade loses if its stop fills from here: the whole result at the stop, fees in. */
function worstOf(p: { side: 'long' | 'short'; entry: number; margin: number; lev: number; stop: number | null }, fees = 0) {
  if (p.stop == null) return -p.margin
  return Math.max(-p.margin, livePnl(p, p.stop) - fees)
}

/** An open trade on your account, yours or your agent's: the sentence becomes the PnL, and the picture keeps its slope. */
function Position({ p }: { p: Pos }) {
  const { v } = useHx()
  const now = useNow()
  const [closing, setClosing] = useState(false)
  const checked = priceChecks.get(p.marketId) ?? null
  const mark = p.real.mark ?? v.price
  const pnl = p.real.upnl ?? livePnl(p, mark)
  const long = p.side === 'long'
  const fees = p.margin * p.lev * feeRate(v.real) * 2
  const worst = worstOf(p, fees)
  const best = p.target != null ? livePnl(p, p.target, fees) : null
  const its = p.by === 'agent'
  const fan: Fan = { who: its ? 'agent' : 'you', side: p.side, from: p.entry, stop: p.stop, stopUsd: -worst, target: p.target, targetUsd: best, liq: p.liq, margin: p.margin, holding: true }
  const close = async () => {
    setClosing(true)
    try {
      await v.money.close(p.symbol)
      tell(`Closed: about ${signed(pnl - fees)} after fees.`, 'ok')
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Couldn’t close the trade.', 'error')
    } finally {
      setClosing(false)
    }
  }
  return (
    <>
      <div data-area="you" className="min-w-0">
        <div className="text-[13px] font-medium flex items-center gap-2" style={{ color: its ? 'var(--agent-ink)' : 'var(--ink-3)' }}>
          {its ? <Ring size={10} /> : <Dot size={8} />} {its ? 'Your agent’s trade' : 'Your trade'} · open {p.openedAt ? held(Math.max(0, now - p.openedAt)) : ''} {v.money.example && <Ex />}
        </div>
        <div className="wide num text-[52px] lg:text-[64px] leading-[1.02] mt-1" style={{ color: tone(pnl) }} data-pnl>
          {signed(pnl)}
        </div>
        <div className="text-[15.5px] font-medium mt-1.5 num">
          {long ? 'Long' : 'Short'} {p.symbol} · {money(p.margin)} at {p.lev}× · in at {px(p.entry)}
        </div>
        <p className="text-[15.5px] leading-snug num mt-2" style={{ color: 'var(--ink-2)' }} data-worst>
          Worst case from here <b className="font-semibold" style={{ color: 'var(--down)' }}>{signed(worst)}</b>
          {p.stop != null ? <>, if the stop at {px(p.stop)} fills.</> : <>: it has no stop, so only liquidation closes it.</>}
          {best != null && (
            <>
              {' '}
              Take profit at {px(p.target!)} makes <b className="font-semibold" style={{ color: 'var(--up)' }}>{signed(best)}</b>.
            </>
          )}
        </p>
        {its && p.real.who === 'agent' && (
          <p className="text-[14px] leading-snug mt-2" style={{ color: 'var(--agent-ink)' }}>
            Your agent placed it inside its limits. You can close it any time.
          </p>
        )}
        {checked && (
          <p className="text-[13px] leading-snug num mt-1.5" style={{ color: 'var(--ink-3)' }} data-price-check>
            Checked before the order: {p.symbol} {px(checked.pacifica)} on Nacvik{checked.coingecko != null ? `, ${px(checked.coingecko)} on CoinGecko` : ''}.
          </p>
        )}
      </div>
      <PictureArea fan={fan} who={its ? 'agent' : 'you'} />
      <div data-area="controls" className="min-w-0">
        <button data-close onClick={close} disabled={closing} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold num disabled:opacity-50" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
          {closing ? 'Closing…' : `${its ? 'Close its trade' : 'Close trade'} · ${signed(pnl)}`}
        </button>
        <p className="mt-1.5 text-center text-[12.5px] num" style={{ color: 'var(--ink-3)' }}>
          A market order for the whole position.
        </p>
      </div>
    </>
  )
}

/** Each closed trade plays back by itself once, in this browser. */
const PLAYED = 'nv-played'
const playedBefore = (id: number) => {
  try {
    return (JSON.parse(window.localStorage.getItem(PLAYED) ?? '[]') as number[]).includes(id)
  } catch {
    return false
  }
}
const markPlayed = (id: number) => {
  try {
    const ids = (JSON.parse(window.localStorage.getItem(PLAYED) ?? '[]') as number[]).filter(x => x !== id)
    window.localStorage.setItem(PLAYED, JSON.stringify([...ids.slice(-49), id]))
  } catch {}
}

type DebriefShown = {
  /** "Your stop filled after 30m". */
  how: string
  pnl: number
  /** The fill is read: the result is final, fees in. */
  final: boolean
  /** "Long SOL at 3× · $70.54 to $69.13 · fees $0.05". */
  line: string
  /** 'late': the exchange hasn't sent the fill after half a minute; said plainly, never a spinner that hangs. */
  agent: 'reading' | 'late' | 'watch' | 'learned'
  lines: string[]
  read: number
  onWatch: () => void
}

/** The result, how it ended, and your agent: reading the fill, then "Watch it back with me.", then what it learned. */
function DebriefBody({ s }: { s: DebriefShown }) {
  return (
    <div data-area="you" className="min-w-0" data-debrief>
      <div className="text-[13px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
        <Dot size={8} /> {s.how}
      </div>
      <motion.div initial={{ scale: 1.12 }} animate={{ scale: 1 }} transition={SPRING} className="wide num text-[52px] lg:text-[64px] leading-[1.02] mt-1 origin-left" style={{ color: tone(s.pnl) }} data-result>
        {s.final ? '' : '≈ '}
        {signed(s.pnl)}
      </motion.div>
      <div className="text-[15.5px] font-medium mt-1.5 num">{s.line}</div>
      <div className="mt-4 rounded-[18px] px-4 py-3.5" style={{ background: 'var(--panel)' }} data-took>
        <div className="text-[13px] font-semibold flex items-center gap-2" style={{ color: 'var(--agent-ink)' }}>
          <Ring size={11} live={s.agent === 'reading'} /> {s.agent === 'learned' ? 'Your agent learned' : 'Your agent'}
        </div>
        {s.agent === 'reading' ? (
          <div className="mt-2 grid gap-2">
            <Voice size={17}>Closed. I’m reading the fill.</Voice>
            <span className="skel block h-[3px] w-[96px]" />
          </div>
        ) : s.agent === 'late' ? (
          <div className="mt-2">
            <Voice size={17}>The exchange hasn’t sent this fill yet. It joins your record, and your replay, the moment it does.</Voice>
          </div>
        ) : s.agent === 'watch' ? (
          <div className="mt-2">
            <Voice size={17}>Closed. Watch it back with me.</Voice>
            <button type="button" onClick={s.onWatch} className="press mt-3 h-[44px] px-4 rounded-full text-[15px] font-semibold flex items-center gap-2.5" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }} data-watch>
              <svg width="11" height="12" viewBox="0 0 11 12" aria-hidden>
                <path d="M1 1.2v9.6L10 6z" fill="var(--ink)" />
              </svg>
              Watch the replay
            </button>
          </div>
        ) : (
          <div className="mt-2 grid gap-1.5">
            {s.lines.length ? (
              s.lines.map((l, i) => (
                <Voice key={i} size={16.5}>
                  {plain(l)}
                </Voice>
              ))
            ) : (
              <Voice size={16.5}>A clean one: a stop set with the trade, and nothing I’d change.</Voice>
            )}
            <div className="mt-1 flex items-center justify-between gap-3">
              <p className="text-[13px] num" style={{ color: 'var(--ink-3)' }}>
                {s.read > 0 ? `It has read ${s.read} of your trades.` : ''}
              </p>
              <button type="button" onClick={s.onWatch} className="press h-9 -mr-1 px-1 text-[13.5px] font-semibold flex items-center gap-1.5 shrink-0" data-watch-again>
                <svg width="9" height="10" viewBox="0 0 11 12" aria-hidden>
                  <path d="M1 1.2v9.6L10 6z" fill="var(--ink)" />
                </svg>
                Watch again
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** A new lesson plays by itself once: a beat on the result, then the lights go down. Only while you're here to see it. */
function useAutoplay(id: string | null, play: () => void, done: () => boolean) {
  const h = useHx()
  useEffect(() => {
    if (id == null || done()) return
    const t = setTimeout(() => {
      if (document.visibilityState !== 'visible' || h.view !== 'desk' || h.sheet || h.replay) return
      play()
    }, 1700)
    return () => clearTimeout(t)
  }, [id]) // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * The debrief, after one of your trades closes: the result, how it ended, then your agent: "Closed. Watch
 * it back with me." Once the fill is read (a few seconds), the trade plays back by itself, once, on its real
 * candles; after that its note stays here, and the replay is one tap away.
 */
function Debrief({ c }: { c: Closed }) {
  const h = useHx()
  const { v } = h
  const lesson = v.lessonOf(c)
  const now = useNow()
  const offer = useAskOffer()
  const id = lesson?.id ?? null
  const [watched, setWatched] = useState(() => id != null && playedBefore(id))
  useEffect(() => {
    if (id != null && playedBefore(id)) setWatched(true)
  }, [id])
  const watch = (fresh: boolean) => {
    if (id == null) return
    markPlayed(id)
    setWatched(true)
    h.setReplay({ kind: 'trade', id, fresh })
  }
  useAutoplay(id == null ? null : String(id), () => watch(true), () => id == null || playedBefore(id))
  const how = lesson ? (lesson.reason === 'stop' ? 'Your stop filled' : lesson.reason === 'target' ? 'Your take profit filled' : lesson.reason === 'liquidated' ? 'Liquidated' : 'You closed it') : c.how === 'you' ? 'You closed it' : 'It closed'
  const s: DebriefShown = {
    how: lesson ? `${how} after ${held(Math.max(0, (lesson.closed_at ?? lesson.opened_at) - lesson.opened_at))}` : how,
    pnl: lesson?.pnl ?? c.pnl,
    final: Boolean(lesson),
    line: `${c.side === 'long' ? 'Long' : 'Short'} ${c.symbol} at ${lesson?.leverage ?? c.lev}× · ${lesson ? `${px(lesson.entry)} to ${lesson.exit != null ? px(lesson.exit) : px(c.entry)} · fees ${usd((lesson.fee_open ?? 0) + (lesson.fee_close ?? 0))}` : `in at ${px(c.entry)} · estimate, fees in`}`,
    agent: !lesson ? (now - c.at > 30 ? 'late' : 'reading') : watched ? 'learned' : 'watch',
    lines: lesson?.note ? [...lesson.note.bad, ...lesson.note.good].slice(0, 2) : [],
    read: h.learned?.trades ?? v.me?.you.stats.trades ?? 0,
    onWatch: () => watch(!watched),
  }
  return (
    <>
      <DebriefBody s={s} />
      <PictureArea fan={null} />
      <div data-area="controls" className="min-w-0">
        {offer ? (
          <div className="grid gap-2" data-debrief-hold>
            <AskOffer />
            <button data-next onClick={() => v.setClosed(null)} className="press w-full h-[48px] rounded-[16px] text-[15.5px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1.5px var(--line)' }}>
              Write the next trade
            </button>
          </div>
        ) : (
          <button data-next onClick={() => v.setClosed(null)} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
            Write the next trade
          </button>
        )}
      </div>
    </>
  )
}

/**
 * The same moment as an example (?demo=closed): a long on real SOL candles that hit its stop, labelled
 * Example, with no money. "Watch it back with me." plays the lesson on its real chart.
 */
function ExampleDebrief({ onNext }: { onNext: () => void }) {
  const h = useHx()
  const { lessons } = useLessons(true)
  const t = lessons.find(l => l.key === 'ex-stop') ?? lessons.find(l => l.reason === 'stop') ?? null
  const [watched, setWatched] = useState(false)
  const watch = () => {
    if (!t) return
    setWatched(true)
    h.setReplay({ kind: 'lesson', key: t.key })
  }
  useAutoplay(t?.key ?? null, watch, () => watched)
  if (!t)
    return (
      <div data-area="you" className="min-w-0">
        <span className="skel block h-[52px] w-[60%]" />
      </div>
    )
  const s: DebriefShown = {
    how: `Your stop filled after ${held(Math.max(0, t.closedAt - t.openedAt))}`,
    pnl: t.pnl,
    final: true,
    line: `Long ${t.symbol} at ${t.leverage}× · ${px(t.entry)} to ${px(t.exit ?? t.entry)} · fees ${usd(t.fees)}`,
    agent: watched ? 'learned' : 'watch',
    lines: ['Your stop held the loss to the amount you chose.'],
    read: 0,
    onWatch: watch,
  }
  return (
    <>
      <DebriefBody s={s} />
      <PictureArea fan={null} />
      <div data-area="controls" className="min-w-0">
        <button data-next onClick={onNext} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
          Write the next trade
        </button>
      </div>
    </>
  )
}

/** While the calls' share of today's Claude budget is spent, your agent makes no calls. Say so, with the time it's back. */
export function Paused({ className = '' }: { className?: string }) {
  const h = useHx()
  const now = useNow()
  const until = h.example ? null : (h.v.me?.aiPausedUntil ?? null)
  if (until == null || until <= now) return null
  const d = new Date(until * 1000)
  const at = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
  return (
    <p className={cx('text-[13.5px] leading-snug font-medium', className)} style={{ color: 'var(--ink-2)' }} data-paused role="status">
      Your agent’s calls pause until {at} UTC: today’s share of Claude for calls is used. Real money keeps its own.
    </p>
  )
}

/** True when the hold can be offered here: your agent has earned asking you first, your money is ready, and it is off. */
export function useAskOffer() {
  const h = useHx()
  const { v } = h
  return !h.example && v.signedIn && !v.guest && h.seat === 'you' && Boolean(h.gates?.canAsk) && h.lockedFor('together') == null
}

/**
 * Once your agent's calls have earned it: the offer, in the flow. It leads to the evidence (its calls replayed,
 * a stop on every one, no money beside every result), and the hold to let it ask lives there, beside them.
 * Nothing starts from here.
 */
export function AskOffer({ compact = false }: { compact?: boolean }) {
  const h = useHx()
  const n = h.gates?.calls ?? 0
  return (
    <div className="min-w-0" data-ask-offer>
      <p className={cx('leading-snug', compact ? 'text-[14px] mb-2' : 'text-[15px] mb-2 text-center')} style={{ color: 'var(--ink-2)' }}>
        <b className="font-semibold" style={{ color: 'var(--ink)' }}>{n ? `${n} calls, no money.` : 'Its calls are in.'}</b> It can ask you before each real trade now.
      </p>
      <button type="button" onClick={() => h.go('pass')} className={cx('press w-full font-semibold flex items-center justify-center gap-2.5', compact ? 'h-[48px] rounded-[16px] text-[15.5px]' : 'h-[56px] rounded-[20px] text-[16px]')} style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-see-evidence>
        <Ring size={12} color="var(--on-ink)" /> See its calls, then decide
      </button>
    </div>
  )
}

/** Your side when your agent holds some of the work (EXAMPLE states). */
function RealYou() {
  const h = useHx()
  const { v } = h
  const p = h.agentPos
  const pnl = p ? livePnl(p, v.price, 0.05) : 0
  const resting = h.seat !== 'you'
  const worst = p ? worstOf(p, 0.1) : 0
  const fan: Fan | null = p ? { who: 'agent', side: p.side, from: p.entry, stop: p.stop, stopUsd: -worst, target: p.target, targetUsd: livePnl(p, p.target, 0.1), liq: null, margin: p.margin, holding: true } : null
  return (
    <>
      <div data-area="you" className="min-w-0">
        <div className="text-[13px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
          <Dot size={8} /> {resting ? (h.seat === 'agent' ? 'You’re not trading' : 'You said yes') : 'It’s in your hands'} <Ex />
        </div>
        {p ? (
          <>
            <div className="wide num text-[52px] lg:text-[64px] leading-[1.02] mt-1" style={{ color: tone(pnl) }} data-pnl>
              {signed(pnl)}
            </div>
            <div className="text-[15.5px] font-medium mt-1.5 num">
              Your USDC · its SOL long, ${p.margin} at {p.lev}×
            </div>
            <p className="text-[15.5px] leading-snug num mt-2" style={{ color: 'var(--ink-2)' }} data-worst>
              Worst case from here <b className="font-semibold" style={{ color: 'var(--down)' }}>{signed(worst)}</b>, if its stop at {px(p.stop)} fills.
            </p>
          </>
        ) : (
          <h1 className="sent text-[24px] lg:text-[28px] leading-[1.18] mt-2">{resting ? 'Nothing open. It’s waiting for a setup your strategy would take.' : `${h.relation.first.text} ${h.relation.second.text}`}</h1>
        )}
        <div className="mt-3 hidden lg:block">
          <Limits today={h.today} edit={false} />
        </div>
      </div>
      <PictureArea fan={fan} who="agent" />
      <div data-area="controls" className="min-w-0">
        {resting ? (
          <button data-takeback onClick={() => h.setSeat('you')} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold flex items-center justify-center gap-2.5" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)', background: 'var(--paper)' }}>
            <Dot size={11} /> Take it back
          </button>
        ) : (
          <button onClick={() => h.setSheet('agent')} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold flex items-center justify-center gap-2.5" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
            <Ring size={13} /> Open your agent
          </button>
        )}
        <p className="mt-1.5 text-[12.5px] text-center" style={{ color: 'var(--ink-3)' }}>
          One tap switches it off. Withdrawals go to your own wallet.
        </p>
      </div>
    </>
  )
}

const share = (f: number) => `${(f * 100).toFixed(f * 100 < 1 ? 1 : 0)}%`

/**
 * Both sets of limits, drawn as what stays in your hands: yours for the whole account (what one trade may
 * lose at its stop, the most leverage, where your day stops), and your agent's, always inside yours. With
 * how much of today's stop is used.
 */
export function Limits({ today, edit = true }: { today?: number; edit?: boolean }) {
  const { v } = useHx()
  const mine = v.real.mine.now
  const next = v.real.mine.next
  const A = v.real.limits
  const equity = v.real.account?.equity ?? 0
  const perTrade = equity > 0 ? Math.floor(equity * mine.riskPct * 100) / 100 : null
  const dayStop = v.real.today.stopUsd
  const lost = Math.max(0, -(today ?? 0))
  const k = dayStop ? Math.min(1, lost / dayStop) : 0
  const stopped = v.real.today.mineStopped
  const agentStopped = v.real.today.stopped && !stopped
  const looser = next ? (Object.keys(next).filter(x => x !== 'from') as (keyof typeof mine)[]) : []
  return (
    <div className="rounded-[18px] px-4 py-3.5" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }} data-limits>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] font-semibold flex items-center gap-2">
          <Dot size={8} /> Your limits
        </span>
        {today != null && (
          <span className="text-[13px] font-semibold num" style={{ color: tone(today) }}>
            today {signed(today)}
          </span>
        )}
      </div>
      <div className="grid grid-cols-3 gap-2 mt-3 num">
        {[
          [share(mine.riskPct), perTrade != null ? `${usd(perTrade)} a trade, at its stop` : 'of the account a trade, at its stop'],
          [`${mine.maxLeverage}×`, 'leverage at most'],
          [`−${share(mine.dailyPct)}`, dayStop != null ? `−${usd(dayStop)} ends your day` : 'of the account ends your day'],
        ].map(([n, kk]) => (
          <div key={kk}>
            <div className="strong text-[19px] leading-none">{n}</div>
            <div className="text-[11.5px] mt-1 leading-tight font-medium" style={{ color: 'var(--ink-3)' }}>
              {kk}
            </div>
          </div>
        ))}
      </div>
      <p className="text-[12.5px] mt-2.5 leading-snug" style={{ color: 'var(--ink-2)' }}>
        A stop on every order, yours and your agent’s. The server checks each one before it’s placed.
      </p>
      {looser.length > 0 && next && (
        <p className="text-[12.5px] mt-1.5 leading-snug num" style={{ color: 'var(--ink-3)' }} data-looser>
          From 00:00 UTC: {looser.map(x => (x === 'maxLeverage' ? `${next[x]}×` : x === 'riskPct' ? `${share(next[x] ?? 0)} a trade` : `−${share(next[x] ?? 0)} a day`)).join(', ')}.
        </p>
      )}
      <div className="mt-3 pt-3 flex items-start justify-between gap-3" style={{ borderTop: '1px solid var(--line)' }}>
        <span className="text-[13px] font-semibold flex items-center gap-2 shrink-0" style={{ color: 'var(--agent-ink)' }}>
          <Ring size={10} /> Your agent
        </span>
        <span className="num text-[13px] font-medium text-right" style={{ color: 'var(--agent-ink)' }}>
          {v.real.size.words.size} · {Math.min(A.maxLeverage, mine.maxLeverage)}× · −{usd(v.real.today.agentStopUsd ?? A.dailyLossUsd ?? 10).replace('.00', '')} a day · always inside yours
        </span>
      </div>
      {today != null && dayStop != null && (
        <div className="mt-3" data-limits-today>
          <div className="h-[6px] rounded-full overflow-hidden" style={{ background: 'var(--line)' }}>
            <div className="h-full rounded-full" style={{ width: `${Math.max(k * 100, lost > 0 ? 3 : 0)}%`, background: 'var(--ink)', transition: 'width .5s ease' }} />
          </div>
          <div className="text-[12.5px] mt-1.5 num" style={{ color: stopped || agentStopped ? 'var(--ink)' : 'var(--ink-2)', fontWeight: stopped || agentStopped ? 600 : 400 }}>
            {stopped ? 'Your day stop is reached. Trading opens again at 00:00 UTC.' : agentStopped ? 'Your agent’s day stop is reached. You can still trade.' : `${usd(lost)} of your ${usd(dayStop)} day stop used today.`}
          </div>
        </div>
      )}
      {edit && v.signedIn && !v.guest && (
        <button type="button" onClick={() => v.open('limits')} data-change-limits className="press mt-3 h-9 px-3.5 rounded-full text-[13.5px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
          Change your limits
        </button>
      )}
    </div>
  )
}

/** Short, true status for a job, used on the desk and on the agent's page. */
export function useJobLine() {
  const h = useHx()
  const { v } = h
  const g = h.gates
  const need = g?.need ?? h.learned?.needed ?? 5
  return (k: JobKey): string => {
    const its = h.jobs[k] === 'agent'
    if (k === 'read') return h.read?.support || h.read?.resistance ? `${[h.read?.support, h.read?.resistance].filter(Boolean).length === 1 ? '1 level' : '2 levels'} on ${v.market?.symbol ?? 'SOL'}, 1h` : 'reading the 1h chart'
    if (k === 'notice') return its ? `${Math.max(v.noted, h.example ? 41 : 1)} noted about how you trade` : 'starts with your first trade'
    if (k === 'learn') return its ? `your strategy, ${h.learned?.strategy?.lines?.length ?? h.learned?.strategy?.rules.length ?? 0} rules` : `${need} more ${need === 1 ? 'trade' : 'trades'} and it writes your strategy`
    if (k === 'propose') return its ? (h.proposal ? 'asking you now' : 'when your strategy fits') : g?.strategy ? `its calls: ${Math.min(g.calls, g.callsToAsk)} of ${g.callsToAsk}` : 'yours'
    if (k === 'place') return its ? 'inside your limits' : h.seat === 'together' ? (g ? `you say yes · ${Math.min(g.approved, g.approvedToAuto)} of ${g.approvedToAuto}` : 'yours: you say yes') : 'yours'
    if (k === 'manage') return its ? (h.agentPos ? 'holding, stop set' : 'stop on every order') : 'yours'
    if (k === 'close') return its ? 'at its stop or take profit' : 'yours'
    return its ? 'after every trade' : 'starts with your first close'
  }
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, '0')}`

export function useAgentNow(scope: 'market' | 'all' = 'market', said: string | null = null) {
  const h = useHx()
  const { v } = h
  const now = useNow()
  const log = useSteps({ limit: scope === 'all' ? 40 : 12 })
  const open = v.positions().filter(p => scope === 'all' || p.marketId === v.marketId)
  const mine = h.example ? null : (open.find(p => p.by === 'you') ?? null)
  const its = h.example ? null : (open.find(p => p.by === 'agent') ?? null)
  // Its call on this market (a trade with no money), when it has one open.
  const call = h.example ? null : ((v.me?.agent.open ?? []).find(p => scope === 'all' || p.market_id === v.marketId) ?? null)
  const steps: AnyStep[] = h.example ? h.steps : (log.data?.steps ?? [])
  const nextAt = h.example ? null : (log.data?.nextLookAt ?? null)
  const left = nextAt != null ? Math.max(0, nextAt - now) : null
  const note = v.noticed[0]?.text
  const deb = scope === 'market' ? v.closed : null
  const lesson = deb ? v.lessonOf(deb) : null
  const itsPnl = its ? (its.real.upnl ?? livePnl(its, its.real.mark ?? v.price)) : 0
  const itsWorst = its ? worstOf(its) : 0
  const callPnl = call ? (call.upnl ?? 0) : 0
  const fresh = steps[0] && now - steps[0].at < 900 ? steps[0] : null
  const ex = h.example
  const pr = h.proposal
  const strategy = Boolean(h.learned?.strategy)
  const state = pr ? 'asking' : ex ? (h.seat === 'you' ? 'making calls' : h.agentPos ? 'trading' : 'waiting') : its ? 'trading' : h.seat === 'together' ? 'asks first' : h.seat === 'agent' ? 'looking' : strategy ? 'making calls' : 'learning'
  const text =
    said ??
    (pr
      ? pr.why
      : ex
        ? (h.steps[0]?.text ?? h.readText)
        : deb
          ? lesson
            ? (lesson.note?.bad[0] ?? lesson.note?.good[0] ?? 'Debriefed. I’ve added it to what I know about how you trade.')
            : 'Reading the fill. Then it goes into what I know about how you trade.'
          : (note ??
            (its
              ? `I’m ${its.side} ${its.symbol} from ${px(its.entry)} with your USDC, ${signed(itsPnl)} so far. Worst case from here ${signed(itsWorst)}.`
              : mine
                ? `I’m watching with you.${mine.stop == null ? ' There’s no stop on this one.' : v.price != null ? ` Your stop is ${pct(Math.abs(v.price - mine.stop) / v.price, { dp: 1 })} away.` : ''}`
                : call
                  ? `My call: ${call.side} ${call.symbol} from ${px(call.entry)}, ${signed(callPnl)} so far. No money on it.`
                  : (fresh?.text ?? h.readText))))
  const job: JobKey = pr ? 'propose' : ex ? (h.steps[0]?.job ?? 'read') : deb ? 'debrief' : note ? 'notice' : its ? 'manage' : mine ? 'notice' : call ? 'propose' : (fresh?.job ?? 'read')
  const verb = JOBS.find(j => j.key === job)?.verb ?? 'Reads'
  const waiting = v.loading && !h.example
  return { state, text, job, verb, steps, left, waiting, mine, its, call, itsPnl, itsWorst }
}
export type AnyStep = { at: number; job: JobKey; text: string; money?: number; skipped?: boolean; by?: 'claude' | 'rules' }

/**
 * How far your agent has come, as one line of beads: your trades toward its strategy, then its calls toward
 * asking you first, then the real trades you said yes to toward trading on its own.
 */
export function Earned({ className = '' }: { className?: string }) {
  const h = useHx()
  const g = h.gates
  const have = h.learned?.trades ?? h.v.me?.you.stats.trades ?? 0
  let n = 0
  let of = 5
  let words = ''
  let ring = true
  if (!g?.strategy) {
    const need = Math.max(1, g?.need ?? h.learned?.needed ?? 5)
    of = Math.min(8, have + need)
    n = Math.min(of, have)
    words = `${need} more of your trades to its strategy`
    ring = false
  } else if (g.calls < g.callsToAsk) {
    of = g.callsToAsk
    n = g.calls
    words = `${g.calls} of ${g.callsToAsk} calls to ask you first`
  } else if (h.seat === 'together' && g.approved < g.approvedToAuto) {
    of = g.approvedToAuto
    n = g.approved
    words = `${g.approved} of ${g.approvedToAuto} real trades to trade on its own`
  } else
    return (
      <span className={cx('text-[13px] font-medium', className)} style={{ color: 'var(--agent-ink)' }}>
        {h.seat === 'you' ? (g.canAsk ? 'It has earned asking you first' : 'It wrote your strategy') : h.seat === 'together' ? 'It asks before every trade' : 'It trades inside your limits'}
      </span>
    )
  return (
    <span className={cx('flex items-center gap-2 min-w-0', className)} data-earned>
      <span className="flex gap-1 shrink-0" aria-hidden>
        {Array.from({ length: of }).map((_, i) =>
          ring ? (
            <span key={i} className="block w-[9px] h-[9px] rounded-full" style={i < n ? { boxShadow: 'inset 0 0 0 2.6px var(--agent)' } : { boxShadow: 'inset 0 0 0 1.5px var(--agent-line)' }} />
          ) : (
            <span key={i} className="block w-[9px] h-[9px] rounded-full" style={i < n ? { background: 'var(--ink)' } : { boxShadow: 'inset 0 0 0 1.5px var(--ink-3)' }} />
          ),
        )}
      </span>
      <span className="text-[13px] font-medium num truncate" style={{ color: 'var(--agent-ink)' }}>
        {words}
      </span>
    </span>
  )
}

/** What your agent is doing, in two or three plain words, by the step it's on. */
const DOING: Record<JobKey, string> = {
  read: 'reads the chart',
  notice: 'noticed',
  learn: 'learns',
  propose: 'its call',
  place: 'placed',
  manage: 'watches',
  close: 'closed',
  debrief: 'learns from your trade',
}

/**
 * Your agent's voice, under the chart. On a phone: its name and what it's doing, one sentence in its own
 * voice, and what it needs next; the whole line opens its sheet. On a wide screen it is the column to the
 * fold: who does what, its voice, the six skills and today. When it asks, the band is its card.
 */
function AgentSide({ wide, said, card }: { wide: boolean; said: string | null; card: ReactNode }) {
  const h = useHx()
  const { v } = h
  const { text, job, steps, left, waiting } = useAgentNow('market', said)
  const doing = job === 'propose' && h.proposal ? 'asks you' : job === 'manage' && h.v.positions().some(p => p.by === 'you') ? 'watches with you' : DOING[job]

  const head = (
    <div className="flex items-center justify-between gap-3">
      <span className={cx('flex items-center gap-2 min-w-0 font-medium', wide ? 'text-[14px]' : 'text-[13px]')} style={{ color: 'var(--ink-3)' }} data-agent-label>
        <span ref={v.anchor} className="inline-flex">
          <motion.span key={v.pulse} initial={{ scale: v.pulse ? 1.6 : 1 }} animate={{ scale: 1 }} transition={SPRING} className="inline-flex">
            <Ring size={wide ? 14 : 12} live />
          </motion.span>
        </span>
        <span className="truncate">
          <span className="font-semibold" style={{ color: 'var(--agent)' }}>
            Your agent
          </span>{' '}
          · <span data-step>{doing}</span>
        </span>
        {h.example && <Ex />}
      </span>
      {left != null && (
        <span className="text-[12.5px] font-medium num whitespace-nowrap" style={{ color: 'var(--ink-3)' }} data-next-look>
          {left > 0 ? `Next look in ${mmss(left)}` : 'Looking now'}
        </span>
      )}
    </div>
  )
  const says = (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={text} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.22 }} data-agent-says>
        {waiting || !text ? (
          <span className="grid gap-2 py-1">
            <span className="skel block h-[14px] w-[92%]" />
            <span className="skel block h-[14px] w-[64%]" />
          </span>
        ) : (
          <Voice size={wide ? 20 : 17.5}>{text}</Voice>
        )}
      </motion.div>
    </AnimatePresence>
  )
  // The hold is offered here too, whenever its calls have earned it and your agent is off (the debrief carries its own).
  const offer = useAskOffer() && !v.closed && !card

  if (!wide && card)
    return (
      <aside data-area="agent" className="min-w-0 rounded-[22px] px-4 pt-3.5 pb-4 mt-1" style={{ background: 'var(--panel)' }}>
        {card}
      </aside>
    )
  if (!wide)
    return (
      <aside data-area="agent" className="min-w-0" data-agent-line>
        <button type="button" onClick={() => h.setSheet('agent')} className="press block w-full text-left" aria-label="Your agent. Open its sheet">
          {head}
          <div className="mt-1.5 min-h-[50px]">{says}</div>
          <span className="mt-1 flex items-center justify-between gap-3 text-[13px] num font-medium" style={{ color: 'var(--ink-2)' }} data-agent-next>
            <span className="min-w-0">{h.relation.next}</span>
            <svg width="7" height="11" viewBox="0 0 8 12" aria-hidden className="shrink-0">
              <path d="M2 1.5 6.5 6 2 10.5" fill="none" stroke="var(--ink-3)" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </button>
        <Paused className="mt-2" />
        {offer && (
          <div className="mt-3 rounded-[18px] p-3.5" style={{ background: 'var(--panel)' }}>
            <AskOffer compact />
          </div>
        )}
        {!h.example && h.seat === 'together' && <TellMe quiet className="mt-2.5" />}
      </aside>
    )

  return (
    <aside data-area="agent" className="min-w-0 flex flex-col" data-agent-column>
      <Ladder />
      <div className="mt-4 pt-4" style={{ borderTop: '1px solid var(--line)' }}>
        {head}
        {card ? <div className="mt-4">{card}</div> : <div className="mt-2.5 min-h-[84px]">{says}</div>}
      </div>
      <Paused className="mt-3" />
      {offer && (
        <div className="mt-4 rounded-[18px] p-4" style={{ background: 'var(--panel)' }}>
          <AskOffer compact />
        </div>
      )}
      {!h.example && h.seat === 'together' && !card && <TellMe quiet className="mt-4" />}
      {!card && (
        <div className="mt-6">
          <Six compact />
        </div>
      )}
      <div className={card ? 'hidden' : 'mt-6'}>
        <div className="text-[13px] font-semibold mb-1 flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
          Today {h.example && <Ex />}
        </div>
        {steps.length ? (
          steps.slice(0, 3).map((s, i) => (
            <div key={i} className="flex gap-3 py-1.5 text-[14.5px] leading-snug" data-step-row>
              <span className="num w-11 shrink-0 font-medium" style={{ color: 'var(--ink-3)' }}>
                {clock(s.at)}
              </span>
              <span style={{ color: s.skipped ? 'var(--ink-3)' : 'var(--ink-2)' }}>
                {s.text}
                {s.money != null && (
                  <b className="font-semibold num" style={{ color: tone(s.money) }}>
                    {' '}
                    {signed(s.money)}
                  </b>
                )}
              </span>
            </div>
          ))
        ) : v.habits.length ? (
          v.habits.slice(0, 2).map(hb => (
            <Voice key={hb.key} size={15.5} className="py-1">
              {hb.text}
            </Voice>
          ))
        ) : (
          <p className="text-[14px] leading-snug" style={{ color: 'var(--ink-2)' }}>
            Nothing yet. Each thing it reads, notices or calls lands here with its time.
          </p>
        )}
      </div>
      <button type="button" onClick={() => h.setSheet('agent')} className="press mt-5 h-11 rounded-[14px] text-[15px] font-semibold self-start px-4 flex items-center gap-2" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-open-agent>
        <Ring size={11} /> Open your agent
      </button>
    </aside>
  )
}

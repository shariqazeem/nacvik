'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { PositionView } from '@/lib/views'
import { cleanCheck, RULE_TEXT, type TradeFacts } from '@/lib/graduation/rules'
import { compact, held, pct, px, usd } from '@/lib/client/format'
import { useTrade } from '@/lib/client/hooks'
import { useSteps } from '@/lib/client/agent'
import { TokenIcon, useNow } from '@/components/kit'
import { asView } from '@/components/venue/data'
import { Sheet, tell } from '@/components/venue/bits'
import type { Pos } from '@/components/venue/store'
import type { Proposal } from '@/lib/client/agent'
import { fundingText, useWide, venueName } from '@/components/venue/lib'
import { MarketPane } from '@/components/venue/Markets'
import type { Fan } from './Picture'
import { PictureArea, Under } from './PictureArea'
import { ProposalActions, ProposalCard, useCoaching, type Coaching } from './Proposal'
import { Ticket } from './Ticket'
import { TellMe } from './Push'
import { clock, cx, Dot, Ex, HoldButton, priceChecks, Ring, signed, SPRING, tone, Voice } from './bits'
import { JOBS, useHx, type JobKey } from './state'

/**
 * The desk: your trade as a sentence, the picture of what it can do in dollars, and your agent's work
 * beside it. Who holds the trade decides which side carries the weight.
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
  const account = h.money === 'real' && !h.example ? 'real' : 'practice'
  const open = v.positions(account).filter(p => p.marketId === v.marketId)
  const ex = h.example && h.money === 'real'
  // The EXAMPLE states stand on their own: a practice trade you left open doesn't join them.
  const mine = ex ? null : (open.find(p => p.by === 'you') ?? null)
  const its = ex ? null : (open.find(p => p.by === 'agent') ?? null)
  const c = useCoaching()
  const pr = h.proposal
  const prKey = pr ? `${pr.account}:${pr.id}` : null
  // "Write my own trade instead" sets its question aside, until it asks something new.
  const [own, setOwn] = useState<string | null>(null)
  const asked = pr != null && !mine && own !== prKey
  const pick = v.pick
  const askedMarket = asked ? pr.marketId : null
  const marketId = v.marketId
  useEffect(() => {
    if (askedMarket && askedMarket !== marketId) pick(askedMarket)
  }, [askedMarket]) // eslint-disable-line react-hooks/exhaustive-deps
  const root = useFitPicture()
  return (
    <div ref={root} className="hx-desk px-4 lg:px-0" data-asked={asked ? '1' : undefined} data-open={mine ? '1' : undefined}>
      {wide && (
        <div data-area="list" className="min-w-0">
          <MarketPane />
        </div>
      )}
      <MarketHead wide={wide} />
      {asked ? <Asked p={pr} c={c} wide={wide} onOwn={() => setOwn(prKey)} /> : ex ? <RealYou /> : mine ? <Position key={mine.key} p={mine} /> : v.debrief ? <Debrief p={v.debrief} /> : <Ticket />}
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
      <button data-area="head" data-market onClick={() => v.open('market')} className="press min-w-0 w-full h-[44px] flex items-center gap-2.5 text-left" style={{ borderBottom: '1px solid var(--line)' }} aria-label="This market. Open it">
        {m ? <TokenIcon src={m.icon} symbol={m.symbol} size={26} /> : <span className="skel block w-[26px] h-[26px] !rounded-full" />}
        <span className="sent text-[16px] leading-none">{m ? venueName(m) : 'SOL-PERP'}</span>
        {m?.kind === 'perp' && (
          <span className="num text-[11.5px] font-semibold px-1.5 h-[18px] rounded-[6px] flex items-center" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
            {m.maxLeverage}×
          </span>
        )}
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
          <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="var(--ink-3)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <span className="ml-auto flex items-baseline gap-2.5 text-[13px]">
          <span className="num sent text-[17px]">{v.price != null ? px(v.price) : <span aria-hidden className="skel inline-block h-[14px] w-[58px] align-middle" />}</span>
          {change || <span aria-hidden className="skel inline-block h-[12px] w-[72px] align-middle" />}
        </span>
      </button>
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
                {m.kind === 'perp' ? 'Pacifica · Solana mainnet' : 'Solana token · practice'} · Vol {compact(m.volume24h)} {m.kind === 'perp' ? `· Funding ${fundingText(funding)}/h` : ''} {m.minOrder != null ? `· Min $${m.minOrder}` : ''}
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
        {p.account === 'real' && (
          <p className="text-[15.5px] leading-snug mt-2" style={{ color: 'var(--ink-2)' }}>
            Real USDC: only what you put in is at risk, and you can lose it.
          </p>
        )}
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
const pctText = (x: number) => pct(x, { dp: Math.abs(x * 100 - Math.round(x * 100)) < 0.05 ? 0 : 1 })

/** What an open trade loses if its stop fills from here: the whole result at the stop, fees in. */
function worstOf(p: { side: 'long' | 'short'; entry: number; margin: number; lev: number; stop: number | null }, fees = 0) {
  if (p.stop == null) return -p.margin
  return Math.max(-p.margin, livePnl(p, p.stop) - fees)
}

function Small({ children, on, onClick, k }: { children: ReactNode; on?: boolean; onClick: () => void; k: string }) {
  return (
    <button type="button" data-choice={k} aria-pressed={on} onClick={onClick} className="press flex-1 min-w-0 h-11 rounded-[13px] text-[15px] font-semibold num" style={on ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { background: 'var(--raised)', color: 'var(--ink)', boxShadow: 'inset 0 0 0 1px var(--line)' }}>
      {children}
    </button>
  )
}

/** Your open trade: the sentence becomes the PnL, and the picture keeps its slope. */
function Position({ p }: { p: Pos }) {
  const { v } = useHx()
  const wide = useWide()
  const trade = useTrade()
  const now = useNow()
  const [closing, setClosing] = useState(false)
  const [edit, setEdit] = useState<null | 'stop' | 'target'>(null)
  // The stop while a finger is moving it; saved when it lets go.
  const [dragged, setDragged] = useState<number | null>(null)
  const last = useRef<number | null>(null)
  const checked = priceChecks.get(p.marketId) ?? null
  const fee = p.row?.fee_open ?? 0
  const mark = p.real?.mark ?? v.price
  const pnl = p.real?.upnl ?? livePnl(p, mark, fee)
  const stop = dragged ?? p.stop
  const long = p.side === 'long'
  const size = p.margin * p.lev
  const worst = worstOf({ ...p, stop }, fee * 2)
  const best = p.target != null ? livePnl(p, p.target, fee * 2) : null
  const away = (x: number | null) => (x == null ? null : Math.abs(x - p.entry) / p.entry)
  const liqDist = p.liq != null ? Math.abs(p.entry - p.liq) / p.entry : 1
  const canMove = Boolean(p.row)
  const fan: Fan = { who: 'you', side: p.side, from: p.entry, stop, stopUsd: -worst, target: p.target, targetUsd: best, liq: p.liq, margin: p.margin, holding: true }

  const save = async (next: { stop?: number | null; target?: number | null }) => {
    if (!p.row) return
    try {
      const out = await trade.mutateAsync({ action: 'stops', id: p.row.id, stop: next.stop !== undefined ? next.stop : p.stop, target: next.target !== undefined ? next.target : p.target })
      v.tradeDone('stops', asView(out.position as unknown as Record<string, unknown>))
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Couldn’t move it.', 'error')
    } finally {
      setDragged(null)
      if (!wide) setEdit(null)
    }
  }
  const drag = (price: number) => {
    if (mark == null) return
    // A stop only makes sense on the losing side of the price, and short of liquidation.
    const lim = p.liq != null ? (long ? p.liq * 1.004 : p.liq * 0.996) : null
    const x = long ? Math.min(mark * 0.998, lim != null ? Math.max(lim, price) : price) : Math.max(mark * 1.002, lim != null ? Math.min(lim, price) : price)
    last.current = x
    setDragged(x)
  }
  const dragEnd = () => {
    if (last.current == null) return
    const x = last.current
    last.current = null
    void save({ stop: x })
  }
  const close = async () => {
    setClosing(true)
    try {
      if (p.real) {
        await v.money.close(p.symbol)
        tell(`Closed on Pacifica: ${signed(pnl)}.`, 'ok')
      } else if (p.row) {
        const out = await trade.mutateAsync({ action: 'close', id: p.row.id })
        const pos = asView(out.position as unknown as Record<string, unknown>)
        v.tradeDone('close', pos)
        v.setDebrief(pos)
      }
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Couldn’t close the trade.', 'error')
    } finally {
      setClosing(false)
    }
  }
  const near = (a: number | null, b: number) => a != null && Math.abs(a - b) < 0.0008
  // The sheet keeps its last words while it slides away.
  const lastEdit = useRef<'stop' | 'target'>('stop')
  if (edit) lastEdit.current = edit
  const shown = edit ?? lastEdit.current
  const chips = (which: 'stop' | 'target') => (
    <>
      <div className="flex gap-1.5">
        {which === 'stop'
          ? [0.01, 0.02, 0.03, 0.05].filter(x => x < liqDist * 0.95).map(x => (
              <Small key={x} k={`s${x * 100}`} on={near(away(p.stop), x)} onClick={() => save({ stop: long ? p.entry * (1 - x) : p.entry * (1 + x) })}>
                {pctText(x)}
              </Small>
            ))
          : [0.02, 0.04, 0.06, 0.1].map(x => (
              <Small key={x} k={`t${x * 100}`} on={near(away(p.target), x)} onClick={() => save({ target: long ? p.entry * (1 + x) : p.entry * (1 - x) })}>
                {pctText(x)}
              </Small>
            ))}
        <Small k="none" on={which === 'stop' ? p.stop == null : p.target == null} onClick={() => save(which === 'stop' ? { stop: null } : { target: null })}>
          None
        </Small>
      </div>
      <p className="text-[13px] mt-2.5 leading-snug" style={{ color: 'var(--ink-3)' }}>
        {which === 'stop' ? 'From your entry. You can also drag the stop on the picture. Moving it further away is a habit your agent notes.' : 'From your entry. It closes for you there.'}
      </p>
    </>
  )
  return (
    <>
      <div data-area="you" className="min-w-0">
        <div className="text-[13px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
          <Dot size={8} /> Your {p.real ? 'real ' : ''}trade · open {p.openedAt ? held(Math.max(0, now - p.openedAt)) : ''} {v.money.example && p.real && <Ex />}
        </div>
        <div className="wide num text-[52px] lg:text-[64px] leading-[1.02] mt-1" style={{ color: tone(pnl) }} data-pnl>
          {signed(pnl)}
        </div>
        <div className="text-[15.5px] font-medium mt-1.5 num">
          {long ? 'Long' : 'Short'} {p.symbol} · {money(p.margin)} at {p.lev}× · in at {px(p.entry)}
        </div>
        <p className="text-[15.5px] leading-snug num mt-2" style={{ color: 'var(--ink-2)' }} data-worst>
          Worst case from here <b className="font-semibold" style={{ color: 'var(--down)' }}>{signed(worst)}</b>
          {stop != null ? <>, if your stop at {px(stop)} fills.</> : <>: no stop, so only liquidation closes it.</>}
          {best != null && (
            <>
              {' '}
              Take profit at {px(p.target!)} makes <b className="font-semibold" style={{ color: 'var(--up)' }}>{signed(best)}</b>.
            </>
          )}
        </p>
        {p.real && checked && (
          <p className="text-[13px] leading-snug num mt-1.5" style={{ color: 'var(--ink-3)' }} data-price-check>
            Checked: {p.symbol} {px(checked.pacifica)} on Pacifica{checked.coingecko != null ? `, ${px(checked.coingecko)} on CoinGecko` : ''}.
          </p>
        )}
        {canMove && (
          <div className="mt-2.5 lg:mt-3">
            <div className="flex gap-2">
              {(['stop', 'target'] as const).map(k => (
                <button key={k} type="button" data-edit={k} aria-expanded={edit === k} onClick={() => setEdit(e => (e === k ? null : k))} className="press h-9 lg:h-10 px-3.5 lg:px-4 rounded-full text-[13.5px] lg:text-[14px] font-medium" style={edit === k && wide ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { boxShadow: 'inset 0 0 0 1px var(--line)' }}>
                  {k === 'stop' ? 'Move stop' : p.target != null ? 'Move take profit' : 'Add take profit'}
                </button>
              ))}
            </div>
            {wide ? (
              <AnimatePresence initial={false}>
                {edit && (
                  <motion.div key={edit} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.18 }} className="overflow-hidden">
                    <div className="pt-2.5">{chips(edit)}</div>
                  </motion.div>
                )}
              </AnimatePresence>
            ) : (
              <Sheet
                open={edit != null}
                onClose={() => setEdit(null)}
                see
                title={
                  <span className="strong text-[19px]" data-edit-sheet>
                    {shown === 'stop' ? 'Move your stop' : p.target != null ? 'Move your take profit' : 'Add a take profit'}
                  </span>
                }
              >
                {chips(shown)}
              </Sheet>
            )}
          </div>
        )}
      </div>
      <PictureArea fan={fan} onDragStop={canMove && p.stop != null ? drag : undefined} onDragEnd={dragEnd} />
      <div data-area="controls" className="min-w-0">
        <button data-close onClick={close} disabled={closing || trade.isPending} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold num disabled:opacity-50" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
          {closing ? 'Closing…' : `Close trade · ${signed(pnl)}`}
        </button>
        <p className="mt-1.5 text-center text-[12.5px] num" style={{ color: 'var(--ink-3)' }}>
          {p.real ? 'A market order on Pacifica for the whole position.' : `At the live price · ${money(size)} position · fee ${usd(size * 0.0004)}`}
        </p>
      </div>
    </>
  )
}

function factsOf(p: PositionView): TradeFacts | null {
  const c = p.context as (Partial<TradeFacts> & { riskPct?: number }) | null
  if (!c || c.riskPct == null) return null
  return { stopPct: c.stopPct ?? null, riskPct: c.riskPct, leverage: p.leverage, widened: Boolean(c.widened), chased: c.chased ?? null, lastResult: c.lastResult ?? null, sinceLastMin: c.sinceLastMin ?? null, sizeVsLast: c.sizeVsLast ?? null, liquidated: p.reason === 'liquidated' }
}

/** The debrief: what it made, whether it was clean, and what your agent took from it. */
function Debrief({ p }: { p: PositionView }) {
  const h = useHx()
  const { v } = h
  const f = factsOf(p)
  const check = f ? cleanCheck(f) : null
  const pnl = p.pnl ?? 0
  // The server's count when it has caught up; this trade added by hand until then.
  const counted = v.path.recent.some(s => s.id === p.id)
  const clean = Math.min(h.needed, h.clean + (!counted && check?.clean ? 1 : 0))
  const reason = p.reason === 'stop' ? 'Your stop filled' : p.reason === 'target' ? 'Your take profit filled' : p.reason === 'liquidated' ? 'Liquidated' : 'You closed it'
  const offer = useAskOffer()
  return (
    <>
      <div data-area="you" className="min-w-0" data-debrief>
        <div className="text-[13px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
          <Dot size={8} /> {reason} after {held(Math.max(0, (p.closed_at ?? p.opened_at) - p.opened_at))}
        </div>
        <motion.div initial={{ scale: 1.12 }} animate={{ scale: 1 }} transition={SPRING} className="wide num text-[52px] lg:text-[64px] leading-[1.02] mt-1 origin-left" style={{ color: tone(pnl) }} data-result>
          {signed(pnl)}
        </motion.div>
        <div className="text-[15.5px] font-medium mt-1.5 num">
          {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} at {p.leverage}× · {px(p.entry)} to {p.exit != null ? px(p.exit) : '—'} · fees {usd((p.fee_open ?? 0) + (p.fee_close ?? 0))}
        </div>
        <div className="mt-4 flex items-center gap-3">
          <span className="flex gap-1.5" aria-label={`${clean} of ${h.needed} clean trades`}>
            {Array.from({ length: h.needed }).map((_, i) => (
              <motion.span key={i} initial={false} animate={{ scale: i === clean - 1 && check?.clean ? [0.3, 1.35, 1] : 1 }} transition={{ duration: 0.6, delay: 0.5 }} className="block w-[16px] h-[16px] rounded-full" style={i < clean ? { background: 'var(--ink)' } : { boxShadow: 'inset 0 0 0 1.5px var(--ink-3)' }} />
            ))}
          </span>
          <span className="text-[15px] leading-snug" style={{ color: 'var(--ink-2)' }}>
            <b className="font-semibold" style={{ color: 'var(--ink)' }}>
              {check?.clean ? 'A clean trade.' : check ? 'Not a clean one.' : ''}
            </b>{' '}
            {check?.clean ? `${clean} of ${h.needed} toward your real account.` : check ? `${RULE_TEXT[check.broken[0]]}.` : ''}
          </span>
        </div>
      </div>
      <PictureArea fan={null} />
      <div data-area="controls" className="min-w-0">
        {offer ? (
          <div className="grid gap-2" data-debrief-hold>
            <AskHold />
            <button data-next onClick={() => v.setDebrief(null)} className="press w-full h-[48px] rounded-[16px] text-[15.5px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1.5px var(--line)' }}>
              Write the next trade
            </button>
          </div>
        ) : (
          <>
            <button data-next onClick={() => v.setDebrief(null)} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
              Write the next trade
            </button>
            <p className="mt-1.5 text-[12.5px] text-center" style={{ color: 'var(--ink-3)' }}>
              Clean: a stop before you open, 5% or less at risk, 5× or less. Profit doesn’t count either way.
            </p>
          </>
        )}
      </div>
    </>
  )
}

/** While practice's share of today's Claude budget is spent, your practice agent neither trades nor asks. Say so, with the time it's back. */
export function Paused({ className = '' }: { className?: string }) {
  const h = useHx()
  const now = useNow()
  const until = h.example ? null : (h.v.me?.aiPausedUntil ?? null)
  if (until == null || until <= now) return null
  const d = new Date(until * 1000)
  const at = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
  return (
    <p className={cx('text-[13.5px] leading-snug font-medium', className)} style={{ color: 'var(--ink-2)' }} data-paused role="status">
      Your agent is paused in practice until {at} UTC. Today’s limit for Claude calls in practice is reached.
    </p>
  )
}

/** True when the hold can be offered here: practice USDC, a written strategy, and your agent switched off. */
export function useAskOffer() {
  const h = useHx()
  const { v } = h
  const practice = !(v.mode === 'real' && v.realOpen)
  return !h.example && v.signedIn && practice && Boolean(h.learned?.strategy) && h.seat === 'you' && h.locked == null
}

/**
 * The handover, in the flow: once your strategy is written, one hold lets your agent ask you first, on
 * practice USDC. The same hold as the Handover page, at the same speed. Nothing starts without it.
 */
export function AskHold({ compact = false }: { compact?: boolean }) {
  const h = useHx()
  const n = h.rules.length
  return (
    <div className="min-w-0" data-ask-hold>
      <p className={cx('leading-snug', compact ? 'text-[14px] mb-2' : 'text-[15px] mb-2 text-center')} style={{ color: 'var(--ink-2)' }}>
        <b className="font-semibold" style={{ color: 'var(--ink)' }}>
          Your strategy is written{n ? `: ${n} ${n === 1 ? 'rule' : 'rules'}` : ''}.
        </b>{' '}
        Hold to let it ask you first.
      </p>
      <HoldButton data-hold-ask="1" ms={2100} onDone={() => h.setSeat('together')} hint="Keep holding" label="Hold to let it ask you first" className={compact ? '!h-[48px] !rounded-[16px] !text-[15.5px]' : ''} />
      <p className="mt-1.5 text-[12.5px] text-center" style={{ color: 'var(--ink-3)' }}>
        Practice USDC. It asks before every trade. Let go early and nothing changes.
      </p>
    </div>
  )
}

/** Your side when the money is real and your agent holds some of the work (EXAMPLE states). */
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
          <h1 className="sent text-[24px] lg:text-[28px] leading-[1.18] mt-2">{resting ? 'Nothing open. It’s waiting for a setup your strategy would take.' : 'You trade. Your agent reads, notices and debriefs.'}</h1>
        )}
        <div className="mt-3 hidden lg:block">
          <Limits today={h.today} />
        </div>
      </div>
      <PictureArea fan={fan} who="agent" />
      <div data-area="controls" className="min-w-0">
        {resting ? (
          <button data-takeback onClick={() => h.setSeat('you')} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold flex items-center justify-center gap-2.5" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)', background: 'var(--paper)' }}>
            <Dot size={11} /> Take it back
          </button>
        ) : (
          <button onClick={() => h.go('pass')} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold flex items-center justify-center gap-2.5" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
            Hand it over again
          </button>
        )}
        <p className="mt-1.5 text-[12.5px] text-center" style={{ color: 'var(--ink-3)' }}>
          One tap switches it off. Withdrawals go to your own wallet.
        </p>
      </div>
    </>
  )
}

/** The one set of limits, drawn as what stays in your hands, with how much of today is used. */
export function Limits({ today, used }: { today?: number; used?: { trade: number; lev: number } }) {
  const { v } = useHx()
  const L = v.real.limits
  const lost = Math.max(0, -(today ?? 0))
  const k = Math.min(1, lost / (L.dailyLossUsd || 10))
  const stopped = v.real.today.stopped && today != null
  return (
    <div className="rounded-[18px] px-4 py-3.5" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }} data-limits>
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-medium flex items-center gap-2">
          <Dot size={8} /> Real-money limits
        </span>
        {today != null && (
          <span className="text-[13px] font-semibold num" style={{ color: tone(today) }}>
            today {signed(today)}
          </span>
        )}
      </div>
      <div className="grid grid-cols-4 gap-2 mt-3 num">
        {[
          [`$${L.perTradeUsd}`, 'a trade', used ? `$${used.trade} here` : null],
          [`${L.maxLeverage}×`, 'at most', used ? `${used.lev}× here` : null],
          ['Stop', 'on every order', null],
          [`−$${L.dailyLossUsd}`, 'ends the day', null],
        ].map(([n, kk, u]) => (
          <div key={kk as string}>
            <div className="strong text-[18px] leading-none">{n}</div>
            <div className="text-[11.5px] mt-1 leading-tight font-medium" style={{ color: 'var(--ink-3)' }}>
              {u ?? kk}
            </div>
          </div>
        ))}
      </div>
      {today != null && (
        <div className="mt-3.5" data-limits-today>
          <div className="h-[6px] rounded-full overflow-hidden" style={{ background: 'var(--line)' }}>
            <div className="h-full rounded-full" style={{ width: `${Math.max(k * 100, lost > 0 ? 3 : 0)}%`, background: 'var(--ink)', transition: 'width .5s ease' }} />
          </div>
          <div className="text-[12.5px] mt-1.5 num" style={{ color: stopped ? 'var(--ink)' : 'var(--ink-2)', fontWeight: stopped ? 600 : 400 }}>
            {stopped ? 'Trading stopped for today. It opens again tomorrow.' : `${usd(lost)} of the $${L.dailyLossUsd} daily limit used today.`}
          </div>
        </div>
      )}
    </div>
  )
}

/** Short, true status for a job, used on the desk and on the agent's page. */
export function useJobLine() {
  const h = useHx()
  const { v } = h
  const trades = v.practice.trades
  const need = Math.max(0, 5 - (h.learned?.trades ?? trades))
  return (k: JobKey): string => {
    const its = h.jobs[k] === 'agent'
    if (k === 'read') return h.read?.support || h.read?.resistance ? `${[h.read?.support, h.read?.resistance].filter(Boolean).length === 1 ? '1 level' : '2 levels'} on ${v.market?.symbol ?? 'SOL'}, 1h` : 'reading the 1h chart'
    if (k === 'notice') return its ? `${Math.max(v.noted, h.example ? 41 : 1)} noted about how you trade` : 'starts with your first trade'
    if (k === 'learn') return its ? `your strategy, ${h.learned?.strategy?.lines?.length ?? h.learned?.strategy?.rules.length ?? 0} rules` : `${need} more ${need === 1 ? 'trade' : 'trades'} and it writes your strategy`
    if (k === 'propose') return its ? (h.proposal ? 'asking you now' : 'when your strategy fits') : 'yours'
    if (k === 'place') return its ? 'inside your limits' : h.seat === 'together' ? 'yours: you say yes' : 'yours'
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
  const real = h.money === 'real'
  const account = real && !h.example ? 'real' : 'practice'
  const open = v.positions(account).filter(p => scope === 'all' || p.marketId === v.marketId)
  const mine = h.example ? null : (open.find(p => p.by === 'you') ?? null)
  const its = h.example ? null : (open.find(p => p.by === 'agent') ?? null)
  const steps: AnyStep[] = h.example ? h.steps : (log.data?.steps ?? [])
  // The countdown only exists while your agent is on (it asks first, or it trades).
  const nextAt = h.example || h.seat === 'you' ? null : (log.data?.nextLookAt ?? null)
  const left = nextAt != null ? Math.max(0, nextAt - now) : null
  const note = v.noticed[0]?.text
  const deb = scope === 'market' ? v.debrief : null
  const itsPnl = its ? (its.real?.upnl ?? livePnl(its, its.real?.mark ?? v.price, its.row?.fee_open ?? 0)) : 0
  const itsWorst = its ? worstOf(its, (its.row?.fee_open ?? 0) * 2) : 0
  const fresh = steps[0] && now - steps[0].at < 900 ? steps[0] : null
  const ex = h.example && real
  const pr = h.proposal
  const state = pr ? 'asking' : ex ? (h.seat === 'you' ? 'watching' : h.agentPos ? 'trading' : 'waiting') : its ? 'trading' : h.seat === 'together' ? 'asks first' : h.seat === 'agent' ? 'looking' : h.learned?.strategy ? 'ready' : 'learning'
  const text =
    said ??
    (pr
      ? pr.why
      : ex
        ? (h.steps[0]?.text ?? h.readText)
        : deb
          ? (deb.note?.bad[0] ?? deb.note?.good[0] ?? 'Debriefed. I’ve added it to what I know about how you trade.')
          : (note ??
            (its
              ? `I’m ${its.side} ${its.symbol} from ${px(its.entry)}, ${signed(itsPnl)} so far. Worst case from here ${signed(itsWorst)}.`
              : mine
                ? `I’m watching with you.${mine.stop == null ? ' There’s no stop on this one.' : v.price != null ? ` Your stop is ${pct(Math.abs(v.price - mine.stop) / v.price, { dp: 1 })} away.` : ''}`
                : (fresh?.text ?? h.readText))))
  const job: JobKey = pr ? 'propose' : ex ? (h.steps[0]?.job ?? 'read') : deb ? 'debrief' : note ? 'notice' : its ? 'manage' : mine ? 'notice' : (fresh?.job ?? 'read')
  const verb = JOBS.find(j => j.key === job)?.verb ?? 'Reads'
  const trades = Math.min(5, h.learned?.trades ?? v.practice.trades)
  const waiting = v.loading && !h.example
  return { state, text, job, verb, steps, left, waiting, mine, its, itsPnl, itsWorst, real, trades }
}
export type AnyStep = { at: number; job: JobKey; text: string; money?: number; skipped?: boolean; by?: 'claude' | 'rules' }

/**
 * Your agent's side. On a phone it is one full-width band on the wash: the step it is on, the eight
 * steps as glyphs, and one sentence in its own voice. On a wide screen it is a run sheet to the fold:
 * the live step, the eight jobs, and today's steps with their times. When it asks, the band is its card.
 */
function AgentSide({ wide, said, card }: { wide: boolean; said: string | null; card: ReactNode }) {
  const h = useHx()
  const { v } = h
  const line = useJobLine()
  const { state, text, job, verb, steps, left, waiting, real, trades } = useAgentNow('market', said)

  const head = (
    <div className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-2.5 min-w-0">
        <span ref={v.anchor} className="inline-flex">
          <motion.span key={v.pulse} initial={{ scale: v.pulse ? 1.5 : 1 }} animate={{ scale: 1 }} transition={SPRING} className="inline-flex">
            <Ring size={wide ? 30 : 22} live />
          </motion.span>
        </span>
        <span className="text-[14px] lg:text-[15px] leading-snug min-w-0" style={{ color: 'var(--agent-ink)' }}>
          <span className="font-semibold" style={{ color: 'var(--agent)' }}>
            Your agent
          </span>
          <span className="font-medium"> · {state} · </span>
          <span className="strong" data-step>
            {verb}
          </span>
        </span>
      </span>
      {/* the eight steps as glyphs: a ring where it works, a dot where you do, the live one lit */}
      <span className={cx('flex items-center gap-[5px] shrink-0', wide && 'hidden')} aria-hidden data-glyphs>
        {JOBS.map(j => {
          const hot = j.key === job
          return h.jobs[j.key] === 'agent' ? <Ring key={j.key} size={hot ? 13 : 9} live={hot} color={hot ? undefined : 'var(--ink-3)'} /> : <Dot key={j.key} size={6} style={{ background: 'var(--ink-3)' }} />
        })}
      </span>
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
          <Voice size={wide ? 20 : 18}>{text}</Voice>
        )}
      </motion.div>
    </AnimatePresence>
  )
  const progress = h.learned?.strategy ? (
    <span className="text-[13px] font-medium" style={{ color: 'var(--agent-ink)' }}>
      It wrote your strategy
    </span>
  ) : (
    <span className="flex items-center gap-2">
      <span className="flex gap-1" aria-hidden>
        {[0, 1, 2, 3, 4].map(i => (
          <span key={i} className="block w-[9px] h-[9px] rounded-full" style={i < trades ? { background: 'var(--agent)' } : { boxShadow: 'inset 0 0 0 1.5px var(--agent-line)' }} />
        ))}
      </span>
      <span className="text-[13px] font-medium num" style={{ color: 'var(--agent-ink)' }}>
        {trades} of 5 trades to your strategy
      </span>
    </span>
  )
  const nextLook = left != null && (
    <span className="text-[13px] font-medium num whitespace-nowrap" style={{ color: 'var(--agent-ink)' }} data-next-look>
      {left > 0 ? `Next look in ${mmss(left)}` : 'Looking now'}
    </span>
  )
  // The hold is offered here too, whenever a strategy exists and your agent is off (the debrief carries its own).
  const offer = useAskOffer() && !v.debrief && !card

  if (!wide && card)
    return (
      <aside data-area="agent" className="min-w-0 rounded-[22px] px-4 pt-3.5 pb-4 mt-2.5" style={{ background: 'var(--panel)' }}>
        {card}
      </aside>
    )
  if (!wide)
    return (
      <aside data-area="agent" className="min-w-0 rounded-[22px] px-4 pt-3 pb-2.5" style={{ background: 'var(--panel)' }}>
        {head}
        <div className="mt-1.5 min-h-[70px]">{says}</div>
        <button onClick={() => h.go('agent')} className="press mt-1.5 w-full flex items-center justify-between gap-3 text-left" aria-label="Open your agent">
          {real && steps.length ? (
            <span className="text-[13px] font-medium num flex items-center gap-2" style={{ color: 'var(--agent-ink)' }}>
              {steps.length} steps today {h.example && <Ex />}
            </span>
          ) : (
            progress
          )}
          <span className="flex items-center gap-2">
            {nextLook}
            <svg width="8" height="10" viewBox="0 0 8 10" aria-hidden>
              <path d="M2 1.5 6 5 2 8.5" fill="none" stroke="var(--agent-ink)" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </button>
        <Paused className="mt-2" />
        {offer && (
          <div className="mt-2.5 pt-2.5" style={{ borderTop: '1px solid var(--line)' }}>
            <AskHold compact />
          </div>
        )}
        {!h.example && h.seat === 'together' && <TellMe quiet className="mt-2.5" />}
      </aside>
    )

  return (
    <aside data-area="agent" className="min-w-0 flex flex-col" data-agent-column>
      {head}
      {card ? <div className="mt-5">{card}</div> : <div className="mt-4 min-h-[92px]">{says}</div>}
      {!card && (
        <div className="mt-3 flex items-center justify-between gap-3">
          {progress}
          {nextLook}
        </div>
      )}
      <Paused className="mt-3" />
      {offer && (
        <div className="mt-4 rounded-[18px] p-4" style={{ background: 'var(--panel)' }}>
          <AskHold compact />
        </div>
      )}
      {!h.example && h.seat === 'together' && !card && <TellMe quiet className="mt-4" />}

      <div className={card ? 'hidden' : 'mt-5'}>
        {JOBS.map(j => {
          const mineJob = h.jobs[j.key] !== 'agent'
          const hot = j.key === job
          return (
            <div key={j.key} className="flex items-start gap-3 min-h-[40px] py-2.5" style={{ borderTop: '1px solid var(--line)', boxShadow: hot ? 'inset 2px 0 0 var(--agent)' : undefined, paddingLeft: hot ? 8 : 0 }} data-job-row={j.key} aria-current={hot ? 'step' : undefined}>
              <span className="w-4 h-5 flex items-center justify-center shrink-0">{mineJob ? <Dot size={8} /> : <Ring size={hot ? 14 : 11} live={hot} color={hot ? undefined : 'var(--ink-3)'} />}</span>
              <span className={cx('text-[15px] leading-5 w-[80px] shrink-0', hot ? 'strong' : 'font-medium')} style={{ color: mineJob ? 'var(--ink-2)' : 'var(--ink)' }}>
                {j.verb}
              </span>
              <span className="text-[14px] leading-5 min-w-0 num" style={{ color: mineJob ? 'var(--ink-3)' : 'var(--ink-2)' }}>
                {line(j.key)}
              </span>
            </div>
          )
        })}
      </div>

      <div className="mt-5 pt-4" style={{ borderTop: '1px solid var(--line)' }}>
        <div className="text-[13px] font-semibold mb-1.5 flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
          Today {h.example && <Ex />}
        </div>
        {steps.length ? (
          steps.slice(0, card ? 2 : 5).map((s, i) => (
            <div key={i} className="flex gap-3 py-2 text-[15px] leading-snug" data-step-row>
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
            <Voice key={hb.key} size={16} className="py-1">
              {hb.text}
            </Voice>
          ))
        ) : (
          <p className="text-[14px] leading-snug" style={{ color: 'var(--ink-2)' }}>
            Nothing yet. Each thing it reads, notices or trades lands here with its time.
          </p>
        )}
      </div>
      <button onClick={() => h.go('agent')} className="press mt-5 h-11 rounded-[14px] text-[15px] font-medium self-start px-4" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
        Watch it work
      </button>
    </aside>
  )
}

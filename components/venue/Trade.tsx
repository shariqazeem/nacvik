'use client'

import Link from 'next/link'
import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Tf } from '@/lib/markets/types'
import type { PositionView } from '@/lib/views'
import { cleanCheck, riskAtStop, RULE_TEXT } from '@/lib/graduation/rules'
import { compact, held, pct, px, usd } from '@/lib/client/format'
import { post, useTrade } from '@/lib/client/hooks'
import { TokenIcon, useNow } from '@/components/kit'
import { cx } from '@/components/ui'
import { AgentRing } from '@/components/agent/AgentMarks'
import { AskAgent } from '@/components/agent/AskAgent'
import { Btn, Change, Example, LiveInk, Sheet, tell } from './bits'
import { Chart, useCandles, type AgentLine as ALine, type Level, type Mark } from './Chart'
import { agentRead, fundingHour, fundingText, plain, readLine, venueName, type AgentRead } from './lib'
import { asView } from './data'
import { MarketPane } from './Markets'
import { useVenue, type Pos } from './store'
import { Ticket, type DraftView } from './Ticket'

const TFS: Tf[] = ['15m', '1h', '4h', '1d']
const money = (n: number) => usd(n).replace('.00', '')

export function livePnl(p: Pick<Pos, 'side' | 'margin' | 'lev' | 'entry'>, mark: number | null) {
  if (mark == null) return null
  const qty = (p.margin * p.lev) / p.entry
  return p.side === 'long' ? qty * (mark - p.entry) : qty * (p.entry - mark)
}

/** An agent trade since your last visit, real or (in the development preview) an EXAMPLE. */
type Away = { id: number | null; marketId: string; symbol: string; side: 'long' | 'short'; lev: number; entry: number; exit: number | null; pnl: number | null; openedAt: number; closedAt: number | null; why: string | null; example: boolean }

export function TradeScreen() {
  const v = useVenue()
  const [tf, setTf] = useState<Tf>('1h')
  const [draft, setDraft] = useState<DraftView>({ levels: [], zone: null })
  const [another, setAnother] = useState(false)
  const m = v.market
  const h1 = useCandles(v.marketId, '1h')
  const read = useMemo(() => agentRead(h1.data, v.price), [h1.data, v.price == null, v.marketId]) // eslint-disable-line react-hooks/exhaustive-deps

  const mine = v.positions(v.mode)
  const here = mine.filter(p => p.marketId === v.marketId)
  const holding = here.find(p => p.by === 'you') ?? null
  const debrief = v.debrief && v.debrief.market_id === v.marketId && v.mode === 'practice' ? v.debrief : null
  const stage: 'position' | 'debrief' | 'ticket' = holding && !another ? 'position' : debrief && !another ? 'debrief' : 'ticket'
  useEffect(() => setAnother(false), [v.marketId, v.mode, holding?.key])
  useEffect(() => v.clearNoticed(), [v.marketId, v.mode, holding?.key]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---- coming back: what your agent did since you left -------------------------------------------
  const away: Away[] = useMemo(() => {
    if (!v.back) return []
    const since = v.back.since
    const rows = [...(v.me?.agent.open ?? []), ...(v.me?.agent.closed ?? [])].filter(p => p.opened_at >= since || (p.closed_at ?? 0) >= since)
    if (rows.length) return rows.sort((a, b) => b.opened_at - a.opened_at).map(p => ({ id: p.id, marketId: p.market_id, symbol: p.symbol, side: p.side, lev: p.leverage, entry: p.entry, exit: p.exit, pnl: p.pnl, openedAt: p.opened_at, closedAt: p.closed_at, why: p.why, example: false }))
    if (v.preview !== 'tomorrow' || v.marketId !== 'pac-SOL' || !h1.data || h1.data.length < 14) return []
    // EXAMPLE (development preview only): one trade drawn from the real candles, so the marks sit on the real chart.
    const a = h1.data[h1.data.length - 11]
    const b = h1.data[h1.data.length - 5]
    const side = b.c >= a.c ? 'long' : 'short'
    return [{ id: null, marketId: 'pac-SOL', symbol: 'SOL', side, lev: 3, entry: a.c, exit: b.c, pnl: (300 * Math.abs(b.c - a.c)) / a.c - 0.24, openedAt: Math.floor(a.ts / 1000) + 1800, closedAt: Math.floor(b.ts / 1000) + 1800, why: side === 'long' ? 'SOL dipped to a level it held before, with the 1-hour trend up.' : 'SOL pushed into a level it turned down from before, with the 1-hour trend down.', example: true }]
  }, [v.back, v.me, v.preview, v.marketId, h1.data])
  const awayMarket = v.back && away[0] && !away[0].example ? away[0].marketId : null
  const jumped = useRef(false)
  useEffect(() => {
    if (!awayMarket || jumped.current) return
    jumped.current = true
    if (awayMarket !== v.marketId) v.pick(awayMarket)
  }, [awayMarket]) // eslint-disable-line react-hooks/exhaustive-deps

  const agentLines: ALine[] = useMemo(() => {
    if (!read) return []
    const out: ALine[] = []
    const name = (l: { price: number; touches: number }, watch: boolean) => (watch ? `Agent · watching ${px(l.price)}` : `Agent · ${px(l.price)} · ${l.touches} touches`)
    if (read.support) out.push({ price: read.support.price, label: name(read.support, Boolean(v.back)), at: read.support.at })
    if (read.resistance) out.push({ price: read.resistance.price, label: name(read.resistance, Boolean(v.back) && !read.support), at: read.resistance.at })
    return out
  }, [read, v.back])

  const marks: Mark[] = useMemo(() => {
    const out: Mark[] = []
    for (const p of here) if (p.openedAt) out.push({ at: p.openedAt, price: p.entry, who: p.by, kind: 'in' })
    for (const a of away.filter(a => a.marketId === v.marketId)) {
      out.push({ at: a.openedAt, price: a.entry, who: 'agent', kind: 'in' })
      if (a.closedAt && a.exit) out.push({ at: a.closedAt, price: a.exit, who: 'agent', kind: 'out' })
    }
    if (debrief?.closed_at && debrief.exit) {
      out.push({ at: debrief.opened_at, price: debrief.entry, who: 'you', kind: 'in' })
      out.push({ at: debrief.closed_at, price: debrief.exit, who: 'you', kind: 'out' })
    }
    return out
  }, [here, away, debrief, v.marketId])

  const heldLevels: Level[] = holding
    ? [
        ...(holding.liq != null ? [{ price: holding.liq, tone: 'liq' as const, label: `Liquidation ${px(holding.liq)}` }] : []),
        ...(holding.stop != null ? [{ price: holding.stop, tone: 'stop' as const, label: `Your stop ${px(holding.stop)}` }] : []),
        ...(holding.target != null ? [{ price: holding.target, tone: 'target' as const, label: `Take profit ${px(holding.target)}` }] : []),
        { price: holding.entry, tone: 'entry' as const, label: `Your entry ${px(holding.entry)}` },
      ]
    : []
  const levels = stage === 'ticket' ? draft.levels : stage === 'position' ? heldLevels : []
  const zone = stage === 'ticket' ? draft.zone : null

  if (!m)
    return (
      <div className="px-4 pt-4 max-w-[760px] mx-auto">
        <div className="h-[420px] rounded-[22px] bg-paper-2 animate-pulse" />
      </div>
    )

  const others = mine.filter(p => !(stage === 'position' && p.key === holding?.key))
  const body = (
    <AnimatePresence mode="wait" initial={false}>
      {stage === 'position' && holding ? (
        <motion.div key={`pos-${holding.key}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <PositionPanel p={holding} onAnother={() => setAnother(true)} />
        </motion.div>
      ) : stage === 'debrief' && debrief ? (
        <motion.div key={`deb-${debrief.id}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <Debrief p={debrief} onNext={() => (v.setDebrief(null), setAnother(false))} />
        </motion.div>
      ) : (
        <motion.div key="ticket" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <Ticket read={read} onDraft={setDraft} />
          {another && holding && (
            <button onClick={() => setAnother(false)} className="mt-3 w-full h-10 text-[14px] font-semibold text-ink-2 press">
              Back to your open {holding.symbol} trade
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )

  const centre = (
    <div className="min-w-0">
      {!v.signedIn && !v.loading && (
        <h1 className="font-heading font-black tight text-[23px] leading-[1.08] lg:text-[38px] lg:leading-[1.02] mb-4 lg:mb-6 [text-wrap:balance]">
          Perps on Solana, with an agent that learns how you trade.
        </h1>
      )}
      <MarketLine />
      <Chart market={v.marketId} tf={tf} live={v.price} levels={levels} zone={zone} marks={marks} agent={agentLines} agentKey={`${v.marketId}${tf}`} className="h-[200px] lg:h-[372px] mt-2 lg:mt-3" label={`${m.symbol} chart, ${tf}, with your agent’s levels`} />
      <div className="flex items-center gap-0.5 mt-1.5">
        {TFS.map(t => (
          <button key={t} onClick={() => setTf(t)} aria-pressed={tf === t} className={cx('h-7 px-2.5 rounded-full text-[12.5px] font-semibold num press', tf === t ? 'bg-ink text-white' : 'text-ink-3 hover:text-ink')}>
            {t}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-1.5 text-[11.5px] font-medium text-ink-3">
          <AgentRing size={10} /> your agent’s levels
        </span>
      </div>
      <div className="lg:hidden mt-2.5">
        <AgentStrip read={read} holding={stage === 'position' ? holding : null} debrief={stage === 'debrief' ? debrief : null} away={away} />
      </div>
      {others.length > 0 && <OpenList list={others} />}
      <div className="mt-4 lg:mt-6 lg:max-w-[620px]">{body}</div>
    </div>
  )

  return (
    <>
      <div className="lg:hidden px-4 pt-3.5 pb-6">{centre}</div>
      <div className="hidden lg:grid grid-cols-[300px_minmax(0,1fr)_360px] max-w-[1440px] mx-auto h-[calc(100dvh-61px)]">
        <aside className="border-r border-line min-h-0" aria-label="Markets">
          <MarketPane />
        </aside>
        <section className="min-h-0 overflow-y-auto px-8 pt-6 pb-10">{centre}</section>
        <aside className="border-l border-line min-h-0 overflow-y-auto" aria-label="Your agent">
          <AgentColumn read={read} holding={stage === 'position' ? holding : null} debrief={stage === 'debrief' ? debrief : null} away={away} />
        </aside>
      </div>
      <EverythingSheet away={away} />
      <MarketSheet />
    </>
  )
}

// ---- the market line ------------------------------------------------------------------------------

/** The market as a venue prints it, in one calm block. A tap opens every number. */
function MarketLine() {
  const v = useVenue()
  const m = v.market!
  const perp = m.kind === 'perp'
  const funding = v.prices?.[m.id]?.funding ?? m.funding ?? null
  return (
    <button onClick={() => v.open('market')} data-market-line className="w-full text-left press rounded-[14px] -mx-1 px-1 py-0.5" aria-label={`${venueName(m)}: all the numbers`}>
      <div className="flex items-center gap-3">
        <TokenIcon src={m.icon} symbol={m.symbol} size={38} />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="font-heading font-black tight leading-none truncate text-[21px] lg:text-[24px]">{venueName(m)}</span>
            <span className="h-[19px] px-1.5 rounded-[6px] bg-ink text-white text-[11px] font-bold num grid place-items-center shrink-0">{m.maxLeverage}×</span>
          </div>
          <div className="text-[12px] text-ink-3 mt-[5px] truncate">{perp ? 'Pacifica · Solana mainnet' : 'Solana token · Jupiter price · practice'}</div>
        </div>
        <div className="ml-auto text-right shrink-0">
          {v.price != null ? <LiveInk value={v.price} format={px} className="num font-extrabold tracking-[-0.02em] text-[24px] lg:text-[28px] leading-none" /> : <span className="num text-[24px] text-ink-3 leading-none">…</span>}
          <div className="text-[12.5px] font-semibold text-ink-2 mt-[5px]">{v.change != null ? <Change value={v.change} suffix=" 24h" /> : ' '}</div>
        </div>
      </div>
      <div className="mt-2 flex items-center gap-1 text-[12.5px] text-ink-3 num">
        <span className="truncate">
          Vol {compact(m.volume24h)} · {perp ? `Funding ${fundingText(funding)}/h` : `Liquidity ${compact(m.liquidity)}`}
          {perp && m.minOrder != null ? ` · Min $${m.minOrder}` : ''}
        </span>
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className="shrink-0">
          <path d="M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
    </button>
  )
}

// ---- the agent's voice ------------------------------------------------------------------------------

type VoiceProps = { read: AgentRead | null; holding: Pos | null; debrief: PositionView | null; away: Away[] }

/** What the agent says right now, in one line: what it just noticed, the trade it is watching, or its read of the chart. */
function useVoice({ read, holding, debrief }: VoiceProps): string {
  const v = useVenue()
  const m = v.market!
  if (holding) {
    const mark = v.prices?.[holding.marketId]?.price ?? v.price ?? holding.entry
    const stopAway = holding.stop ? Math.abs(mark - holding.stop) / mark : null
    const liqAway = holding.liq != null ? Math.abs(mark - holding.liq) / mark : null
    if (v.noticed[0]) return v.noticed[0].text
    return `I’m watching it with you. ${stopAway != null ? `Your stop is ${pct(stopAway, { dp: 1 })} away` : 'No stop'}${liqAway != null ? `; liquidation is ${pct(liqAway, { dp: 1 })} away` : ''}.`
  }
  if (debrief) return tookFrom(debrief)[0]
  if (v.noticed[0]) return v.noticed[0].text
  return readLine(m.symbol, read, px)
}

/** One or two things the agent took from a closed trade, in its own voice, from the note the server wrote. */
function tookFrom(p: PositionView): string[] {
  const out: string[] = []
  const first = (s: string | undefined) => (s ? plain(s) : null)
  const good = first(p.note?.good[0])
  const bad = first(p.note?.bad[0])
  if (bad) out.push(bad)
  if (good) out.push(good)
  if (!out.length) out.push(p.stop != null ? 'I read this one: your stop was set before you opened. I’ll do the same.' : 'I read this one. No stop was set, and I always set mine.')
  return out.slice(0, 2)
}

function Voice({ text, className = '' }: { text: string; className?: string }) {
  // The new line takes the old one's place at once: nothing fades over anything.
  return (
    <motion.span key={text} initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22 }} className={cx('block', className)}>
      {text}
    </motion.span>
  )
}

/** The agent's ring: it breathes, and answers a landing note with one ripple. */
function LiveRing({ size = 30 }: { size?: number }) {
  const v = useVenue()
  return (
    <span ref={v.anchor} className="relative inline-grid place-items-center shrink-0" style={{ width: size, height: size }} aria-hidden>
      <span className="absolute inset-0 rounded-full border-2 border-agent dr-breathe" />
      {v.pulse > 0 && <motion.span key={v.pulse} className="absolute inset-0 rounded-full border-[3px] border-agent" initial={{ scale: 1, opacity: 0.7 }} animate={{ scale: 2.1, opacity: 0 }} transition={{ duration: 0.7, ease: 'easeOut' }} />}
      <motion.span key={`r${v.pulse}`} initial={v.pulse > 0 ? { scale: 1.25 } : false} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 420, damping: 14 }} className="relative grid place-items-center">
        <AgentRing size={size} stroke={size * 0.17} />
      </motion.span>
    </span>
  )
}

function Noted() {
  const v = useVenue()
  // No "0 noted": the count arrives with the first thing it notes.
  if (v.noted === 0) return null
  return (
    <span className="shrink-0 flex items-center gap-1 h-6 px-2 rounded-full bg-paper-2 text-[11.5px] font-semibold text-ink-3 num">
      <motion.span key={v.noted} initial={{ y: -6, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="text-ink">
        {v.noted}
      </motion.span>
      noted
    </span>
  )
}

/** Phone: the agent's line under the chart. Its ring, its count, one line; a proposal or a question when it has one. */
function AgentStrip(p: VoiceProps) {
  const v = useVenue()
  const text = useVoice(p)
  const proposal = v.mode === 'real' ? v.real.proposals[0] : null
  if (v.back && !(v.preview === 'tomorrow' && !p.away.length)) return <BackCard away={p.away} read={p.read} />
  return (
    <div className="rounded-[18px] bg-paper-2 px-3.5 py-3" aria-live="polite">
      <div className="flex items-start gap-3">
        <span className="mt-[1px]">
          <LiveRing size={26} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <Link href="/agent" className="text-[12px] font-semibold text-agent">
              Your agent
            </Link>
            <Noted />
          </div>
          <div className="mt-1 text-[14.5px] leading-[1.32] font-medium text-ink min-h-[38px] [text-wrap:pretty]">{proposal ? <ProposalText /> : <Voice text={text} />}</div>
        </div>
      </div>
      {proposal && <ProposalActions />}
    </div>
  )
}

/** The agent's trade for your real account, as one sentence, with the most it can lose. */
function ProposalText() {
  const v = useVenue()
  const p = v.real.proposals[0]
  if (!p) return null
  return (
    <span data-proposal>
      {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} with {money(p.marginUsd)} at {p.leverage}×, stop {px(p.stop)}
      {p.target != null ? `, take profit ${px(p.target)}` : ''}. <span className="font-semibold">At most −{usd(p.worstUsd)}.</span> <span className="text-ink-2 font-normal">{p.why}</span> {v.money.example && <Example className="ml-0.5" />}
    </span>
  )
}

function ProposalActions() {
  const v = useVenue()
  const now = useNow(15_000)
  const p = v.real.proposals[0]
  const [busy, setBusy] = useState<null | 'place' | 'skip'>(null)
  if (!p) return null
  const left = Math.max(0, Math.ceil((p.expiresAt - now) / 60))
  const answer = async (a: 'place' | 'skip') => {
    setBusy(a)
    try {
      await v.money.answer(p.id, a)
      tell(a === 'place' ? `Placed on Pacifica, with its stop at ${px(p.stop)}.` : 'Skipped. I’ll learn from that.', a === 'place' ? 'ok' : 'plain')
    } catch (e) {
      tell(e instanceof Error ? e.message : 'That didn’t go through.', 'error')
    } finally {
      setBusy(null)
    }
  }
  return (
    <div className="mt-3 flex items-center gap-2 pl-[38px]">
      <button onClick={() => answer('place')} disabled={busy != null} data-place className="h-10 px-4 rounded-full bg-ink text-white text-[14.5px] font-semibold press disabled:opacity-50">
        {busy === 'place' ? 'Placing…' : 'Place it'}
      </button>
      <button onClick={() => answer('skip')} disabled={busy != null} data-skip className="h-10 px-4 rounded-full border border-line bg-white text-[14.5px] font-semibold press disabled:opacity-50">
        Skip this one
      </button>
      <span className="ml-auto text-[12px] text-ink-3 num">{left > 0 ? `${left}m left` : 'expiring'}</span>
    </div>
  )
}

/** Coming back: what it did while you were away, what it is watching, and one question. */
function BackCard({ away, read }: { away: Away[]; read: AgentRead | null }) {
  const v = useVenue()
  const m = v.market!
  const [answer, setAnswer] = useState<null | 'yes' | 'no'>(null)
  const a = away[0] ?? null
  const watch = read?.support ?? read?.resistance ?? null
  const hours = Math.max(1, Math.round((Date.now() / 1000 - (v.back?.since ?? 0)) / 3600))
  const say = async (verdict: 'yes' | 'no') => {
    setAnswer(verdict)
    if (a?.id != null) await post('/api/agent/review', { id: a.id, verdict }).catch(() => tell('I couldn’t save that. Try again in a moment.', 'error'))
  }
  return (
    <div className="rounded-[18px] bg-paper-2 px-3.5 py-3.5" data-back>
      <div className="flex items-start gap-3">
        <span className="mt-[1px]">
          <LiveRing size={26} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-semibold text-agent">
              Your agent · since you left, {hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)} days ago`}
            </span>
            {a?.example && <Example />}
          </div>
          <p className="mt-1 text-[14.5px] leading-[1.34] font-medium text-ink [text-wrap:pretty]">
            {a ? (
              <>
                {away.length === 1 ? 'I took one practice trade' : `I took ${away.length} practice trades`}: {a.side} {a.symbol} {a.lev}×, in at {px(a.entry)}
                {a.exit != null && a.pnl != null ? (
                  <>
                    , out at {px(a.exit)}, <span className={cx('num font-semibold', a.pnl > 0.004 ? 'text-up' : a.pnl < -0.004 ? 'text-down' : 'text-ink')}>{usd(a.pnl, { sign: true })}</span>.
                  </>
                ) : (
                  ', still open.'
                )}{' '}
                {a.marketId === v.marketId ? 'It’s marked on the chart. ' : ''}
                {watch ? `Now I’m watching ${m.symbol} at ${px(watch.price)}.` : ''}
              </>
            ) : watch ? (
              `I found nothing worth taking while you were away. I’m watching ${m.symbol} at ${px(watch.price)}, a level it ${watch.role === 'support' ? 'held' : 'turned down from'} ${watch.touches} times.`
            ) : (
              'I found nothing worth taking while you were away.'
            )}
          </p>
        </div>
      </div>
      {a && (
        <div className="mt-3 pl-[38px] flex items-center gap-2 min-h-[36px]">
          {answer ? (
            <motion.span initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} className="text-[14px] font-semibold">
              {answer === 'yes' ? 'Noted. I’ll keep taking those.' : 'Noted. I’ll skip that setup.'}
            </motion.span>
          ) : (
            <>
              <span className="text-[14px] font-semibold flex-1">Would you have taken my trade?</span>
              <button onClick={() => say('yes')} data-review="yes" className="h-9 px-4 rounded-full bg-white border border-line text-[13.5px] font-semibold press">
                Yes
              </button>
              <button onClick={() => say('no')} data-review="no" className="h-9 px-4 rounded-full bg-white border border-line text-[13.5px] font-semibold press">
                No
              </button>
            </>
          )}
        </div>
      )}
      <div className="mt-2.5 pl-[38px] flex items-center gap-4 text-[13px] font-semibold">
        <button onClick={() => v.open('everything')} data-everything className="text-ink underline underline-offset-[3px] decoration-line">
          Everything it did
        </button>
        <button onClick={v.dismissBack} data-back-done className="text-ink-3">
          Back to trading
        </button>
      </div>
    </div>
  )
}

/** Desktop: the agent's column. Its line, what it noticed on this trade, its levels, then your questions. */
function AgentColumn(p: VoiceProps) {
  const v = useVenue()
  const text = useVoice(p)
  const m = v.market!
  const proposal = v.mode === 'real' ? v.real.proposals[0] : null
  const lv = [p.read?.resistance, p.read?.support].filter((x): x is NonNullable<typeof x> => Boolean(x))
  return (
    <div className="p-6 grid gap-7">
      {v.back && !(v.preview === 'tomorrow' && !p.away.length) ? (
        <BackCard away={p.away} read={p.read} />
      ) : (
        <div aria-live="polite">
          <div className="flex items-center gap-3">
            <LiveRing size={34} />
            <div className="min-w-0 flex-1">
              <div className="font-heading font-black tight text-[19px] leading-none">Your agent</div>
              <div className="text-[12.5px] text-ink-3 mt-1">{statusLine(v.me?.agent.status, v.practice.trades, v.signedIn)}</div>
            </div>
            <Noted />
          </div>
          <div className="mt-4 text-[16px] leading-[1.36] font-medium text-ink min-h-[66px] [text-wrap:pretty]">{proposal ? <ProposalText /> : <Voice text={text} />}</div>
          {proposal && (
            <div className="-ml-[38px]">
              <ProposalActions />
            </div>
          )}
        </div>
      )}

      <section>
        <h3 className="text-[12px] font-semibold text-ink-3">On this trade</h3>
        <div className="mt-2 grid gap-2">
          <AnimatePresence initial={false}>
            {v.noticed.length ? (
              v.noticed.slice(0, 4).map((x, i) => (
                <motion.div key={x.id} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: i === 0 ? 1 : 0.6, y: 0 }} exit={{ opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 36 }} className="flex gap-2.5 text-[13.5px] leading-snug">
                  <AgentRing size={11} className="mt-[4px]" />
                  <span>{x.text}</span>
                </motion.div>
              ))
            ) : (
              <motion.p key="none" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="text-[13.5px] text-ink-3 leading-snug">
                Change any word in the trade. I learn from what you change, not only from how trades end.
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </section>

      <section>
        <h3 className="text-[12px] font-semibold text-ink-3">My levels on {m.symbol} · hourly</h3>
        {lv.length ? (
          <div className="mt-1 divide-y divide-line">
            {lv.map(l => (
              <div key={l.role} className="flex items-center gap-2.5 py-2.5 text-[13.5px]">
                <span className="w-5 border-t-[2px] border-dotted border-agent" />
                <span className="num font-semibold">{px(l.price)}</span>
                <span className="text-ink-3">{l.role === 'support' ? 'held' : 'turned down'}</span>
                <span className="ml-auto num text-ink-2">{l.touches} touches</span>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-2 text-[13.5px] text-ink-3">Nothing clean yet on this chart.</p>
        )}
      </section>

      {v.signedIn ? (
        <div className="[&>section]:!p-4 [&>section]:!rounded-[20px] [&_h2]:!text-[17px]">
          <AskAgent trades={v.practice.trades} />
        </div>
      ) : (
        <section className="rounded-[20px] border border-line p-4">
          <h3 className="font-heading font-black tight text-[17px]">How it learns</h3>
          <p className="mt-1.5 text-[13.5px] text-ink-2 leading-snug">Every practice trade you build goes to your agent with the market read at that moment, your reason and each word you changed. After five trades it writes your strategy and trades it beside you on its own $1,000.</p>
        </section>
      )}
    </div>
  )
}

export function statusLine(status: string | undefined, trades: number, signedIn: boolean): string {
  if (!signedIn) return 'Reading the chart. It starts learning from your first trade.'
  if (status === 'trading') return 'Trading beside you on its own $1,000'
  if (status === 'paused') return `Paused · ${trades} ${trades === 1 ? 'trade' : 'trades'} read`
  if (status === 'ready') return `Knows your strategy · ${trades} trades read`
  return `Learning how you trade · ${trades} ${trades === 1 ? 'trade' : 'trades'} read`
}

// ---- open positions, compact ------------------------------------------------------------------------

function OpenList({ list }: { list: Pos[] }) {
  const v = useVenue()
  const sorted = [...list].sort((a, b) => Number(b.by === 'you') - Number(a.by === 'you') || (b.openedAt ?? 0) - (a.openedAt ?? 0))
  return (
    <section className="mt-4" aria-label="Open positions">
      <div className="text-[12px] font-semibold text-ink-3">
        Open · {v.mode === 'real' ? 'real money' : 'practice'} · <span className="num">{sorted.length}</span>
      </div>
      <div className="mt-1 divide-y divide-line border-b border-line">
        {sorted.map(p => {
          const mark = v.prices?.[p.marketId]?.price ?? p.real?.mark ?? null
          const pnl = p.real?.upnl ?? (p.row ? (mark != null ? livePnl(p, mark)! - (p.row.funding ?? 0) : p.row.upnl) : livePnl(p, mark))
          return (
            <button key={p.key} onClick={() => v.pick(p.marketId)} className="w-full flex items-center gap-2.5 py-2.5 text-left press">
              <span className="relative shrink-0">
                <TokenIcon src={p.icon} symbol={p.symbol} size={24} />
                {p.by === 'agent' && <AgentRing size={12} className="absolute -right-1 -bottom-1 bg-white rounded-full" />}
              </span>
              <span className="min-w-0 flex-1 text-[14px] font-semibold truncate">
                {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} <span className="num text-ink-3">{p.lev}×</span>
                {p.by === 'agent' && <span className="font-medium text-ink-3"> · your agent</span>}
              </span>
              <span className={cx('num text-[14px] font-bold', pnl == null ? 'text-ink-3' : pnl > 0.004 ? 'text-up' : pnl < -0.004 ? 'text-down' : 'text-ink')}>{pnl == null ? '…' : usd(pnl, { sign: true })}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

// ---- the position: what the ticket becomes ---------------------------------------------------------

function sentenceOf(p: { side: 'long' | 'short'; symbol: string; margin: number; lev: number; entry: number; stop: number | null; target: number | null }): string {
  const away = (x: number) => pct(Math.abs(x - p.entry) / p.entry, { dp: 1 }).replace('.0%', '%')
  return `${p.side === 'long' ? 'Long' : 'Short'} ${p.symbol} with ${money(p.margin)} at ${p.lev}×${p.stop != null ? `, stop loss ${away(p.stop)}` : ', no stop loss'}${p.target != null ? `, take profit ${away(p.target)}` : ''}.`
}

function PositionPanel({ p, onAnother }: { p: Pos; onAnother: () => void }) {
  const v = useVenue()
  const nowS = useNow(30_000)
  const trade = useTrade()
  const [closing, setClosing] = useState(false)
  const [stops, setStops] = useState(false)
  const realPos = p.account === 'real'
  const mark = v.prices?.[p.marketId]?.price ?? p.real?.mark ?? v.price
  const pnl = p.real?.upnl ?? (p.row ? (mark != null ? livePnl(p, mark)! - (p.row.funding ?? 0) : p.row.upnl) : livePnl(p, mark))
  const size = p.margin * p.lev
  const toLiq = mark != null && p.liq != null ? Math.abs(mark - p.liq) / mark : null
  const funding = v.perps.find(m => m.id === p.marketId)?.funding ?? null
  const hourly = fundingHour(p.side, size, funding)
  const fresh = p.openedAt != null && Date.now() / 1000 - p.openedAt < 4

  const close = async () => {
    setClosing(true)
    try {
      if (realPos) {
        await v.money.close(p.symbol)
        tell(`Closed on Pacifica${pnl != null ? `: ${usd(pnl, { sign: true })}` : ''}.`, 'ok')
      } else if (p.row) {
        const out = await trade.mutateAsync({ action: 'close', id: p.row.id })
        const pos = asView(out.position as unknown as Record<string, unknown>)
        v.tradeDone('close', pos)
        v.setDebrief(pos)
      }
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Couldn’t close it.', 'error')
    } finally {
      setClosing(false)
    }
  }

  return (
    <div data-position>
      {/* the sentence closes up into the position's caption */}
      <motion.p initial={fresh ? { fontSize: '24px', fontWeight: 900, color: '#0B0B0C' } : false} animate={{ fontSize: '14px', fontWeight: 600, color: '#3F3F46' }} transition={{ duration: 0.5, ease: [0.3, 0.7, 0.2, 1] }} className="leading-snug num origin-left">
        {sentenceOf(p)} {realPos && <span className="text-ink-3 font-medium">Real USDC on Pacifica.</span>} {realPos && v.money.example && <Example />}
      </motion.p>
      <div className="mt-3 flex items-end justify-between gap-3">
        <div className={cx('num font-heading font-black tracking-[-0.03em] text-[46px] lg:text-[54px] leading-[0.95]', pnl == null ? 'text-ink-3' : pnl > 0.004 ? 'text-up' : pnl < -0.004 ? 'text-down' : 'text-ink')}>{pnl == null ? '…' : usd(pnl, { sign: true })}</div>
        <div className="text-right text-[12.5px] text-ink-3 num pb-1">
          {pnl != null && <div className={cx('font-semibold', pnl > 0.004 ? 'text-up' : pnl < -0.004 ? 'text-down' : 'text-ink')}>{pct(pnl / p.margin, { sign: true, dp: 1 })}</div>}
          {p.openedAt != null && <div>open {held(Math.max(0, nowS - p.openedAt))}</div>}
        </div>
      </div>
      <Rail p={p} mark={mark} />
      <p className="mt-3 text-[12.5px] text-ink-3 num leading-snug">
        Entry {px(p.entry)}
        {p.liq != null ? ` · liquidation ${px(p.liq)}${toLiq != null ? `, ${pct(toLiq, { dp: 1 })} away` : ''}` : ''} · funding {Math.abs(hourly) < 0.01 ? 'under a cent' : usd(Math.abs(hourly))} an hour {hourly >= 0 ? 'paid' : 'earned'}
      </p>
      <div className="mt-4 grid grid-cols-[1fr_auto] gap-2">
        <button onClick={close} disabled={closing} data-close className="h-[54px] rounded-[16px] bg-ink text-white text-[16.5px] font-semibold press hover:bg-[#26262A] disabled:opacity-50 num">
          {closing ? 'Closing…' : `Close trade${pnl != null ? ` · ${usd(pnl, { sign: true })}` : ''}`}
        </button>
        {!realPos && (
          <button onClick={() => setStops(true)} className="h-[54px] px-4 rounded-[16px] border border-line text-[14.5px] font-semibold press hover:border-ink">
            Move stop
          </button>
        )}
      </div>
      <button onClick={onAnother} className="mt-2 w-full h-10 text-[14px] font-semibold text-ink-2 press">
        Write another trade
      </button>
      {!realPos && <StopsSheet p={p} open={stops} onClose={() => setStops(false)} />}
    </div>
  )
}

/** The rail from your stop to your take profit, with the price travelling along it. */
function Rail({ p, mark }: { p: Pos; mark: number | null }) {
  const long = p.side === 'long'
  const lossEnd = p.stop ?? p.liq ?? p.entry * (long ? 0.9 : 1.1)
  const winEnd = p.target ?? p.entry + (p.entry - lossEnd) * 1.5
  const lo = Math.min(lossEnd, winEnd)
  const hi = Math.max(lossEnd, winEnd)
  const at = (n: number) => Math.max(0, Math.min(100, ((n - lo) / (hi - lo)) * 100))
  const x = (n: number) => `${at(n)}%`
  const m = mark ?? p.entry
  const winning = long ? m >= p.entry : m <= p.entry
  const a = Math.min(at(m), at(p.entry))
  const b = Math.max(at(m), at(p.entry))
  return (
    <div className="mt-5">
      <div className="relative h-[26px]" aria-hidden>
        <div className="absolute inset-x-0 top-[12px] h-[2px] rounded-full bg-[#E4E4E0]" />
        <motion.div className={cx('absolute top-[11px] h-[4px] rounded-full', winning ? 'bg-up' : 'bg-down')} initial={false} animate={{ left: `${a}%`, right: `${100 - b}%` }} transition={{ duration: 0.4 }} />
        <span className="absolute top-[6px] w-[2px] h-[14px] bg-ink-3 -translate-x-1/2" style={{ left: x(p.entry) }} />
        <motion.span className="absolute top-[5px] w-[16px] h-[16px] -ml-[8px] rounded-full bg-ink border-[3px] border-white shadow-[0_0_0_1px_rgba(11,11,12,.25)]" initial={false} animate={{ left: x(m) }} transition={{ duration: 0.4 }} />
      </div>
      <div className="flex justify-between text-[12px] num mt-0.5" style={{ flexDirection: long ? 'row' : 'row-reverse' }}>
        <span className="text-ink-2">
          <span className="font-semibold">{p.stop != null ? 'Stop' : 'Liquidation'}</span> {px(lossEnd)}
        </span>
        <span className="text-ink-2">{p.target != null ? <><span className="font-semibold">Take profit</span> {px(winEnd)}</> : <span className="text-ink-3">no take profit</span>}</span>
      </div>
    </div>
  )
}

const STOP_OPTS = [0.01, 0.02, 0.03, 0.05]
const TARGET_OPTS = [0.02, 0.04, 0.06, 0.1]
const near = (a: number | null, b: number) => a != null && Math.abs(a - b) < 0.0015

/** Move the stop or take profit on an open practice trade. A stop moved further away is a habit your agent notes. */
function StopsSheet({ p, open, onClose }: { p: Pos; open: boolean; onClose: () => void }) {
  const v = useVenue()
  const trade = useTrade()
  const long = p.side === 'long'
  const away = (x: number | null) => (x == null ? null : Math.abs(x - p.entry) / p.entry)
  const liqDist = p.liq != null ? Math.abs(p.entry - p.liq) / p.entry : 1
  const [stopPct, setStopPct] = useState<number | null>(away(p.stop))
  const [targetPct, setTargetPct] = useState<number | null>(away(p.target))
  useEffect(() => {
    if (!open) return
    setStopPct(away(p.stop))
    setTargetPct(away(p.target))
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  const size = p.margin * p.lev
  const stop = stopPct == null ? null : long ? p.entry * (1 - stopPct) : p.entry * (1 + stopPct)
  const target = targetPct == null ? null : long ? p.entry * (1 + targetPct) : p.entry * (1 - targetPct)
  const lossAt = (x: number | null) => (x == null ? p.margin : Math.min(p.margin, size * x))
  const wider = p.stop != null && (stop == null || (long ? stop < p.stop - 1e-9 : stop > p.stop + 1e-9))
  const opts = (base: number[], cur: number | null, cap = 1) => {
    const o = base.filter(x => x < cap)
    if (cur != null && !o.some(x => near(cur, x))) o.push(cur)
    return o.sort((a, b) => a - b)
  }
  const label = (x: number) => pct(x, { dp: Math.abs(x * 100 - Math.round(x * 100)) < 0.05 ? 0 : 1 })
  const save = async () => {
    if (!p.row) return
    try {
      const out = await trade.mutateAsync({ action: 'stops', id: p.row.id, stop, target })
      v.tradeDone('stops', asView(out.position as unknown as Record<string, unknown>))
      onClose()
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Couldn’t move it.', 'error')
    }
  }
  const row = (title: string, list: number[], cur: number | null, set: (x: number | null) => void) => (
    <>
      <div className="mt-4 text-[13px] font-semibold text-ink">{title}</div>
      <div className="mt-1.5 flex gap-2">
        {list.map(x => (
          <button key={x} type="button" onClick={() => set(x)} aria-pressed={near(cur, x)} className={cx('flex-1 h-11 rounded-[14px] text-[15px] font-semibold num press', near(cur, x) ? 'bg-ink text-white' : 'bg-paper-2')}>
            {label(x)}
          </button>
        ))}
        <button type="button" onClick={() => set(null)} aria-pressed={cur == null} className={cx('flex-1 h-11 rounded-[14px] text-[15px] font-semibold press', cur == null ? 'bg-ink text-white' : 'bg-paper-2')}>
          None
        </button>
      </div>
    </>
  )
  return (
    <Sheet open={open} onClose={onClose} title={<div className="font-heading font-black tight text-[22px]">Stop and take profit</div>}>
      <div className="text-[13px] text-ink-3 num -mt-1">{sentenceOf(p)}</div>
      {row('Stop loss', opts(STOP_OPTS, away(p.stop), liqDist * 0.95), stopPct, setStopPct)}
      <p className="text-[13.5px] text-ink-2 mt-2 leading-snug num">{stop != null ? `If ${p.symbol} ${long ? 'falls' : 'rises'} to ${px(stop)}, you lose about ${usd(lossAt(stopPct))}, not your ${money(p.margin)}.` : `No stop: only liquidation${p.liq != null ? ` at ${px(p.liq)}` : ''} would close a losing trade.`}</p>
      {row('Take profit', opts(TARGET_OPTS, away(p.target)), targetPct, setTargetPct)}
      {wider && (
        <p className="mt-4 flex gap-2.5 text-[13.5px] leading-snug">
          <AgentRing size={13} className="mt-[3px]" />
          <span>That moves your stop further away: up to −{usd(lossAt(stopPct))}. I’ll note it, and this trade won’t count as clean.</span>
        </p>
      )}
      <Btn className="w-full mt-5" onClick={save} disabled={trade.isPending}>
        {trade.isPending ? 'Saving…' : 'Save stop and take profit'}
      </Btn>
    </Sheet>
  )
}

// ---- the debrief -----------------------------------------------------------------------------------

function Debrief({ p, onNext }: { p: PositionView; onNext: () => void }) {
  const v = useVenue()
  const pnl = p.pnl ?? 0
  const step = v.path.recent.find(s => s.id === p.id)
  const ctx = (p.context ?? {}) as { stopPct?: number | null; riskPct?: number; chased?: boolean | null; lastResult?: 'win' | 'loss' | null; sinceLastMin?: number | null; sizeVsLast?: number | null; widened?: boolean }
  const check = step ? { clean: step.clean, broken: step.broken } : cleanCheck({ stopPct: ctx.stopPct ?? null, riskPct: ctx.riskPct ?? p.margin / 1000, leverage: p.leverage, widened: ctx.widened, chased: ctx.chased, lastResult: ctx.lastResult, sinceLastMin: ctx.sinceLastMin, sizeVsLast: ctx.sizeVsLast, liquidated: p.reason === 'liquidated' })
  const took = tookFrom(p)
  const how = p.reason === 'stop' ? 'closed at your stop' : p.reason === 'target' ? 'closed at your take profit' : p.reason === 'liquidated' ? 'liquidated' : 'closed'
  return (
    <div data-debrief>
      <p className="text-[14px] font-semibold text-ink-2 num">
        {p.side === 'long' ? 'Long' : 'Short'} {p.symbol} {p.leverage}× · {how}
        {p.closed_at ? ` after ${held(Math.max(0, p.closed_at - p.opened_at))}` : ''}
      </p>
      <div className={cx('mt-2 num font-heading font-black tracking-[-0.03em] text-[46px] lg:text-[54px] leading-[0.95]', pnl > 0.004 ? 'text-up' : pnl < -0.004 ? 'text-down' : 'text-ink')}>{usd(pnl, { sign: true })}</div>
      <p className="mt-3 text-[17px] font-semibold leading-snug">{check.clean ? 'Clean.' : `Not clean: ${RULE_TEXT[check.broken[0]].replace(/^./, c => c.toLowerCase())}.`}</p>
      {check.clean && ctx.stopPct != null && ctx.riskPct != null && (
        <p className="mt-0.5 text-[14px] text-ink-3 num">
          A stop before you opened, {(riskAtStop({ stopPct: ctx.stopPct, riskPct: ctx.riskPct, leverage: p.leverage }) * 100).toFixed(1)}% of your balance at risk, {p.leverage}×.
        </p>
      )}
      <div className="mt-2 grid gap-2">
        {took.slice(1).map((t, i) => (
          <motion.p key={i} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.25 + i * 0.2 }} className="flex gap-2.5 text-[14.5px] leading-snug">
            <AgentRing size={13} className="mt-[4px]" />
            <span>{t}</span>
          </motion.p>
        ))}
      </div>
      <button onClick={onNext} data-next className="mt-5 h-[54px] w-full rounded-[16px] bg-ink text-white text-[16.5px] font-semibold press hover:bg-[#26262A]">
        Write the next trade
      </button>
      <p className="mt-2.5 text-center text-[12.5px] text-ink-3 num">
        {v.path.ready ? 'Real money is open.' : `${v.path.clean} of ${v.path.needed} clean trades toward real money`} · fees {usd((p.fee_open ?? 0) + (p.fee_close ?? 0))}
      </p>
    </div>
  )
}

// ---- "Everything it did" ---------------------------------------------------------------------------

function EverythingSheet({ away }: { away: Away[] }) {
  const v = useVenue()
  const since = v.back?.since ?? 0
  const events = (v.me?.events ?? []).filter(e => e.at >= since).slice(0, 12)
  const a = v.me?.agent
  return (
    <Sheet open={v.sheet === 'everything'} onClose={v.close} tall title={<div className="font-heading font-black tight text-[22px]">Everything it did</div>}>
      <div className="grid grid-cols-2 gap-2.5">
        <div className="rounded-[18px] bg-paper-2 p-3.5">
          <div className="text-[12px] text-ink-3">You · practice</div>
          <div className="num font-heading font-black tight text-[21px] mt-0.5">{usd(v.practice.equity)}</div>
        </div>
        <div className="rounded-[18px] bg-paper-2 p-3.5">
          <div className="text-[12px] text-ink-3 flex items-center gap-1.5">
            <AgentRing size={11} /> Your agent · practice
          </div>
          <div className="num font-heading font-black tight text-[21px] mt-0.5">{a ? usd(a.equity) : '—'}</div>
        </div>
      </div>
      <h3 className="mt-5 text-[13px] font-semibold text-ink-3">Its trades since you left</h3>
      {away.length ? (
        <div className="mt-1 divide-y divide-line">
          {away.map((t, i) => (
            <div key={i} className="py-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[15px] font-semibold">
                  {t.side === 'long' ? 'Long' : 'Short'} {t.symbol} <span className="num">{t.lev}×</span> {t.example && <Example className="ml-1" />}
                </span>
                <span className={cx('num text-[15px] font-bold', t.pnl == null ? 'text-ink-3' : t.pnl > 0.004 ? 'text-up' : t.pnl < -0.004 ? 'text-down' : 'text-ink')}>{t.pnl == null ? 'open' : usd(t.pnl, { sign: true })}</span>
              </div>
              <div className="text-[12.5px] text-ink-3 num mt-0.5">
                In at {px(t.entry)}
                {t.exit != null ? ` · out at ${px(t.exit)}` : ''}
              </div>
              {t.why && <p className="mt-1.5 text-[13.5px] text-ink-2 leading-snug">“{plain(t.why)}”</p>}
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-[14px] text-ink-2">No trades. It only trades setups that match how you trade.</p>
      )}
      {events.length > 0 && (
        <>
          <h3 className="mt-4 text-[13px] font-semibold text-ink-3">Its log</h3>
          <ul className="mt-1.5 grid gap-2">
            {events.map((e, i) => (
              <li key={i} className="flex gap-2.5 text-[13.5px] leading-snug text-ink-2">
                <AgentRing size={11} className="mt-[4px]" />
                <span>{plain(e.text)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <Btn
        className="w-full mt-5"
        onClick={() => {
          v.close()
          v.dismissBack()
        }}
      >
        Write today’s trade
      </Btn>
    </Sheet>
  )
}

// ---- the market sheet: every venue number, and CoinGecko's market context --------------------------

type Context = { rank: number | null; marketCapUsd: number | null; volume24hUsd: number | null; change24h: number | null; change7d: number | null; athDrawdown: number | null; price: number | null }

function MarketSheet() {
  const v = useVenue()
  const m = v.market
  const open = v.sheet === 'market'
  const symbol = m?.symbol ?? null
  const [ctx, setCtx] = useState<{ symbol: string; data: Context | null } | null>(null)
  const have = ctx?.symbol ?? null
  useEffect(() => {
    if (!open || !symbol || have === symbol) return
    let on = true
    fetch(`/api/market/context?symbol=${encodeURIComponent(symbol)}`)
      .then(r => (r.ok ? r.json() : { context: null }))
      .then((d: { context: Context | null }) => on && setCtx({ symbol, data: d.context }))
      .catch(() => on && setCtx({ symbol, data: null }))
    return () => {
      on = false
    }
  }, [open, symbol, have])
  if (!m) return null
  const perp = m.kind === 'perp'
  const funding = v.prices?.[m.id]?.funding ?? m.funding ?? null
  const c = ctx?.symbol === m.symbol ? ctx.data : null
  const loading = ctx?.symbol !== m.symbol
  const gap = c?.price != null && v.price != null ? (v.price - c.price) / c.price : null
  const cell = (label: string, value: ReactNode, note?: string) => (
    <div className="py-2.5">
      <div className="text-[11.5px] font-medium text-ink-3">{label}</div>
      <div className="num text-[15.5px] font-semibold mt-0.5">{value}</div>
      {note && <div className="text-[11.5px] text-ink-3 mt-0.5 leading-snug">{note}</div>}
    </div>
  )
  return (
    <Sheet
      open={open}
      onClose={v.close}
      tall
      title={
        <div className="flex items-center gap-2.5">
          <TokenIcon src={m.icon} symbol={m.symbol} size={30} />
          <div>
            <div className="font-heading font-black tight text-[20px] leading-none">{venueName(m)}</div>
            <div className="text-[12px] text-ink-3 mt-1">{perp ? `${m.name} · Pacifica · Solana mainnet` : `${m.name} · Solana token · practice`}</div>
          </div>
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-x-6 divide-y divide-line [&>*:nth-child(2)]:border-t-0">
        {cell('Price', v.price != null ? px(v.price) : '—')}
        {cell('24h', <Change value={v.change} />)}
        {cell('24h volume', compact(m.volume24h))}
        {perp ? cell('Funding · 1h', fundingText(funding), (funding ?? 0) >= 0 ? 'Longs pay shorts' : 'Shorts pay longs') : cell('Liquidity', compact(m.liquidity))}
        {cell('Max leverage', `${m.maxLeverage}×`)}
        {perp ? cell('Smallest order', m.minOrder != null ? `$${m.minOrder}` : '—') : cell('Real money', 'Perps only')}
        {cell('Fee', '0.04% a side')}
        {cell('Settles in', 'USDC')}
      </div>
      <h3 className="mt-5 text-[13px] font-semibold text-ink-3 flex items-center justify-between">
        <span>Market context</span>
        <span className="font-medium">from CoinGecko</span>
      </h3>
      {loading ? (
        <div className="mt-2 h-[120px] rounded-[16px] bg-paper-2 animate-pulse" />
      ) : c ? (
        <>
          <div className="grid grid-cols-2 gap-x-6 divide-y divide-line [&>*:nth-child(2)]:border-t-0">
            {cell('Rank', c.rank != null ? `#${c.rank}` : '—')}
            {cell('Market cap', compact(c.marketCapUsd))}
            {cell('24h volume, all exchanges', compact(c.volume24hUsd))}
            {cell('7 days', <Change value={c.change7d} />)}
          </div>
          {gap != null && c.price != null && (
            <p className="mt-3 rounded-[14px] bg-paper-2 px-3.5 py-3 text-[13.5px] text-ink-2 leading-snug num">
              <span className="font-semibold text-ink">Price check.</span> CoinGecko has {m.symbol} at {px(c.price)}; Pacifica’s mark is {pct(Math.abs(gap), { dp: 2 })} {gap >= 0 ? 'above' : 'below'} it.
            </p>
          )}
        </>
      ) : (
        <p className="mt-2 text-[13.5px] text-ink-3">CoinGecko doesn’t list {m.symbol}, so there’s no wider market context for it.</p>
      )}
      <Btn className="w-full mt-5" onClick={v.close}>
        Trade {m.symbol}
      </Btn>
    </Sheet>
  )
}

'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import toast from 'react-hot-toast'
import type { Market } from '@/lib/markets/types'
import type { Rule } from '@/lib/agent/learn'
import { liquidationPrice, TAKER_FEE, TOKEN_FUNDING, type Side } from '@/lib/practice/math'
import { BECAUSE, type Because } from '@/lib/practice/draft'
import type { TradeFacts } from '@/lib/graduation/rules'
import { CurvePreview } from '../graduate/CurvePreview'
import { pct, px, usd } from '@/lib/client/format'
import { useGuest, useTrade, type Me } from '@/lib/client/hooks'
import type { ChartLevel, ChartZone } from '../chart/PriceChart'
import { AgentLine, AgentRing } from '../agent/AgentMarks'
import { TokenIcon, useNow } from '../kit'
import { cx } from '../ui'

/**
 * A perp is one sentence: "Long SOL with $100 at 5×, stop loss 2%." The sentence is the order form.
 * Tap any word to change it, and the chart answers: the liquidation line walks toward the price as the
 * leverage rises, a stop paints the band you'd lose. Once your agent has learned from you, it draws its
 * line (the mark's, two hollow rings) under the one word your own trades disagree with, says why on your
 * numbers, and offers a one-tap fix.
 */

export type Draft = { side: Side; amount: number; lev: number; stopPct: number | null; targetPct: number | null }
export type Preview = { levels: ChartLevel[]; zone: ChartZone | null }
type Word = 'side' | 'market' | 'amount' | 'lev' | 'stop' | 'target'
type Nudge = { word: Word; text: string; fix?: { label: string; to: Partial<Draft> }; keep: string }
const WORD_KEYS: [keyof Draft, Word][] = [
  ['side', 'side'],
  ['amount', 'amount'],
  ['lev', 'lev'],
  ['stopPct', 'stop'],
  ['targetPct', 'target'],
]
/** Your reason, one tap. Optional, and your agent learns which reasons pay you. */
const BECAUSE_LABEL: Record<Because, string> = { trend: 'Trend', level: 'Level', dip: 'Dip', pump: 'Pump', 'after-loss': 'After a loss', hunch: 'Hunch' }


function levChoices(max: number): number[] {
  const all = [1, 2, 3, 5, 10, 20, 50].filter(x => x <= Math.max(1, max))
  if (max > 1 && !all.includes(max)) all.push(max)
  const pick = all.length > 5 ? all.filter(x => x !== 1) : all
  return pick.slice(-5)
}

export function Composer({
  market,
  price,
  me,
  hasSession,
  initialSide,
  initial,
  demo = false,
  onPreview,
  onPickMarket,
  onOpened,
}: {
  market: Market
  price: number | null
  me: Me | undefined
  hasSession: boolean
  initialSide: Side | null
  /** A sentence carried over from the first screen. */
  initial?: Partial<Draft>
  /** On the first screen: the same sentence, but the button starts practice instead of opening a trade. */
  demo?: boolean
  onPreview: (p: Preview) => void
  onPickMarket: () => void
  onOpened?: (d: Draft) => void
}) {
  const trade = useTrade()
  const guest = useGuest()
  const now = useNow(30_000)
  const maxLev = Math.max(1, market.maxLeverage)
  const s = me?.agent.learned?.strategy ?? null
  const balance = me?.you.balance ?? 1000
  const [d, setD] = useState<Draft>(() => {
    const base: Draft = { side: initialSide ?? 'long', amount: 100, lev: Math.min(demo ? 10 : (s?.leverage ?? 5), maxLev), stopPct: demo ? null : (s?.stopPct ?? 0.02), targetPct: null }
    const out = { ...base, ...initial }
    return { ...out, lev: Math.max(1, Math.min(out.lev, maxLev)), amount: out.amount > 0 ? out.amount : 100 }
  })
  const [active, setActive] = useState<Word | null>(null)
  const [hint, setHint] = useState(false)
  // A one-time cue that the words are controls; gone after the first tap, remembered per browser.
  useEffect(() => {
    try {
      if (!localStorage.getItem('nv-tapped')) setHint(true)
    } catch {}
  }, [])
  const tapped = () => {
    setHint(false)
    try {
      localStorage.setItem('nv-tapped', '1')
    } catch {}
  }
  const [nudgeAt, setNudgeAt] = useState(0)
  const [kept, setKept] = useState<Word[]>([])
  // What happened while you wrote it: words you changed and advice you took or kept. It goes with the
  // trade, so your agent learns the leverage you backed off from, not only how trades ended.
  const [log, setLog] = useState<{ edits: { word: string; from: number | string | null; to: number | string | null }[]; nudges: { word: string; action: 'fix' | 'keep' }[] }>({ edits: [], nudges: [] })
  const [because, setBecause] = useState<Because | null>(null)
  const set = (p: Partial<Draft>) => {
    const changed = WORD_KEYS.filter(([k]) => k in p && p[k] !== d[k]).map(([k, word]) => ({ word, from: d[k], to: p[k] ?? null }))
    if (changed.length) setLog(l => ({ ...l, edits: [...l.edits, ...changed].slice(-30) }))
    setD(x => ({ ...x, ...p }))
  }
  const noteNudge = (word: Word, action: 'fix' | 'keep') => setLog(l => ({ ...l, nudges: [...l.nudges, { word, action }].slice(-10) }))
  useEffect(() => setD(x => ({ ...x, lev: Math.min(x.lev, maxLev) })), [maxLev])

  const n = useMemo(() => {
    if (price == null) return null
    const size = d.amount * d.lev
    const fee = size * TAKER_FEE
    const liq = liquidationPrice(price, d.side, d.lev, maxLev)
    const liqDist = Math.abs(price - liq) / price
    const stop = d.stopPct != null ? (d.side === 'long' ? price * (1 - d.stopPct) : price * (1 + d.stopPct)) : null
    const target = d.targetPct != null ? (d.side === 'long' ? price * (1 + d.targetPct) : price * (1 - d.targetPct)) : null
    const risk = d.stopPct != null ? Math.min(d.amount, size * d.stopPct + fee * 2) : d.amount
    const win = d.targetPct != null ? size * d.targetPct - fee * 2 : null
    const hourly = size * Math.abs(market.kind === 'perp' ? (market.funding ?? 0) : TOKEN_FUNDING)
    const stopTooFar = d.stopPct != null && d.stopPct >= liqDist * 0.95
    return { size, fee, liq, liqDist, stop, target, risk, win, hourly, stopTooFar }
  }, [price, d, maxLev, market.kind, market.funding])

  const dropWord = d.side === 'long' ? 'drop' : 'rise'
  const fallWord = d.side === 'long' ? 'falls' : 'rises'

  // What the chart draws for this sentence: the liquidation line and zone, the stop band, the take profit.
  useEffect(() => {
    if (!n || price == null) return onPreview({ levels: [], zone: null })
    const levels: ChartLevel[] = [{ price: n.liq, tone: 'liq', label: `At ${d.lev}×, liquidated at ${px(n.liq)}, ${pct(n.liqDist, { dp: 1 })} away` }]
    if (n.stop != null) levels.push({ price: n.stop, tone: 'stop', label: `Stop loss ${px(n.stop)} · −${usd(n.risk)}` })
    if (n.target != null) levels.push({ price: n.target, tone: 'target', label: `Take profit ${px(n.target)}` })
    const zone: ChartZone = n.stop != null ? { from: price, to: n.stop, tone: 'risk' } : { from: price, to: n.liq, tone: 'liq' }
    onPreview({ levels, zone })
  }, [n, price, d.lev, onPreview])

  // Your agent's word on this draft, from your own trades. Silent until it has learned you.
  const lines = s?.lines ?? []
  const why = (key: string) => lines.find((l: Rule) => l.key === key)?.why
  const nudges: Nudge[] = useMemo(() => {
    if (!s || !n || price == null) return []
    const out: Nudge[] = []
    if (d.lev > s.leverage && !kept.includes('lev'))
      out.push({ word: 'lev', text: `${why('leverage') ?? `Your strategy uses ${s.leverage}×.`} At ${d.lev}×, a ${pct(n.liqDist, { dp: 1 })} ${dropWord} takes all ${usd(d.amount)}.`, fix: { label: `Change to ${s.leverage}×`, to: { lev: Math.min(s.leverage, maxLev) } }, keep: `Keep ${d.lev}×` })
    if (d.stopPct == null && !kept.includes('stop')) {
      const at = d.side === 'long' ? price * (1 - s.stopPct) : price * (1 + s.stopPct)
      out.push({ word: 'stop', text: `${why('stop') ?? 'Your strategy always sets a stop loss.'} One ${pct(s.stopPct)} away caps this trade near ${usd(Math.min(d.amount, n.size * s.stopPct))}.`, fix: { label: `Add stop at ${px(at)}`, to: { stopPct: s.stopPct } }, keep: 'No stop' })
    }
    const last = me?.you.closed?.[0]
    if (last && (last.pnl ?? 0) < 0 && last.closed_at && now - last.closed_at < s.cooldownMin * 60 && !kept.includes('side'))
      out.push({ word: 'side', text: `You lost your last trade ${Math.max(1, Math.round((now - last.closed_at) / 60))} minutes ago.${why('wait') ? ` ${why('wait')}` : ''} Your strategy waits ${s.cooldownMin >= 60 ? 'an hour' : `${s.cooldownMin} minutes`}.`, keep: 'Trade anyway' })
    return out
  }, [s, n, price, d, kept, me?.you.closed, now, maxLev, dropWord]) // eslint-disable-line react-hooks/exhaustive-deps
  const nudge = nudges[Math.min(nudgeAt, Math.max(0, nudges.length - 1))] ?? null

  const thin = market.maxLeverage < 1
  const tooMuch = d.amount + (n?.fee ?? 0) > balance + 1e-9
  const busy = trade.isPending || guest.isPending
  const canOpen = !thin && price != null && n != null && d.amount >= 1 && !tooMuch && !n.stopTooFar && !busy
  const holding = n ? (n.hourly >= 0.01 ? `a holding fee of about ${usd(n.hourly)} an hour` : 'a holding fee under a cent an hour') : ''

  const open = async () => {
    if (!n || price == null) return
    if (demo) return onOpened?.(d)
    try {
      if (!hasSession) await guest.mutateAsync()
      await trade.mutateAsync({ action: 'open', market: market.id, side: d.side, margin: d.amount, leverage: d.lev, stop: n.stop, target: n.target, draft: { ...log, because } })
      toast.success(`${d.side === 'long' ? 'Long' : 'Short'} ${market.symbol} ${d.lev}× is open. Your agent is watching it.`)
      setLog({ edits: [], nudges: [] })
      setBecause(null)
      onOpened?.(d)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Couldn’t open the trade.')
    }
  }

  if (thin)
    return <p className="rounded-[18px] bg-paper-2 p-4 text-[14px] text-ink-2 leading-snug">{market.symbol} doesn’t have enough liquidity to practise safely: one trade would move its price.</p>

  const chips = (w: Word): ReactNode => {
    if (w === 'side')
      return (
        <div className="grid grid-cols-2 gap-2">
          {(['long', 'short'] as const).map(k => (
            <Choice key={k} on={d.side === k} onClick={() => set({ side: k })} big>
              <span className="text-[17px] font-bold">{k === 'long' ? 'Up ↗' : 'Down ↘'}</span>
              <span className={cx('block text-[12px] font-medium', d.side === k ? 'text-white/70' : 'text-ink-3')}>{k === 'long' ? 'that’s a long' : 'that’s a short'}</span>
            </Choice>
          ))}
        </div>
      )
    if (w === 'amount') return <AmountChips value={d.amount} balance={balance} onPick={v => set({ amount: v })} />
    if (w === 'lev')
      return (
        <div className="flex gap-2">
          {levChoices(maxLev).map(v => (
            <Choice key={v} on={d.lev === v} onClick={() => set({ lev: v })}>
              <span className="num">{v}×</span>
            </Choice>
          ))}
        </div>
      )
    if (w === 'stop' || w === 'target') {
      const opts = w === 'stop' ? [0.01, 0.02, 0.03, 0.05].filter(x => !n || x < n.liqDist * 0.95) : [0.02, 0.04, 0.06, 0.1]
      const cur = w === 'stop' ? d.stopPct : d.targetPct
      return (
        <div className="flex gap-2 flex-wrap">
          {opts.map(v => (
            <Choice key={v} on={cur === v} onClick={() => set(w === 'stop' ? { stopPct: v } : { targetPct: v })}>
              <span className="num">{pct(v, { dp: 0 })}</span>
            </Choice>
          ))}
          <Choice on={cur == null} onClick={() => set(w === 'stop' ? { stopPct: null } : { targetPct: null })}>
            None
          </Choice>
        </div>
      )
    }
    return null
  }

  const consequence = (w: Word | null): string | null => {
    if (!n) return null
    if (w === 'side') return d.side === 'long' ? `Long: you make money if ${market.symbol} goes up.` : `Short: you make money if ${market.symbol} goes down.`
    if (w === 'amount') return `This is what you put in. It’s the most you can lose on this trade.`
    if (w === 'market') return null
    if (w === 'lev') return `At ${d.lev}×, your ${usd(d.amount).replace('.00', '')} trades like ${usd(n.size).replace('.00', '')}, so gains and losses are ${d.lev}× too. A ${pct(n.liqDist, { dp: 1 })} ${dropWord} takes all of it: you’d be liquidated at ${px(n.liq)}.`
    if (w === 'stop') return n.stop != null ? `If ${market.symbol} ${fallWord} to ${px(n.stop)}, you lose about ${usd(n.risk)}, not your ${usd(d.amount)}.` : `No stop loss: only liquidation would close a losing trade, at ${px(n.liq)}.`
    if (w === 'target') return n.target != null ? `At ${px(n.target)} it closes for you, with about ${usd(n.win ?? 0, { sign: true })}.` : 'No take profit: you close it yourself.'
    return null
  }

  // ---- the sentence ----------------------------------------------------------------------------------
  // A word of the sentence: a render function, not a component, so taps never remount the buttons.
  const word = (w: Word, children: ReactNode, label: string) => (
    <span key={w} className="relative inline-flex flex-col items-stretch align-baseline">
      <button
        type="button"
        aria-label={label}
        onClick={() => {
          tapped()
          if (w === 'market') onPickMarket()
          else setActive(a => (a === w ? null : w))
        }}
        aria-expanded={active === w}
        className={cx('group rounded-[14px] pl-2.5 pr-1.5 py-0.5 -my-0.5 transition-colors press inline-flex items-center gap-1.5 border', active === w ? 'bg-ink text-white border-ink' : 'bg-paper-2 border-transparent hover:border-line')}
      >
        {children}
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden className={cx('shrink-0 transition-transform', active === w ? 'rotate-180 text-white/70' : 'text-ink-3')}>
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {nudge?.word === w && active !== w && <AgentLine className="absolute left-2 right-2 -bottom-[9px]" />}
    </span>
  )

  return (
    <div className="grid gap-4">
      {hint && <div className="text-[13px] font-semibold text-ink-3 -mb-2">Tap any word to change it</div>}
      <div className="font-heading font-black tight text-[26px] sm:text-[30px] md:text-[34px] leading-[1.36] text-ink">
        {word('side', d.side === 'long' ? 'Long' : 'Short', d.side === 'long' ? 'Long' : 'Short')}{' '}
        {word(
          'market',
          <>
            <TokenIcon src={market.icon} symbol={market.symbol} size={26} />
            {market.symbol}
          </>,
          `Market: ${market.symbol}`,
        )}{' '}
        <span className="text-ink-3">with</span> {word('amount', usd(d.amount).replace('.00', ''), `Amount: ${usd(d.amount)}`)} <span className="text-ink-3">at</span> {word('lev', <span className="num">{d.lev}×</span>, `Leverage: ${d.lev}×`)}
        <span className="text-ink-3">,</span>{' '}
        {word(
          'stop',
          d.stopPct != null ? (
            <span>
              stop loss <span className="num">{pct(d.stopPct, { dp: 0 })}</span>
            </span>
          ) : (
            'no stop loss'
          ),
          d.stopPct != null ? `Stop loss: ${pct(d.stopPct, { dp: 0 })}` : 'No stop loss',
        )}
        {d.targetPct != null ? (
          <>
            <span className="text-ink-3">,</span>{' '}
            {word(
              'target',
              <span>
                take profit <span className="num">{pct(d.targetPct, { dp: 0 })}</span>
              </span>,
              `Take profit: ${pct(d.targetPct, { dp: 0 })}`,
            )}
          </>
        ) : null}
        <span className="text-ink-3">.</span>
        {d.targetPct == null && !demo && (
          <button onClick={() => setActive('target')} className="ml-2 align-middle inline-flex h-9 px-3 rounded-full border border-line text-[14px] font-semibold text-ink-2 tracking-normal hover:border-ink press">
            + take profit
          </button>
        )}
      </div>

      <AnimatePresence initial={false}>
        {active && active !== 'market' && (
          <motion.div key={active} initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.22 }} className="overflow-hidden">
            <div className="grid grid-cols-[minmax(0,1fr)] gap-2.5 pb-1">
              {chips(active)}
              <p className="text-[14px] text-ink-2 leading-snug">{consequence(active)}</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {nudge ? (
        <div className="rounded-[20px] bg-paper-2 p-4">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-3">
            <AgentRing size={14} />
            Your agent, from your {me?.agent.learned?.trades ?? 0} trades
            {nudges.length > 1 && (
              <button onClick={() => setNudgeAt(i => (i + 1) % nudges.length)} className="ml-auto num text-ink-3 hover:text-ink">
                {Math.min(nudgeAt, nudges.length - 1) + 1} of {nudges.length} →
              </button>
            )}
          </div>
          <p className="mt-2 text-[16px] font-semibold text-ink leading-snug">{nudge.text}</p>
          <div className="mt-3 flex gap-2 flex-wrap">
            {nudge.fix && (
              <button
                onClick={() => {
                  noteNudge(nudge.word, 'fix')
                  set(nudge.fix!.to)
                }}
                className="h-11 px-4 rounded-[13px] bg-ink text-white text-[15px] font-semibold press"
              >
                {nudge.fix.label}
              </button>
            )}
            <button
              onClick={() => {
                noteNudge(nudge.word, 'keep')
                setKept(k => [...k, nudge.word])
              }}
              className="h-11 px-4 rounded-[13px] border border-line bg-white text-[15px] font-semibold press"
            >
              {nudge.keep}
            </button>
          </div>
        </div>
      ) : active && active !== 'market' ? null : (
        <p className="text-[14.5px] text-ink-2 leading-snug">{consequence(d.stopPct != null ? 'stop' : 'lev')}</p>
      )}

      {!demo && (
        <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Because">
          <span className="text-[13px] font-semibold text-ink-3 mr-1">Because</span>
          {BECAUSE.map(k => (
            <button
              key={k}
              type="button"
              aria-pressed={because === k}
              onClick={() => setBecause(b => (b === k ? null : k))}
              className={cx('h-9 px-3 rounded-full text-[14px] font-semibold press transition-colors', because === k ? 'bg-ink text-white' : 'bg-paper-2 text-ink hover:bg-[#EDEDEA]')}
            >
              {BECAUSE_LABEL[k]}
            </button>
          ))}
        </div>
      )}

      {n && (
        <div className="grid grid-cols-2 gap-3">
          <Outcome tone="up" value={usd(n.win ?? n.size * 0.04 - n.fee * 2, { sign: true })} note={n.target != null ? `at your take profit, ${px(n.target)}` : `if ${market.symbol} ${d.side === 'long' ? 'rises' : 'falls'} 4%`} />
          <Outcome tone="down" value={`−${usd(n.risk)}`} note={n.stop != null ? `at your stop loss, ${px(n.stop)}` : `if it ${fallWord} ${pct(n.liqDist, { dp: 1 })}, to ${px(n.liq)}`} />
        </div>
      )}
      {tooMuch && <p className="text-[13px] text-down">That’s more than your {usd(balance)} practice USDC.</p>}
      {n?.stopTooFar && <p className="text-[13px] text-down">That stop sits past your liquidation price. Pick a closer one or lower the leverage.</p>}

      {!demo && n && (
        <CurvePreview
          facts={((): TradeFacts => {
            const last = me?.you.closed?.[0]
            return {
              stopPct: d.stopPct,
              riskPct: d.amount / Math.max(1, me?.you.equity ?? balance),
              leverage: d.lev,
              lastResult: last ? ((last.pnl ?? 0) >= 0 ? 'win' : 'loss') : null,
              sinceLastMin: last?.closed_at ? (now - last.closed_at) / 60 : null,
              sizeVsLast: last && last.margin > 0 ? d.amount / last.margin : null,
            }
          })()}
          path={me?.path}
        />
      )}
      <BigButton onClick={open} disabled={demo ? price == null : !canOpen}>
        {demo ? 'Start with $1,000 practice USDC' : busy ? 'Opening…' : `Open ${d.side} · risk ${usd(n?.risk ?? d.amount)}`}
      </BigButton>
      {demo ? (
        <p className="text-center text-[12.5px] text-ink-3 -mt-1">No wallet needed to practise. Connect one later to keep it.</p>
      ) : n && (
        <p className="text-center text-[12px] text-ink-3 -mt-1 num">
          Fee {usd(n.fee)} · {holding} · {usd(balance)} practice USDC
        </p>
      )}
    </div>
  )
}

function Choice({ on, onClick, children, big = false }: { on: boolean; onClick: () => void; children: ReactNode; big?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} className={cx('flex-1 min-w-0 rounded-[16px] font-semibold press transition-colors text-center', big ? 'h-[72px] px-3' : 'h-12 px-2 text-[16px]', on ? 'bg-ink text-white' : 'bg-paper-2 text-ink hover:bg-[#EDEDEA]')}>
      {children}
    </button>
  )
}

function AmountChips({ value, balance, onPick }: { value: number; balance: number; onPick: (v: number) => void }) {
  const presets = [25, 50, 100, 250].filter(v => v <= balance)
  const [custom, setCustom] = useState(!presets.includes(value) && value > 0)
  const [text, setText] = useState(String(value))
  return (
    <div className="flex gap-2 flex-wrap">
      {presets.map(v => (
        <Choice
          key={v}
          on={!custom && value === v}
          onClick={() => {
            setCustom(false)
            onPick(v)
          }}
        >
          <span className="num">${v}</span>
        </Choice>
      ))}
      {custom ? (
        <label className="flex-[1.4] min-w-0 h-12 rounded-[16px] bg-ink text-white flex items-center px-3 gap-1">
          <span className="text-white/60">$</span>
          <input
            autoFocus
            inputMode="decimal"
            value={text}
            onChange={e => {
              const t = e.target.value.replace(/[^\d.]/g, '')
              setText(t)
              const v = Number(t)
              if (v > 0) onPick(Math.min(v, Math.floor(balance)))
            }}
            className="num w-full bg-transparent outline-none text-[16px] font-semibold"
            aria-label="Amount in USDC"
          />
        </label>
      ) : (
        <Choice on={false} onClick={() => setCustom(true)}>
          Other
        </Choice>
      )}
    </div>
  )
}

function Outcome({ tone, value, note }: { tone: 'up' | 'down'; value: string; note: string }) {
  return (
    <div>
      <div className={cx('num text-[22px] font-extrabold tracking-[-0.01em]', tone === 'up' ? 'text-up' : 'text-down')}>{value}</div>
      <div className="text-[12.5px] text-ink-3 leading-snug mt-0.5">{note}</div>
    </div>
  )
}

function BigButton({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} className="h-[56px] w-full rounded-[16px] bg-ink text-white text-[17px] font-semibold press hover:bg-[#26262A] disabled:opacity-40">
      {children}
    </button>
  )
}

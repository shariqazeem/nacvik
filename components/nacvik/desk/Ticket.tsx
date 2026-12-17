'use client'

import { useState, type ReactNode } from 'react'
import { pct, px, usd } from '@/lib/client/format'
import { amountPresets, TYPED_MAX } from '@/lib/live/limits'
import { cx } from '../bits'
import { HowItMoves } from '../trade/HowItMoves'
import { feeUsd, pctText, type TicketState, type Word } from '../trade/useTicket'
import { Its, Lab } from './kit'

/**
 * The ticket: Long or Short, four fields (size, leverage, stop, target), what the stop and the target come to,
 * and one press. The button always carries the worst case, so the price of the trade is in your hand when you
 * place it. Each field opens its choices under the four; the stop and the target also drag on the chart.
 */

const money = (n: number) => usd(n).replace('.00', '')
const B = ({ children }: { children: ReactNode }) => (
  <b className="font-semibold" style={{ color: 'var(--ink)' }}>
    {children}
  </b>
)

export function Ticket({ t, onPlaced, wide = false }: { t: TicketState; onPlaced?: () => void; wide?: boolean }) {
  const { v, d, set, n, sym, lev, maxLev, offer } = t
  // The open field is the ticket's own state, so the chart and its read can follow it too.
  const open = t.active
  const [typing, setTyping] = useState(false)
  const [typed, setTyped] = useState('')
  const long = d.side === 'long'
  const most = Math.min(maxLev, t.mine?.maxLeverage ?? maxLev)
  const near = (a: number | null, b: number) => a != null && Math.abs(a - b) < 0.0005
  const pick = (w: Word) => (setTyping(false), t.setActive(open === w ? null : w))

  const chip = (k: string, on: boolean, onClick: () => void, children: ReactNode) => (
    <button key={k} type="button" className="k-chip press" aria-pressed={on} onClick={onClick} data-choice={k}>
      {children}
    </button>
  )
  const choices = (w: Word): ReactNode[] => {
    if (w === 'amount') {
      const fit = t.fit
      const showMost = fit != null && fit > 0
      const fixed = amountPresets(t.ready ? t.room : null, showMost ? 3 : 4).filter(x => !showMost || Math.abs(x - fit!) > 0.005)
      return [
        ...fixed.map(x => chip(`$${x}`, d.amount === x, () => set({ amount: x }), money(x))),
        ...(showMost ? [chip('most', Math.abs(d.amount - fit!) < 0.005, () => set({ amount: fit! }), `Most ${money(fit!)}`)] : []),
        chip('other', false, () => (setTyped(''), setTyping(true)), 'Other'),
      ]
    }
    if (w === 'lev') return [1, 2, 3, 5, 10].filter(x => x <= maxLev).map(x => chip(`${x}x`, lev === x, () => set({ lev: x }), `${x}×`))
    if (w === 'stop') return [0.01, 0.02, 0.03, 0.05].filter(x => !n || x < n.liqDist * 0.95).map(x => chip(`${Math.round(x * 100)}%`, near(d.stopPct, x), () => set({ stopPct: x }), pct(x, { dp: 0 })))
    return [
      ...(offer ? [chip('its', offer.on, () => t.pinTarget(offer.on ? null : offer.price), <><Its /> its level {px(offer.price)}</>)] : []),
      ...[0.02, 0.04, 0.06].map(x => chip(`tp${Math.round(x * 100)}%`, !offer?.on && near(d.targetPct, x), () => (offer?.on && t.pinTarget(null), set({ targetPct: x })), pct(x, { dp: 0 }))),
      chip('tp-none', d.targetPct == null && !offer?.on, () => (offer?.on && t.pinTarget(null), set({ targetPct: null })), 'None'),
    ]
  }
  // What the field you opened means, on your numbers.
  const explain = (w: Word | null): ReactNode => {
    if (!n) return null
    if (w === 'amount')
      return n.cap != null ? (
        <>
          Up to your <B>{usd(t.free)}</B> free. Your limit lets one trade lose up to <B>{usd(n.cap)}</B> at its stop.{' '}
          <button type="button" onClick={() => v.open('limits')} className="underline underline-offset-[3px] font-semibold" style={{ color: 'var(--ink)' }} data-amount-limits>
            Change it
          </button>
        </>
      ) : (
        <>Any amount from your own USDC. It is the most this trade can lose.</>
      )
    if (w === 'lev')
      return (
        <>
          At {lev}×, your {money(d.amount)} trades like <B>{money(n.size)}</B>. A <B>{pct(n.liqDist, { dp: 1 })}</B> {long ? 'drop' : 'rise'} takes all of it.
        </>
      )
    if (w === 'target') return n.target != null ? <>At {px(n.target)} it closes for you, about <B>{usd(n.win ?? 0, { sign: true })}</B> after fees.</> : <>No target: you close it yourself.</>
    if (w === 'stop')
      return (
        <>
          If {sym} {long ? 'falls' : 'rises'} to {px(n.stop)}, the stop closes it: <B>−{usd(n.risk)}</B>, fee {feeUsd(n.fee)} included. Drag it on the chart.
        </>
      )
    return null
  }
  const share = n && t.equity > 0 ? n.risk / t.equity : null
  const cta = !t.connected ? (
    <button type="button" className="k-btn w-full" onClick={v.connect} data-cta>
      Connect your wallet
    </button>
  ) : !v.funded ? (
    <button type="button" className="k-btn w-full" onClick={() => v.open('deposit')} data-cta>
      Add USDC to trade
    </button>
  ) : !v.approved ? (
    <button type="button" className="k-btn w-full" onClick={() => v.open('approve')} data-cta>
      Approve trading
    </button>
  ) : (
    <button
      type="button"
      className="k-btn w-full"
      disabled={t.blocked || t.opening || !n}
      onClick={async () => {
        if (await t.place()) onPlaced?.()
      }}
      data-cta="open"
    >
      {t.opening ? 'Placing…' : n ? `Place ${d.side} · worst case −${usd(n.risk)}` : `Place ${d.side}`}
    </button>
  )
  const field = (w: Word, label: ReactNode, value: ReactNode, sub: ReactNode, over = false) => (
    <button type="button" className="k-field text-left press" aria-expanded={open === w} onClick={() => pick(w)} style={open === w ? { boxShadow: 'inset 0 0 0 1.5px var(--ink)' } : over ? { boxShadow: 'inset 0 0 0 1px var(--line), inset 0 -2px 0 var(--down)' } : undefined} data-field={w}>
      <Lab>{label}</Lab>
      <span className="flex items-baseline gap-1.5 min-w-0">
        <span className="v shrink-0">{value}</span>
        <span className="k-small truncate">{sub}</span>
      </span>
    </button>
  )
  return (
    <div className="min-w-0" style={{ opacity: t.settled ? 1 : 0, transition: 'opacity 0.25s ease' }} inert={!t.settled || undefined} data-ticket>
      <div className="k-seg slide" role="group" aria-label="Long or short" style={{ ['--n' as string]: 2, ['--i' as string]: d.side === 'short' ? 1 : 0 }}>
        {(['long', 'short'] as const).map(k => (
          <button key={k} type="button" aria-pressed={d.side === k} onClick={() => set({ side: k })} data-side-pick={k}>
            {k === 'long' ? 'Long' : 'Short'}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 mt-2.5">
        {field('amount', 'Size', money(d.amount), t.ready ? `of ${money(t.free)}` : 'USDC', n?.over)}
        {field('lev', 'Leverage', `${lev}×`, `of ${most}×`)}
        {field('stop', 'Stop · drag it', n ? px(n.stop) : '…', pctText(d.stopPct), n?.over)}
        {field(
          'target',
          'Target',
          n?.target != null ? px(n.target) : 'None',
          offer?.on ? (
            <span className="inline-flex items-center gap-1.5" style={{ color: 'var(--agent)' }}>
              <Its /> its level
            </span>
          ) : d.targetPct != null ? (
            pctText(d.targetPct)
          ) : (
            'add one'
          ),
        )}
      </div>
      {open && (
        <div className="mt-2.5" data-choices={open}>
          {open === 'amount' && typing ? (
            <form
              className="flex gap-1.5"
              onSubmit={e => {
                e.preventDefault()
                const x = Math.round(Number(typed.replace(/[$,\s]/g, '')) * 100) / 100
                if (!(x > 0)) return
                set({ amount: Math.min(TYPED_MAX, x) })
                setTyping(false)
              }}
              data-amount-typed
            >
              <label className="k-field flex-1 flex items-center gap-1 !py-0 h-9">
                <span style={{ color: 'var(--ink-3)' }}>$</span>
                <input autoFocus inputMode="decimal" enterKeyHint="done" aria-label="Amount in USDC" placeholder={t.ready ? `Up to ${(Math.floor(t.room * 100) / 100).toFixed(2)}` : 'Amount'} value={typed} onChange={e => setTyped(e.target.value.replace(/[^0-9.,]/g, '').slice(0, 12))} onKeyDown={e => e.key === 'Escape' && setTyping(false)} className="min-w-0 flex-1 bg-transparent outline-none k-num text-[15px] font-semibold" style={{ color: 'var(--ink)' }} />
              </label>
              <button type="submit" className="k-btn sm !h-9">
                Set
              </button>
            </form>
          ) : (
            <div className="flex flex-wrap gap-1.5">{choices(open)}</div>
          )}
          <p className="mt-2 text-[13px] leading-[18px]" style={{ color: 'var(--ink-2)' }} data-consequence>
            {explain(open)}
          </p>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 mt-3" data-results>
        <div>
          <Lab>If the stop fills</Lab>
          <span className="block k-num text-[17px] font-semibold mt-0.5" style={{ color: 'var(--down)' }}>
            {n ? `−${usd(n.risk)}` : '…'}
          </span>
        </div>
        <div>
          <Lab>At the target</Lab>
          <span className="block k-num text-[17px] font-semibold mt-0.5" style={{ color: n?.win != null ? 'var(--up)' : 'var(--ink-3)' }}>
            {n?.win != null ? usd(n.win, { sign: true }) : 'no target'}
          </span>
        </div>
      </div>
      <div className="mt-3">{cta}</div>
      <p className={cx('mt-2 text-[12.5px] leading-[17px] k-num')} style={{ color: t.problem ? 'var(--ink-2)' : 'var(--ink-3)' }} data-note>
        {t.note ?? (share != null && t.ready ? `Fees counted. ${pct(share, { dp: share < 0.01 ? 1 : 0 })} of your account, inside your ${pctText(t.mine.riskPct)}.` : !t.connected ? 'Trying it places nothing. Connecting is read only.' : 'Real USDC, from $10. A stop on every order.')}
        {t.repair && (
          <>
            {' '}
            <button type="button" onClick={() => set(t.repair!.to)} className="underline underline-offset-[3px] font-semibold" style={{ color: 'var(--ink)' }} data-fit>
              {t.repair.label}
            </button>
          </>
        )}
        {t.raise && (
          <>
            {t.repair ? ' · ' : ' '}
            <button type="button" onClick={() => v.open('limits')} className="underline underline-offset-[3px] font-semibold" style={{ color: 'var(--ink)' }} data-raise-limit>
              Raise my limit
            </button>
          </>
        )}
      </p>
      {/* How it moves, a year of CoinGecko daily closes on this trade: on the phone ticket too, one line until opened. */}
      {n && (
        <div className="mt-4 pt-3" style={{ borderTop: '1px solid var(--line)' }}>
          <HowItMoves sym={sym} lev={lev} margin={d.amount} side={d.side} liqDist={n.liqDist} focus={open === 'lev'} compact />
        </div>
      )}
    </div>
  )
}

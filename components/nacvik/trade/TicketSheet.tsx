'use client'

import { HowItMoves } from './HowItMoves'
import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useState, type ReactNode } from 'react'
import { pct, px, usd } from '@/lib/client/format'
import { amountPresets, TYPED_MAX } from '@/lib/live/limits'
import { TokenIcon } from '@/components/kit'
import { marketIntent } from '../MarketSheet'
import { cx, Ex, HoldButton, Ring, SPRING } from '../bits'
import { feeUsd, pctText, type TicketState, type Word } from './useTicket'

/**
 * The ticket: your trade as one sentence (every word opens its choices), your agent's take profit at its own
 * level with one "Set", what the stop costs in one line, and the button. On a phone it is a sheet that stops
 * at half height so the chart, with your stop and take profit on it, stays in view; on a desktop it is the
 * right column.
 */

const B = ({ children }: { children: ReactNode }) => (
  <b className="font-semibold" style={{ color: 'var(--ink)' }}>
    {children}
  </b>
)

function Choice({ on, onClick, children, k }: { on: boolean; onClick: () => void; children: ReactNode; k: string }) {
  return (
    <button type="button" data-choice={k} aria-pressed={on} onClick={onClick} className="press flex-1 min-w-0 h-11 rounded-[13px] text-[15px] font-semibold num whitespace-nowrap px-1" style={on ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { background: 'var(--paper)', color: 'var(--ink)', boxShadow: 'inset 0 0 0 1px var(--line)' }}>
      {children}
    </button>
  )
}

export function TicketBody({ t, onPlaced, big = false, sides = false }: { t: TicketState; onPlaced?: () => void; big?: boolean; sides?: boolean }) {
  const { v, d, set, n, sym, market, lev, maxLev, active, setActive, offer } = t
  const [typing, setTyping] = useState(false)
  const [typed, setTyped] = useState('')
  const money = t.money
  const long = d.side === 'long'
  const word = (w: Word, children: ReactNode, label: string) => (
    <button
      key={w}
      type="button"
      data-word={w}
      aria-label={label}
      aria-expanded={active === w}
      onClick={() => (setTyping(false), setActive(active === w ? null : w))}
      className="press relative inline-flex items-center rounded-[10px] px-[8px] h-[1.32em] leading-none align-baseline"
      style={active === w ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { background: 'var(--panel)', boxShadow: (w === 'amount' || w === 'stop') && n?.over ? 'inset 0 -3px 0 var(--down)' : undefined }}
    >
      {children}
    </button>
  )
  const near = (a: number | null, b: number) => a != null && Math.abs(a - b) < 0.0005
  const chips = (w: Word) => {
    if (w === 'side')
      return (['long', 'short'] as const).map(k => (
        <Choice key={k} k={k} on={d.side === k} onClick={() => set({ side: k })}>
          {k === 'long' ? 'Long' : 'Short'}
        </Choice>
      ))
    if (w === 'amount') {
      const most = t.fit
      const showMost = most != null && most > 0
      const fixed = amountPresets(t.ready ? t.room : null, showMost ? 2 : 3).filter(x => !showMost || Math.abs(x - most!) > 0.005)
      return [
        ...fixed.map(x => (
          <Choice key={x} k={`$${x}`} on={d.amount === x} onClick={() => set({ amount: x })}>
            {money(x)}
          </Choice>
        )),
        ...(showMost
          ? [
              <Choice key="most" k="most" on={Math.abs(d.amount - most!) < 0.005} onClick={() => set({ amount: most! })}>
                Most {money(most!)}
              </Choice>,
            ]
          : []),
        <Choice key="other" k="other" on={false} onClick={() => (setTyped(''), setTyping(true))}>
          Other
        </Choice>,
      ]
    }
    if (w === 'lev')
      return [1, 2, 3, 5, 10]
        .filter(x => x <= maxLev)
        .map(x => (
          <Choice key={x} k={`${x}x`} on={lev === x} onClick={() => set({ lev: x })}>
            {x}×
          </Choice>
        ))
    if (w === 'target')
      return [
        ...[0.02, 0.04, 0.06, 0.1].map(x => (
          <Choice key={x} k={`tp${Math.round(x * 100)}%`} on={near(d.targetPct, x)} onClick={() => set({ targetPct: x })}>
            {pct(x, { dp: 0 })}
          </Choice>
        )),
        <Choice key="none" k="tp-none" on={d.targetPct == null} onClick={() => set({ targetPct: null })}>
          None
        </Choice>,
      ]
    return [0.01, 0.02, 0.03, 0.05]
      .filter(x => !n || x < n.liqDist * 0.95)
      .map(x => (
        <Choice key={x} k={`${Math.round(x * 100)}%`} on={near(d.stopPct, x)} onClick={() => set({ stopPct: x })}>
          {pct(x, { dp: 0 })}
        </Choice>
      ))
  }
  const share = (x: number) => (t.equity > 0 ? pct(x / t.equity, { dp: x / t.equity < 0.01 ? 1 : 0 }) : null)
  // What the word you opened means, on your numbers; with nothing open, what the stop costs.
  const explain = (w: Word | null): ReactNode => {
    if (!n) return <span aria-hidden className="skel inline-block h-[14px] w-[260px] max-w-full align-middle" />
    if (w === 'side') return long ? <>Long: you make money if {sym} goes up.</> : <>Short: you make money if {sym} goes down.</>
    if (w === 'amount')
      return n.cap != null ? (
        <>
          Up to your <B>{usd(t.free)}</B> free. Your limit lets one trade lose up to <B>{usd(n.cap)}</B> at its stop, {pctText(t.mine.riskPct)} of your account.{' '}
          <button type="button" onClick={() => v.open('limits')} data-amount-limits className="press underline underline-offset-[3px] font-semibold" style={{ color: 'var(--ink)' }}>
            Change it
          </button>
        </>
      ) : (
        <>Any amount you choose, from your own USDC. It’s the most this trade can lose.</>
      )
    if (w === 'lev')
      return (
        <>
          At {lev}×, your {money(d.amount)} trades like <B>{money(n.size)}</B>. A <B>{pct(n.liqDist, { dp: 1 })}</B> {long ? 'drop' : 'rise'} takes all of it.
        </>
      )
    if (w === 'target') return n.target != null ? <>At {px(n.target)} it closes for you, with about <B>{usd(n.win ?? 0, { sign: true })}</B> after fees.</> : <>No take profit: you close it yourself.</>
    return (
      <>
        <B>
          If {sym} {long ? 'falls' : 'rises'} to {px(n.stop)}, the stop closes it.
        </B>{' '}
        You lose {usd(n.risk)}
        {share(n.risk) ? <>, {share(n.risk)} of your account</> : null}. Fee {feeUsd(n.fee)}.
      </>
    )
  }
  const cta = !t.connected ? (
    <button data-cta onClick={v.connect} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold flex items-center justify-center gap-2.5" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
      <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: 'var(--on-ink)' }} /> Connect your wallet
    </button>
  ) : !v.funded ? (
    <button data-cta onClick={() => v.open('deposit')} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
      Add USDC to trade
    </button>
  ) : !v.approved ? (
    <button data-cta onClick={() => v.open('approve')} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
      Approve trading
    </button>
  ) : (
    <HoldButton
      data-cta="open"
      onDone={async () => {
        if (await t.place()) onPlaced?.()
      }}
      busy={t.opening}
      disabled={t.blocked}
      hint="Hold to place"
      label={t.opening ? 'Placing…' : n ? `Hold to place ${d.side} · risk ${usd(n.risk)}` : `Hold to place ${d.side}`}
    />
  )
  return (
    <div data-ticket className="min-w-0">
      {/* On a desktop the ticket is always open, so Long and Short sit above it as two plain halves, as on every
          venue; on a phone the two buttons under the chart already chose. */}
      {sides && (
        <div className="grid grid-cols-2 gap-1 p-1 rounded-[16px] mb-3.5" style={{ background: 'var(--panel)' }} role="radiogroup" aria-label="Long or short" data-side-switch>
          {(['long', 'short'] as const).map(k => {
            const on = d.side === k
            return (
              <button key={k} type="button" role="radio" aria-checked={on} data-side-pick={k} onClick={() => (setActive(null), set({ side: k }))} className="press h-10 rounded-[12px] text-[15.5px] font-semibold" style={on ? { background: k === 'long' ? 'var(--up)' : 'var(--down)', color: '#fff' } : { color: 'var(--ink-2)' }}>
                {k === 'long' ? 'Long' : 'Short'}
              </button>
            )
          })}
        </div>
      )}
      <h2 className={cx('sent leading-[1.42]', big ? 'text-[30px]' : 'text-[25px]')} data-sentence>
        {word('side', <span style={{ color: long ? 'var(--up)' : 'var(--down)' }}>{long ? 'Long' : 'Short'}</span>, `Side: ${d.side}`)}{' '}
        <button
          type="button"
          data-word="market"
          aria-label={`Market: ${sym}. Change it`}
          onClick={() => ((marketIntent.tab = 'all'), v.open('market'))}
          className="press relative inline-flex items-center gap-[0.25em] rounded-[10px] px-[8px] h-[1.32em] leading-none align-baseline"
          style={{ background: 'var(--panel)' }}
        >
          {market ? <TokenIcon src={market.icon} symbol={sym} size={20} /> : <span aria-hidden className="skel inline-block shrink-0 !rounded-full" style={{ width: 20, height: 20 }} />}
          {sym}
        </button>{' '}
        <span style={{ color: 'var(--ink-3)' }}>with</span> {word('amount', <span className="num">{money(d.amount)}</span>, `Amount ${money(d.amount)}`)} <span style={{ color: 'var(--ink-3)' }}>at</span> {word('lev', <span className="num">{lev}×</span>, `Leverage ${lev}×`)}
        <span className="-ml-[3px]" style={{ color: 'var(--ink-3)' }}>,</span>{' '}
        {word(
          'stop',
          <span className="whitespace-nowrap">
            stop <span className="num">{pctText(d.stopPct)}</span>
          </span>,
          `Stop loss ${pctText(d.stopPct)}`,
        )}
        {d.targetPct != null && !offer?.on && (
          <>
            <span className="-ml-[3px]" style={{ color: 'var(--ink-3)' }}>,</span>{' '}
            {word(
              'target',
              <span className="whitespace-nowrap">
                take <span className="num">{pctText(d.targetPct)}</span>
              </span>,
              `Take profit ${pctText(d.targetPct)}`,
            )}
          </>
        )}
        <span className="-ml-[3px]" style={{ color: 'var(--ink-3)' }}>.</span>
        {v.money.example && <Ex className="ml-2" />}
      </h2>

      <AnimatePresence initial={false}>
        {active && (
          <motion.div key={active} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.18 }} className="overflow-hidden">
            <div className="pt-2.5">
              {active === 'amount' && typing ? (
                <form
                  className="flex gap-1.5"
                  data-amount-typed
                  onSubmit={e => {
                    e.preventDefault()
                    const x = Math.round(Number(typed.replace(/[$,\s]/g, '')) * 100) / 100
                    if (!(x > 0)) return
                    set({ amount: Math.min(TYPED_MAX, x) })
                    setTyping(false)
                  }}
                >
                  <label className="flex-1 min-w-0 h-11 rounded-[13px] flex items-center gap-1 px-3.5 text-[15.5px] font-semibold num" style={{ background: 'var(--paper)', boxShadow: 'inset 0 0 0 1.5px var(--ink)' }}>
                    <span style={{ color: 'var(--ink-3)' }}>$</span>
                    <input autoFocus inputMode="decimal" enterKeyHint="done" aria-label="Amount in USDC" placeholder={t.ready ? `Up to ${(Math.floor(t.room * 100) / 100).toFixed(2)}` : 'Amount'} value={typed} onChange={e => setTyped(e.target.value.replace(/[^0-9.,]/g, '').slice(0, 12))} onKeyDown={e => e.key === 'Escape' && setTyping(false)} className="min-w-0 flex-1 bg-transparent outline-none" style={{ color: 'var(--ink)' }} />
                  </label>
                  <button type="submit" className="press h-11 px-4 rounded-[13px] text-[15.5px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
                    Set
                  </button>
                  <button type="button" onClick={() => setTyping(false)} aria-label="Back to the amounts" className="press h-11 w-11 rounded-[13px] text-[18px]" style={{ boxShadow: 'inset 0 0 0 1px var(--line)', color: 'var(--ink-2)' }}>
                    ×
                  </button>
                </form>
              ) : (
                <div className="flex gap-1.5">{chips(active)}</div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {offer ? (
        <div className="mt-3 rounded-[16px] pl-3.5 pr-2 py-2.5 flex items-center gap-3" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-tp-offer>
          <Ring size={13} />
          <p className="flex-1 min-w-0 text-[14px] leading-snug num" style={{ color: 'var(--ink-2)' }}>
            {offer.on ? 'Take profit on its level' : 'Take profit at its level'}, <B>{px(offer.price)}</B>: <span style={{ color: 'var(--up)', fontWeight: 600 }}>{usd(offer.win, { sign: true })}</span> if it fills.
          </p>
          <button type="button" onClick={() => t.pinTarget(offer.on ? null : offer.price)} data-tp-set className="press h-10 px-3.5 rounded-[12px] text-[14.5px] font-semibold shrink-0" style={offer.on ? { color: 'var(--ink-2)' } : { boxShadow: 'inset 0 0 0 1.5px var(--ink)' }}>
            {offer.on ? 'Remove' : 'Set'}
          </button>
        </div>
      ) : (
        d.targetPct == null && (
          <button type="button" data-add-target onClick={() => (set({ targetPct: 0.04 }), setActive('target'))} className="press mt-3 h-9 px-3.5 rounded-full text-[13.5px] font-medium" style={{ border: '1px dashed var(--ink-3)', color: 'var(--ink-2)' }}>
            + Take profit
          </button>
        )
      )}

      <p className="mt-3 text-[15px] leading-snug num min-h-[42px]" style={{ color: 'var(--ink-2)' }} data-consequence>
        {explain(active === 'target' && offer?.on ? null : active)}
      </p>

      {n && <HowItMoves sym={sym} lev={lev} margin={d.amount} side={d.side} liqDist={n.liqDist} focus={active === 'lev'} compact={!sides} />}

      <div className="mt-3">{cta}</div>
      <p className="mt-1.5 text-center text-[12.5px] num min-h-[18px]" style={{ color: t.problem ? 'var(--ink-2)' : 'var(--ink-3)' }} data-note>
        {t.note ?? (t.ready ? 'Real USDC. The stop goes on with the order.' : !t.connected ? 'Trying it places nothing. Connecting is read only.' : 'Real USDC, from $10 · a stop on every order')}
        {t.repair && (
          <>
            {' '}
            <button type="button" onClick={() => set(t.repair!.to)} data-fit className="press underline underline-offset-[3px] font-semibold" style={{ color: 'var(--ink)' }}>
              {t.repair.label}
            </button>
          </>
        )}
        {t.raise && (
          <>
            {t.repair ? ' · ' : ' '}
            <button type="button" onClick={() => t.v.open('limits')} data-raise-limit className="press underline underline-offset-[3px] font-semibold" style={{ color: 'var(--ink)' }}>
              Raise my limit
            </button>
          </>
        )}
      </p>
    </div>
  )
}

/** The phone's ticket: a sheet that stops at half height, over a chart you can still see and drag on. */
export function TicketSheet({ open, onClose, t, top }: { open: boolean; onClose: () => void; t: TicketState; top?: ReactNode }) {
  useEffect(() => {
    if (!open) return
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [open, onClose])
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="ticket"
          role="dialog"
          aria-label="Your trade"
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={SPRING}
          drag="y"
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0, bottom: 0.6 }}
          onDragEnd={(_, info) => (info.offset.y > 90 || info.velocity.y > 600) && onClose()}
          className="fixed left-0 right-0 bottom-0 z-[58] rounded-t-[26px] px-4 pt-2 pb-[calc(10px+env(safe-area-inset-bottom))] max-h-[64dvh] overflow-y-auto overscroll-contain"
          style={{ background: 'var(--paper)', boxShadow: '0 -12px 40px rgba(11,11,12,.14), 0 -1px 0 var(--line)' }}
          data-ticket-sheet
        >
          <div className="flex items-center justify-between h-7 mb-1">
            <span aria-hidden className="block mx-auto w-10 h-[5px] rounded-full" style={{ background: 'var(--line)' }} />
          </div>
          <button type="button" onClick={onClose} aria-label="Close the ticket" className="press absolute right-3 top-2.5 w-9 h-9 rounded-full flex items-center justify-center text-[18px]" style={{ color: 'var(--ink-3)' }}>
            ×
          </button>
          {top}
          <TicketBody t={t} onPlaced={onClose} />
        </motion.div>
      )}
    </AnimatePresence>
  )
}

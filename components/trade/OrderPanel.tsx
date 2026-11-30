'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
import toast from 'react-hot-toast'
import type { Market } from '@/lib/markets/types'
import { liquidationPrice, TAKER_FEE } from '@/lib/practice/math'
import { pct, px, usd } from '@/lib/client/format'
import { useTrade } from '@/lib/client/hooks'
import { cx } from '../ui'
import { useSignIn } from '../wallet/Wallet'

/**
 * Opening a trade, with the numbers that matter shown before you tap: where you get liquidated, what
 * each 1% move does to you, and what your stop and take profit are worth. Each field explains itself
 * in one plain sentence, so the panel teaches perps while you use it.
 */

const HELP = {
  amount: 'The USDC you put in. It is the most you can lose on this trade.',
  leverage: 'Leverage multiplies your position. $100 at 5x trades like $500, so gains and losses move 5× faster.',
  liquidation: 'If price reaches this, the position closes and the amount you put in is gone.',
  stop: 'Closes the trade for you if price goes against you, before liquidation can.',
  target: 'Closes the trade for you when price reaches your goal, so a win stays a win.',
  funding: 'A small fee every hour to keep a perp open. Longs pay it when it is positive; shorts receive it.',
}

function Field({ label, help, right, children }: { label: string; help: string; right?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={() => setOpen(o => !o)} className="flex items-center gap-1.5 text-[12.5px] font-semibold text-ink-2">
          {label}
          <span className={cx('w-4 h-4 rounded-full border text-[10px] grid place-items-center', open ? 'bg-ink text-white border-ink' : 'border-line text-ink-3')}>?</span>
        </button>
        {right}
      </div>
      {open && <p className="mt-1 text-[12.5px] text-ink-3 leading-snug">{help}</p>}
      <div className="mt-1.5">{children}</div>
    </div>
  )
}

function Chips<T extends string | number>({ items, value, onPick, fmt }: { items: T[]; value: T | null; onPick: (v: T) => void; fmt: (v: T) => string }) {
  return (
    <div className="flex gap-1.5">
      {items.map(v => (
        <button key={String(v)} type="button" onClick={() => onPick(v)} className={cx('h-7 px-2.5 rounded-full text-[12px] font-semibold border press', value === v ? 'bg-ink text-white border-ink' : 'border-line text-ink-2 hover:border-ink')}>
          {fmt(v)}
        </button>
      ))}
    </div>
  )
}

export function OrderPanel({ market, price, balance, signedIn }: { market: Market; price: number | null; balance: number | null; signedIn: boolean }) {
  const trade = useTrade()
  const { open: signIn, busy } = useSignIn()
  const maxLev = Math.max(0, market.maxLeverage)
  const [side, setSide] = useState<'long' | 'short'>('long')
  const [amount, setAmount] = useState('100')
  const [lev, setLev] = useState(Math.min(5, Math.max(1, maxLev)))
  const [stopOn, setStopOn] = useState(true)
  const [stopPct, setStopPct] = useState('2')
  const [targetOn, setTargetOn] = useState(true)
  const [targetPct, setTargetPct] = useState('4')
  useEffect(() => setLev(l => Math.min(Math.max(1, l), Math.max(1, maxLev))), [maxLev])

  const margin = Number(amount) || 0
  const size = margin * lev
  const fee = size * TAKER_FEE
  const s = (Number(stopPct) || 0) / 100
  const t = (Number(targetPct) || 0) / 100
  const n = useMemo(() => {
    if (!price) return null
    const liq = liquidationPrice(price, side, lev, maxLev || 1)
    const liqDist = Math.abs(price - liq) / price
    const stop = stopOn && s > 0 ? (side === 'long' ? price * (1 - s) : price * (1 + s)) : null
    const target = targetOn && t > 0 ? (side === 'long' ? price * (1 + t) : price * (1 - t)) : null
    return { liq, liqDist, stop, target }
  }, [price, side, lev, maxLev, stopOn, targetOn, s, t])

  const thin = maxLev < 1
  const stopTooFar = n != null && n.stop != null && s >= n.liqDist
  const tooMuch = balance != null && margin + fee > balance + 1e-9
  const canSubmit = signedIn && !thin && price != null && margin >= 1 && !tooMuch && !stopTooFar && !trade.isPending

  const submit = () => {
    if (!n) return
    trade.mutate(
      { action: 'open', market: market.id, side, margin, leverage: lev, stop: n.stop, target: n.target },
      {
        onSuccess: () => toast.success(`${side === 'long' ? 'Long' : 'Short'} ${market.symbol} ${lev}x opened. Your agent is watching this one.`),
        onError: e => toast.error(e instanceof Error ? e.message : 'Couldn’t open the trade.'),
      },
    )
  }

  return (
    <div className="rounded-[22px] border border-line p-4">
      <div className="grid grid-cols-2 gap-1 p-1 rounded-[14px] bg-paper-2">
        {(['long', 'short'] as const).map(k => (
          <button key={k} onClick={() => setSide(k)} className={cx('h-10 rounded-[11px] text-[14px] font-semibold press', side === k ? (k === 'long' ? 'bg-up text-white' : 'bg-down text-white') : 'text-ink-3')}>
            {k === 'long' ? 'Long' : 'Short'}
          </button>
        ))}
      </div>
      <p className="text-[12.5px] text-ink-3 mt-2 leading-snug">{side === 'long' ? 'Long: you make money if the price goes up.' : 'Short: you make money if the price goes down.'}</p>

      {thin ? (
        <p className="mt-4 rounded-[14px] bg-paper-2 p-3 text-[13.5px] text-ink-2 leading-snug">{market.symbol} doesn’t have enough liquidity to practise safely. One trade would move its price.</p>
      ) : (
        <div className="grid gap-4 mt-4">
          <Field label="Amount (USDC)" help={HELP.amount} right={balance != null && <span className="num text-[12px] text-ink-3">{usd(balance)} free</span>}>
            <div className="flex items-center gap-2 rounded-[12px] border border-line px-3 h-11 focus-within:border-ink">
              <span className="text-ink-3">$</span>
              <input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value.replace(/[^\d.]/g, ''))} className="num text-[16px] font-semibold w-full outline-none bg-transparent" aria-label="Amount in USDC" />
            </div>
            {balance != null && (
              <div className="mt-2">
                <Chips items={[0.1, 0.25, 0.5]} value={null} onPick={f => setAmount(String(Math.floor(balance * f)))} fmt={f => `${f * 100}%`} />
              </div>
            )}
          </Field>

          <Field label={`Leverage ${lev}x`} help={HELP.leverage} right={<span className="num text-[12px] text-ink-3">up to {maxLev}x</span>}>
            <input type="range" min={1} max={Math.max(1, maxLev)} step={1} value={lev} onChange={e => setLev(Number(e.target.value))} className="w-full accent-[#0B0B0C]" aria-label="Leverage" />
            <div className="mt-1.5">
              <Chips items={[...new Set([2, 5, 10, maxLev].filter(x => x <= maxLev))]} value={lev} onPick={setLev} fmt={v => `${v}x`} />
            </div>
          </Field>

          <div className="rounded-[16px] bg-paper-2 p-3.5 grid gap-2 text-[13px]">
            <Row label="Position size" value={usd(size)} />
            <Row
              label={
                <Explain label="Liquidation" help={HELP.liquidation} />
              }
              value={n ? `${px(n.liq)} · ${pct(n.liqDist, { dp: 1 })} away` : '—'}
              tone="down"
            />
            <Row label="Each 1% move" value={`±${usd(size * 0.01)}`} />
            {market.funding != null && <Row label={<Explain label="Funding" help={HELP.funding} />} value={`${pct(market.funding, { dp: 4 })} an hour`} />}
            <Row label="Fees (open and close)" value={`≈ ${usd(fee * 2)}`} />
          </div>

          <Field label="Stop loss" help={HELP.stop} right={<Toggle on={stopOn} onChange={setStopOn} label="Stop loss" />}>
            {stopOn && (
              <PctInput value={stopPct} onChange={setStopPct} prefix={side === 'long' ? '−' : '+'} note={n?.stop ? `${px(n.stop)} · lose ≈ ${usd(size * s + fee * 2)}` : ''} warn={stopTooFar ? 'Past your liquidation price: lower the leverage or tighten the stop.' : null} />
            )}
            {!stopOn && <p className="text-[12.5px] text-down">No stop: only liquidation closes a losing trade.</p>}
          </Field>

          <Field label="Take profit" help={HELP.target} right={<Toggle on={targetOn} onChange={setTargetOn} label="Take profit" />}>
            {targetOn && <PctInput value={targetPct} onChange={setTargetPct} prefix={side === 'long' ? '+' : '−'} note={n?.target ? `${px(n.target)} · win ≈ ${usd(size * t - fee * 2)}` : ''} warn={null} />}
          </Field>
        </div>
      )}

      {tooMuch && <p className="mt-3 text-[12.5px] text-down">That’s more than your free balance.</p>}
      <button
        onClick={signedIn ? submit : signIn}
        disabled={signedIn ? !canSubmit : busy}
        className={cx('mt-4 w-full h-[52px] rounded-[14px] font-semibold text-[16px] text-white press disabled:opacity-40', !signedIn ? 'bg-ink' : side === 'long' ? 'bg-up' : 'bg-down')}
      >
        {!signedIn ? (busy ? 'Check your wallet…' : 'Connect wallet to trade') : trade.isPending ? 'Opening…' : `${side === 'long' ? 'Long' : 'Short'} ${market.symbol} ${lev}x`}
      </button>
      <p className="text-center text-[11.5px] text-ink-3 mt-2">Practice USDC · live {market.kind === 'perp' ? 'Pacifica' : 'Jupiter'} prices</p>
    </div>
  )
}

function Row({ label, value, tone }: { label: ReactNode; value: string; tone?: 'down' }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-ink-3">{label}</span>
      <span className={cx('num font-semibold text-right', tone === 'down' ? 'text-down' : 'text-ink')}>{value}</span>
    </div>
  )
}

function Explain({ label, help }: { label: string; help: string }) {
  const [open, setOpen] = useState(false)
  return (
    <span className="relative inline-flex items-center gap-1">
      <button type="button" onClick={() => setOpen(o => !o)} className="underline decoration-dotted underline-offset-2">
        {label}
      </button>
      {open && <span className="absolute left-0 top-6 z-10 w-[240px] rounded-[12px] bg-ink text-white text-[12px] leading-snug p-2.5 shadow-xl">{help}</span>}
    </span>
  )
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className={cx('w-9 h-5 rounded-full relative transition-colors', on ? 'bg-ink' : 'bg-line')}>
      <span className={cx('absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all', on ? 'left-[18px]' : 'left-0.5')} />
    </button>
  )
}

function PctInput({ value, onChange, prefix, note, warn }: { value: string; onChange: (v: string) => void; prefix: string; note: string; warn: string | null }) {
  return (
    <div>
      <div className="flex items-center gap-2">
        <div className="flex items-center gap-1 rounded-[12px] border border-line px-3 h-10 w-[110px] focus-within:border-ink">
          <span className="text-ink-3 text-[13px]">{prefix}</span>
          <input inputMode="decimal" value={value} onChange={e => onChange(e.target.value.replace(/[^\d.]/g, ''))} className="num text-[15px] font-semibold w-full outline-none bg-transparent" />
          <span className="text-ink-3 text-[13px]">%</span>
        </div>
        <span className="num text-[12px] text-ink-3 leading-tight">{note}</span>
      </div>
      {warn && <p className="mt-1.5 text-[12.5px] text-down leading-snug">{warn}</p>}
    </div>
  )
}

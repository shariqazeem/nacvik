'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { liquidationPrice, TAKER_FEE, type Side } from '@/lib/practice/math'
import { MY_BOUNDS, leastMargin, lossAtStop, marginForRisk, stopOnTick, toStep } from '@/lib/client/real'
import { pct, px, usd } from '@/lib/client/format'
import { tell } from '@/components/venue/bits'
import { priceChecks } from '../bits'
import { useHx } from '../state'

/**
 * The ticket's arithmetic, apart from how it's drawn: the trade as a draft (side, amount, leverage, stop, take
 * profit), what Pacifica will make of it (on the lot and the tick), what it loses at its stop with the fee
 * both ways, your limit, and what stands between it and an order. The phone draws it in a half-height sheet
 * over the chart, the desktop in its right column; both drag the same stop on the same chart.
 */

export type Draft = { side: Side; amount: number; lev: number; stopPct: number; targetPct: number | null }
export type Word = 'side' | 'amount' | 'lev' | 'stop' | 'target'

const money = (n: number) => usd(n).replace('.00', '')
export const pctText = (x: number) => pct(x, { dp: Math.abs(x * 100 - Math.round(x * 100)) < 0.05 ? 0 : 1 })
const cents = (n: number) => Math.floor(n * 100) / 100
/** A fee in dollars: cents, or a tenth of a cent while the whole fee is under 10 cents, so its parts stay apart. */
export const feeUsd = (x: number, whole = x) => (whole < 0.1 ? `$${(Math.round(x * 1000) / 1000).toFixed(3)}` : usd(x))

export function useTicket() {
  const { v, read } = useHx()
  const market = v.market
  const price = v.price
  const perp = market?.kind === 'perp'
  const mine = v.real.mine.now
  const maxLev = Math.max(1, Math.min(mine.maxLeverage, market?.maxLeverage ?? mine.maxLeverage))
  const free = v.real.account?.available ?? 0
  const equity = v.real.account?.equity ?? 0
  const connected = (v.signedIn && !v.guest) || Boolean(v.preview)
  const ready = connected && v.funded
  const [dRaw, setD] = useState<Draft>({ side: 'long', amount: 20, lev: Math.min(3, maxLev), stopPct: 0.02, targetPct: null })
  // The draft starts at $20 and fits your limit once your account answers. Until then its figures would be the
  // default's, so they wait for the account: at most 2.5 s, then they show whatever is known.
  const [waited, setWaited] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => setWaited(true), 2500)
    return () => clearTimeout(id)
  }, [])
  const settled = !v.loading || waited
  // A take profit set at your agent's level stays on that price while the market moves; its percentage is worked
  // out from the price of the moment, and again when the order goes.
  const [pin, setPin] = useState<number | null>(null)
  const d: Draft = useMemo(() => {
    if (pin == null || price == null) return dRaw
    const raw = dRaw.side === 'long' ? (pin - price) / price : (price - pin) / price
    return raw > 0.0005 ? { ...dRaw, targetPct: raw } : dRaw
  }, [dRaw, pin, price])
  const [active, setActive] = useState<Word | null>(null)
  const [log, setLog] = useState<{ edits: { word: string; from: number | string | null; to: number | string | null }[]; nudges: never[] }>({ edits: [], nudges: [] })
  const [opening, setOpening] = useState(false)
  const [sent, setSent] = useState<null | { fill: number | null }>(null)
  // Each stop or take profit let go of: the machine measures it.
  const [dragSeq, setDragSeq] = useState(0)
  const touched = useRef(false)
  const stopTouched = useRef(false)
  const dragFrom = useRef<number | undefined>(undefined)
  const targetFrom = useRef<number | undefined>(undefined)
  const sym = market?.symbol ?? 'SOL'
  const lev = Math.min(d.lev, maxLev)
  const builderFee = v.real.builder?.approved ? v.real.builder.fee : 0
  const takerFee = (v.real.account?.takerFee ?? TAKER_FEE) + builderFee
  const tick = market?.tick ?? 0
  const lot = market?.lot ?? 0
  const stopDistAt = (stopPct: number) => {
    if (price == null) return stopPct
    const stop = Number(stopOnTick(d.side, price * (d.side === 'long' ? 1 - stopPct : 1 + stopPct), tick))
    return stop > 0 ? Math.abs(price - stop) / price : stopPct
  }
  const room = ready ? Math.floor((free / (1 + lev * takerFee)) * 100) / 100 : Infinity

  const n = useMemo(() => {
    if (price == null || !market) return null
    const size = lot > 0 ? Number(toStep((d.amount * lev) / price, lot)) * price : d.amount * lev
    const fee = size * takerFee
    const liq = liquidationPrice(price, d.side, lev, market.maxLeverage)
    const liqDist = Math.abs(price - liq) / price
    const dir = d.side === 'long' ? 1 : -1
    const stopDist = stopDistAt(d.stopPct)
    const stop = price * (1 - dir * stopDist)
    const target = pin != null && d.targetPct != null ? pin : d.targetPct != null ? price * (1 + dir * d.targetPct) : null
    const risk = Math.min(d.amount, lossAtStop(size, stopDist, takerFee))
    const win = d.targetPct != null ? size * d.targetPct - fee * 2 : null
    const cap = equity > 0 ? cents(equity * mine.riskPct) : null
    const most = cap != null ? marginForRisk({ riskUsd: cap, stopPct: stopDist, leverage: lev, fee: takerFee }) : null
    const minOrder = market.minOrder ?? 10
    const least = lot > 0 ? leastMargin({ symbol: market.symbol, maxLeverage: market.maxLeverage, minOrder, tick, lot }, price, lev) : Math.ceil(((minOrder * 1.002) / lev) * 100) / 100
    const leastRisk = lossAtStop(least * lev, stopDist, takerFee)
    const squeezed = cap != null && leastRisk > cap + 0.005
    return { size, fee, liq, liqDist, stop, stopDist, target, risk, win, cap, most, minOrder, least, leastRisk, squeezed, tooSmall: size < minOrder - 1e-9, over: cap != null && risk > cap + 0.005, stopTooFar: stopDist >= liqDist * 0.95 }
  }, [price, d, pin, lev, market, equity, mine.riskPct, takerFee, tick, lot]) // eslint-disable-line react-hooks/exhaustive-deps

  const amountAt = (stopPct: number) => {
    if (!n || n.cap == null) return d.amount
    const most = marginForRisk({ riskUsd: n.cap, stopPct: stopDistAt(stopPct), leverage: lev, fee: takerFee })
    return Math.max(n.least, Math.floor(cents(Math.min(most, room))))
  }
  const stopFit = n?.squeezed && n.cap != null ? ([0.03, 0.02, 0.01].find(x => x < d.stopPct - 1e-9 && stopDistAt(x) < n.liqDist * 0.95 && lossAtStop(n.least * lev, stopDistAt(x), takerFee) <= n.cap! + 0.005) ?? null) : null
  const fit = n?.most != null ? cents(Math.min(n.most, room)) : null
  useEffect(() => {
    if (touched.current || !n) return
    if (n.squeezed) {
      if (stopFit != null && !stopTouched.current) setD(x => ({ ...x, stopPct: stopFit, amount: amountAt(stopFit) }))
      return
    }
    if (fit == null || fit <= 0) return
    if (d.amount > fit) setD(x => ({ ...x, amount: Math.max(n.least, Math.floor(fit)) }))
  }, [fit, n?.squeezed, stopFit, d.amount]) // eslint-disable-line react-hooks/exhaustive-deps

  // Your agent's level on the winning side, as a take profit it can offer: resistance for a long, support for a short.
  const offer = useMemo(() => {
    if (!n || price == null) return null
    const l = d.side === 'long' ? read?.resistance : read?.support
    if (!l) return null
    const dist = d.side === 'long' ? (l.price - price) / price : (price - l.price) / price
    if (dist < 0.003 || dist > 0.12) return null
    const win = n.size * dist - n.fee * 2
    const on = pin != null && Math.abs(pin - l.price) / l.price < 0.0001
    return { price: l.price, pct: Math.round(dist * 10000) / 10000, win, touches: l.touches, was: l.was, on }
  }, [n, price, d.side, pin, read?.resistance?.price, read?.support?.price]) // eslint-disable-line react-hooks/exhaustive-deps

  const KEYS: [keyof Draft, Word][] = [
    ['side', 'side'],
    ['amount', 'amount'],
    ['lev', 'lev'],
    ['stopPct', 'stop'],
    ['targetPct', 'target'],
  ]
  const set = (p: Partial<Draft>) => {
    const next = { ...d, ...p }
    const changed = KEYS.filter(([k]) => k in p && p[k] !== d[k]).map(([k, word]) => ({ word, from: d[k], to: p[k] ?? null }))
    if (changed.length) setLog(l => ({ ...l, edits: [...l.edits, ...changed].slice(-30) }))
    if ('amount' in p) touched.current = true
    if ('stopPct' in p) stopTouched.current = true
    // Choosing a take profit any other way, or turning to the other side, lets go of the level.
    if ('targetPct' in p || ('side' in p && p.side !== d.side)) setPin(null)
    setD(next)
  }
  /**
   * Sets the ticket as a suggestion, not as your own choice: the amount still comes down to fit your limit a trade,
   * and a stop that leaves nothing placeable moves to the widest of 3%, 2%, 1% that fits. Start here's first trade.
   */
  const fitTo = (p: Partial<Draft>) => {
    touched.current = false
    stopTouched.current = false
    if ('targetPct' in p || ('side' in p && p.side !== d.side)) setPin(null)
    setD(x => ({ ...x, ...p }))
  }
  /** Sets the take profit on a price (your agent's level), or clears it. */
  const pinTarget = (at: number | null) => {
    if (price == null) return
    const raw = at == null ? null : d.side === 'long' ? (at - price) / price : (price - at) / price
    setLog(l => ({ ...l, edits: [...l.edits, { word: 'target' as Word, from: d.targetPct, to: raw }].slice(-30) }))
    setPin(at)
    setD(x => ({ ...x, targetPct: raw }))
  }
  const dragStop = (p: number) => {
    if (price == null || !n) return
    if (dragFrom.current === undefined) dragFrom.current = d.stopPct
    const raw = d.side === 'long' ? (price - p) / price : (p - price) / price
    const stopPct = Math.round(Math.max(0.003, Math.min(n.liqDist * 0.94, raw)) * 1000) / 1000
    stopTouched.current = true
    if (stopPct !== d.stopPct) setD(x => ({ ...x, stopPct }))
  }
  const dragTarget = (p: number) => {
    if (price == null || !n || d.targetPct == null) return
    if (targetFrom.current === undefined) targetFrom.current = d.targetPct
    setPin(null)
    const raw = d.side === 'long' ? (p - price) / price : (price - p) / price
    const targetPct = Math.round(Math.max(0.003, Math.min(0.5, raw)) * 1000) / 1000
    if (targetPct !== d.targetPct) setD(x => ({ ...x, targetPct }))
  }
  const dragEnd = (handle: 'stop' | 'target' | 'entry') => {
    if (handle === 'target') {
      const from = targetFrom.current
      targetFrom.current = undefined
      if (from === undefined || from === d.targetPct) return
      setLog(l => ({ ...l, edits: [...l.edits, { word: 'target', from, to: d.targetPct }].slice(-30) }))
      return
    }
    if (handle !== 'stop') return
    const from = dragFrom.current
    dragFrom.current = undefined
    if (from === undefined || from === d.stopPct) return
    setLog(l => ({ ...l, edits: [...l.edits, { word: 'stop', from, to: d.stopPct }].slice(-30) }))
    setDragSeq(s => s + 1)
  }

  const stopped = v.real.today.mineStopped
  const tooMuch = ready && d.amount + (n?.fee ?? 0) > free + 1e-9
  const block = market && !perp ? `${sym} has no perp here. Pick a perp market to trade.` : stopped ? `Your day stop is reached${v.real.today.stopUsd != null ? ` (−${usd(v.real.today.stopUsd)})` : ''}. Trading opens again at 00:00 UTC.` : null

  const place = async (): Promise<boolean> => {
    if (!n || price == null || !market) return false
    try {
      setOpening(true)
      const out = await v.money.place({ market: market.id, side: d.side, marginUsd: d.amount, leverage: lev, stopPct: d.stopPct, targetPct: d.targetPct, log: { ...log, because: null }, price })
      if (out.check) priceChecks.set(market.id, out.check)
      setSent({ fill: out.fill })
      setTimeout(() => setSent(null), 2600)
      setLog({ edits: [], nudges: [] })
      setActive(null)
      v.setClosed(null)
      return true
    } catch (e) {
      tell(e instanceof Error ? e.message : 'The order didn’t go through.', 'error')
      return false
    } finally {
      setOpening(false)
    }
  }

  const note = sent
    ? `Placed${sent.fill != null ? ` at ${px(sent.fill)}` : ''}, with its stop.`
    : block
      ? block
      : n?.stopTooFar
        ? 'That stop is past the liquidation price. Move it closer or lower the leverage.'
        : n?.squeezed
          ? stopFit != null
            ? `At a ${pctText(d.stopPct)} stop, even the smallest order could lose ${usd(n.leastRisk)}, over your ${usd(n.cap ?? 0)} limit.`
            : `Even the smallest order could lose more than your ${usd(n.cap ?? 0)} limit here. Add USDC, or raise your limit.`
          : n?.tooSmall
            ? `The smallest order is ${money(n.minOrder)} in size. At ${lev}× that’s ${money(n.least)} of yours.`
            : n?.over
              ? `This could lose ${usd(n.risk)} at its stop. Your limit is ${usd(n.cap ?? 0)} a trade.`
              : tooMuch
                ? `That’s more than your ${usd(free)} free${d.amount <= free + 1e-9 ? ', with the fee' : ''}.`
                : null
  const problem = note != null && !sent
  const repair: { label: string; to: Partial<Draft> } | null =
    !n || block || sent || n.stopTooFar
      ? null
      : n.squeezed
        ? stopFit != null
          ? { label: `Use a ${pctText(stopFit)} stop`, to: { stopPct: stopFit, amount: amountAt(stopFit) } }
          : null
        : n.tooSmall
          ? { label: `Make it ${money(n.least)}`, to: { amount: n.least } }
          : ready && fit != null && fit > 0 && (n.over || tooMuch)
            ? { label: `Make it ${money(fit)}`, to: { amount: fit } }
            : null
  const blocked = !n || Boolean(block) || n.over || n.tooSmall || n.stopTooFar || tooMuch
  /** Over your limit at this stop, with room to raise it: the ticket offers your limits beside the fix. */
  const raise = Boolean(n && !block && !sent && !n.stopTooFar && (n.squeezed || n.over) && mine.riskPct < MY_BOUNDS.riskPct[1] - 1e-9)

  return { v, d, set, fitTo, pinTarget, lev, maxLev, n, sym, market, price, equity, free, room, fit, active, setActive, ready, connected, settled, takerFee, builderFee, offer, dragStop, dragTarget, dragEnd, dragSeq, opening, sent, place, note, problem, repair, raise, blocked, money, mine }
}

export type TicketState = ReturnType<typeof useTicket>

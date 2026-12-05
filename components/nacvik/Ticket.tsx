'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { liquidationPrice, TAKER_FEE, type Side } from '@/lib/practice/math'
import { BECAUSE, type Because } from '@/lib/practice/draft'
import { leastMargin, lossAtStop, marginForRisk, stopOnTick, toStep } from '@/lib/client/real'
import { amountPresets, TYPED_MAX } from '@/lib/live/limits'
import { pct, px, usd } from '@/lib/client/format'
import type { PositionView } from '@/lib/views'
import { tell } from '@/components/venue/bits'
import type { Fan } from './Picture'
import { TokenIcon } from '@/components/kit'
import { marketIntent } from './MarketSheet'
import { PictureArea } from './PictureArea'
import { Dot, Ex, HoldButton, priceChecks, Ring, signed } from './bits'
import { useHx } from './state'

/**
 * Your side of the desk: the trade as one sentence. Tap a word to change it, or drag the stop on the
 * picture; the picture answers in your own dollars, and each change crosses to your agent, which says what
 * it saw. Every order is real USDC on your Pacifica account: a stop on every one, and never more at risk at
 * that stop than your limit allows (a share of your account). The order only goes on a hold.
 */

type Draft = { side: Side; amount: number; lev: number; stopPct: number; targetPct: number | null }
type Word = 'side' | 'amount' | 'lev' | 'stop' | 'target'
const BECAUSE_LABEL: Record<Because, string> = { trend: 'Trend', level: 'Level', dip: 'Dip', pump: 'Pump', 'after-loss': 'After a loss', hunch: 'Hunch' }
const BECAUSE_WORD: Record<Because, string> = { trend: 'with the trend', level: 'at a level', dip: 'on a dip', pump: 'after a pump', 'after-loss': 'right after a loss', hunch: 'on a hunch' }
const money = (n: number) => usd(n).replace('.00', '')
const pctText = (x: number) => pct(x, { dp: Math.abs(x * 100 - Math.round(x * 100)) < 0.05 ? 0 : 1 })
const cents = (n: number) => Math.floor(n * 100) / 100

/** One line from your own record for the trade you're writing: the closest group of your trades with two or more in it. */
function fromRecord(closed: PositionView[], sym: string, side: Side, because: Because | null): string | null {
  const reason = (p: PositionView) => (p.context as { because?: string | null } | null)?.because ?? null
  const groups: { label: string; ps: PositionView[] }[] = [
    ...(because ? [{ label: `Your trades ${BECAUSE_WORD[because]}`, ps: closed.filter(p => reason(p) === because) }] : []),
    { label: `Your ${sym} ${side}s`, ps: closed.filter(p => p.symbol === sym && p.side === side) },
    { label: `Your ${side}s`, ps: closed.filter(p => p.side === side) },
  ]
  const g = groups.find(x => x.ps.length >= 2)
  if (!g) return null
  const wins = g.ps.filter(p => (p.pnl ?? 0) > 0).length
  const pnl = g.ps.reduce((s, p) => s + (p.pnl ?? 0), 0)
  return `${g.label}: ${wins} of ${g.ps.length} up, ${signed(pnl)} in all.`
}

/** A fee in dollars: cents, or a tenth of a cent while the whole fee is under 10 cents, so its parts stay apart. */
const feeUsd = (x: number, whole = x) => (whole < 0.1 ? `$${(Math.round(x * 1000) / 1000).toFixed(3)}` : usd(x))

export function Ticket() {
  const { v } = useHx()
  const market = v.market
  const price = v.price
  const perp = market?.kind === 'perp'
  const mine = v.real.mine.now
  const maxLev = Math.max(1, Math.min(mine.maxLeverage, market?.maxLeverage ?? mine.maxLeverage))
  const free = v.real.account?.available ?? 0
  const equity = v.real.account?.equity ?? 0
  // A dev preview stands in for a connected wallet, with EXAMPLE money.
  const connected = (v.signedIn && !v.guest) || Boolean(v.preview)
  const ready = connected && v.funded
  const [d, setD] = useState<Draft>({ side: 'long', amount: 20, lev: Math.min(3, maxLev), stopPct: 0.02, targetPct: null })
  const [active, setActive] = useState<Word | null>(null)
  // Typing your own amount: the row of amounts becomes a field.
  const [typing, setTyping] = useState(false)
  const [typed, setTyped] = useState('')
  const [because, setBecause] = useState<Because | null>(null)
  const [log, setLog] = useState<{ edits: { word: string; from: number | string | null; to: number | string | null }[]; nudges: never[] }>({ edits: [], nudges: [] })
  const [opening, setOpening] = useState(false)
  const [sent, setSent] = useState<null | { fill: number | null }>(null)
  // The lessons arrive the first time you touch the word they belong to, never as a course.
  const [drilled, setDrilled] = useState<{ stop?: boolean }>({})
  const touched = useRef(false)
  // Your own stop is never moved for you: a stop chosen or dragged turns the first draft's stop fit off.
  const stopTouched = useRef(false)
  const peak = useRef(d.lev)
  const dragFrom = useRef<number | undefined>(undefined)
  const targetFrom = useRef<number | undefined>(undefined)
  const words = useRef<Partial<Record<Word, HTMLElement | null>>>({})
  const sym = market?.symbol ?? 'SOL'
  const lev = Math.min(d.lev, maxLev)
  // Pacifica's taker fee for your account (the usual one until it answers), and Nacvik's once you approved it,
  // as the order checks use them.
  const builderFee = v.real.builder?.approved ? v.real.builder.fee : 0
  const takerFee = (v.real.account?.takerFee ?? TAKER_FEE) + builderFee
  const tick = market?.tick ?? 0
  const lot = market?.lot ?? 0
  // A stop's distance once it's on the tick, as Pacifica gets it: rounded away from the price, never closer.
  const stopDistAt = (stopPct: number) => {
    if (price == null) return stopPct
    const stop = Number(stopOnTick(d.side, price * (d.side === 'long' ? 1 - stopPct : 1 + stopPct), tick))
    return stop > 0 ? Math.abs(price - stop) / price : stopPct
  }
  // Your free USDC, less the opening fee that comes out of it at this leverage.
  const room = ready ? Math.floor((free / (1 + lev * takerFee)) * 100) / 100 : Infinity

  const n = useMemo(() => {
    if (price == null || !market) return null
    // The order as Pacifica gets it: the amount on the lot, the stop on the tick. The same arithmetic as the
    // order checks, so what this shows is what they allow.
    const size = lot > 0 ? Number(toStep((d.amount * lev) / price, lot)) * price : d.amount * lev
    const fee = size * takerFee
    const liq = liquidationPrice(price, d.side, lev, market.maxLeverage)
    const liqDist = Math.abs(price - liq) / price
    const dir = d.side === 'long' ? 1 : -1
    const stopDist = stopDistAt(d.stopPct)
    const stop = price * (1 - dir * stopDist)
    const target = d.targetPct != null ? price * (1 + dir * d.targetPct) : null
    // What it loses at the stop: from a fill as far off the price as Pacifica may give it, with the fee both ways.
    const risk = Math.min(d.amount, lossAtStop(size, stopDist, takerFee))
    const win = d.targetPct != null ? size * d.targetPct - fee * 2 : null
    // Your limit: what one trade may lose at its stop, and the most you can put in at this stop and leverage.
    const cap = equity > 0 ? cents(equity * mine.riskPct) : null
    const most = cap != null ? marginForRisk({ riskUsd: cap, stopPct: stopDist, leverage: lev, fee: takerFee }) : null
    const minOrder = market.minOrder ?? 10
    // The least of yours that makes Pacifica's smallest order at this leverage once the amount is on the lot,
    // and what that order loses at this stop. When even that is over your limit, no amount fits: only a
    // closer stop does, or a bigger account.
    const least = lot > 0 ? leastMargin({ symbol: market.symbol, maxLeverage: market.maxLeverage, minOrder, tick, lot }, price, lev) : Math.ceil(((minOrder * 1.002) / lev) * 100) / 100
    const leastRisk = lossAtStop(least * lev, stopDist, takerFee)
    const squeezed = cap != null && leastRisk > cap + 0.005
    return { size, fee, liq, liqDist, stop, target, risk, win, cap, most, minOrder, least, leastRisk, squeezed, tooSmall: size < minOrder - 1e-9, over: cap != null && risk > cap + 0.005, stopTooFar: stopDist >= liqDist * 0.95 }
  }, [price, d, lev, market, equity, mine.riskPct, takerFee, tick, lot]) // eslint-disable-line react-hooks/exhaustive-deps

  // The most of yours your limit allows at a stop, within your free USDC, and never under Pacifica's smallest order.
  const amountAt = (stopPct: number) => {
    if (!n || n.cap == null) return d.amount
    const most = marginForRisk({ riskUsd: n.cap, stopPct: stopDistAt(stopPct), leverage: lev, fee: takerFee })
    return Math.max(n.least, Math.floor(cents(Math.min(most, room))))
  }
  // When even the smallest order is over your limit, the widest stop where it fits (none on a very small account).
  const stopFit = n?.squeezed && n.cap != null ? ([0.03, 0.02, 0.01].find(x => x < d.stopPct - 1e-9 && stopDistAt(x) < n.liqDist * 0.95 && lossAtStop(n.least * lev, stopDistAt(x), takerFee) <= n.cap! + 0.005) ?? null) : null
  // Once your account answers, the first draft fits your limit and your free USDC, until you choose an amount.
  const fit = n?.most != null ? cents(Math.min(n.most, room)) : null
  useEffect(() => {
    if (touched.current || !n) return
    if (n.squeezed) {
      if (stopFit != null && !stopTouched.current) setD(x => ({ ...x, stopPct: stopFit, amount: amountAt(stopFit) }))
      return
    }
    if (fit == null || fit <= 0) return
    if (d.amount > fit) setD(x => ({ ...x, amount: Math.max(n.least, Math.floor(fit)) }))
  }, [fit, n?.squeezed, stopFit]) // eslint-disable-line react-hooks/exhaustive-deps

  const fan: Fan | null = n && price != null ? { who: 'you', side: d.side, from: price, stop: n.stop, stopUsd: n.risk, target: n.target, targetUsd: n.win, liq: n.liq, margin: d.amount, holding: false } : null

  const notice = (word: Word, from: unknown, to: unknown, next: Draft) => {
    if (price == null || !market) return
    const el = words.current[word]
    if (word === 'side') v.note(to === 'long' ? `Long: you’re betting ${sym} rises. I’ll watch which side pays you.` : `Short: you’re betting ${sym} falls. I’ll watch which side pays you.`, el)
    if (word === 'lev' && typeof from === 'number' && typeof to === 'number') {
      const liq = liquidationPrice(price, next.side, to, market.maxLeverage)
      const dist = Math.abs(price - liq) / price
      if (to > from) {
        peak.current = Math.max(peak.current, to)
        v.note(`You tried ${to}×. Liquidation came up to ${px(liq)}, only ${pct(dist, { dp: 1 })} away.`, el)
      } else if (peak.current > to) v.note(`You went back to ${to}× after seeing the liquidation price. I noticed.`, el)
      else v.note(`${to}×. Liquidation moves out to ${px(liq)}, ${pct(dist, { dp: 1 })} away.`, el)
    }
    if (word === 'stop' && typeof to === 'number') {
      const loss = Math.min(next.amount, lossAtStop(next.amount * next.lev, stopDistAt(to), takerFee))
      const cap = equity > 0 ? cents(equity * mine.riskPct) : null
      if (cap != null && loss > cap + 0.005) v.note(`At ${pctText(to)}, ${money(next.amount)} could lose ${usd(loss)}: more than your ${usd(cap)} a trade. Smaller, or a closer stop.`, el)
      else if (typeof from === 'number' && to > from) v.note(`Stop moved out to ${pctText(to)}: about ${usd(loss)} at risk now. I note how far you give trades.`, el)
      else v.note(`Stop at ${pctText(to)}: you’d lose about ${usd(loss)} there.`, el)
    }
    if (word === 'target') v.note(to == null ? 'No take profit. You’ll close it yourself.' : `Take profit ${pctText(to as number)} away. I’ll see how often price gets there.`, el)
    if (word === 'amount' && typeof to === 'number') {
      if (equity <= 0) return v.note(`${money(to)} a trade. Noted.`, el)
      const share = to / equity
      v.note(share <= 0.1 ? `${money(to)} is ${pct(share, { dp: 0 })} of your account. Small trades teach me fastest.` : share >= 0.4 ? `${money(to)} is ${pct(share, { dp: 0 })} of your account in one trade. Noted.` : `${money(to)}, ${pct(share, { dp: 0 })} of your account. Noted.`, el)
    }
  }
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
    for (const c of changed) notice(c.word, c.from, c.to, next)
    if (changed.some(c => c.word === 'stop')) setDrilled(x => ({ ...x, stop: true }))
    if ('amount' in p) touched.current = true
    if ('stopPct' in p) stopTouched.current = true
    setD(next)
  }
  // Dragging the stop on the picture: the sentence and the dollars follow the finger; your agent hears once, when you let go.
  const dragStop = (p: number) => {
    if (price == null || !n) return
    if (dragFrom.current === undefined) dragFrom.current = d.stopPct
    const raw = d.side === 'long' ? (price - p) / price : (p - price) / price
    const stopPct = Math.round(Math.max(0.003, Math.min(n.liqDist * 0.94, raw)) * 1000) / 1000
    stopTouched.current = true
    if (stopPct !== d.stopPct) setD(x => ({ ...x, stopPct }))
  }
  // Dragging the take profit, the same way: always on the winning side, from 0.3% to 50% away.
  const dragTarget = (p: number) => {
    if (price == null || !n || d.targetPct == null) return
    if (targetFrom.current === undefined) targetFrom.current = d.targetPct
    const raw = d.side === 'long' ? (p - price) / price : (price - p) / price
    const targetPct = Math.round(Math.max(0.003, Math.min(0.5, raw)) * 1000) / 1000
    if (targetPct !== d.targetPct) setD(x => ({ ...x, targetPct }))
  }
  const dragEnd = (handle: 'stop' | 'target' = 'stop') => {
    if (handle === 'target') {
      const from = targetFrom.current
      targetFrom.current = undefined
      if (from === undefined || from === d.targetPct) return
      setLog(l => ({ ...l, edits: [...l.edits, { word: 'target', from, to: d.targetPct }].slice(-30) }))
      notice('target', from, d.targetPct, d)
      return
    }
    const from = dragFrom.current
    dragFrom.current = undefined
    if (from === undefined || from === d.stopPct) return
    setLog(l => ({ ...l, edits: [...l.edits, { word: 'stop', from, to: d.stopPct }].slice(-30) }))
    notice('stop', from, d.stopPct, d)
    setDrilled(x => ({ ...x, stop: true }))
  }
  const pickBecause = (k: Because, el: HTMLElement) => {
    const next = because === k ? null : k
    setBecause(next)
    if (!next) return
    const lines: Record<Because, string> = {
      level: 'A level. I’ll look for levels like that with you.',
      trend: 'With the trend. I’ll check the 1-hour trend on every trade you take.',
      dip: 'Buying a dip. I’ll track how your dips do.',
      pump: 'After a pump. I’ll watch whether chasing moves pays you.',
      'after-loss': 'Right after a loss. Waiting an hour usually costs less; I’ll price it for you.',
      hunch: 'A hunch. Fair. I’ll see how your hunches do.',
    }
    v.note(lines[next], el)
  }

  const record = useMemo(() => fromRecord(v.me?.you.closed ?? [], sym, d.side, because), [v.me, sym, d.side, because])
  const busy = opening
  const stopped = v.real.today.mineStopped
  // The order's margin and its opening fee both come out of your free USDC.
  const tooMuch = ready && d.amount + (n?.fee ?? 0) > free + 1e-9
  // What stands between this sentence and an order, in the order you'd fix it.
  // Only once the market has loaded: while it loads, nothing is known to be wrong with it.
  const block = market && !perp
    ? `${sym} has no perp here. Pick a perp market to trade.`
    : stopped
      ? `Your day stop is reached${v.real.today.stopUsd != null ? ` (−${usd(v.real.today.stopUsd)})` : ''}. Trading opens again at 00:00 UTC.`
      : null

  const open = async () => {
    if (!n || price == null || !market) return
    try {
      setOpening(true)
      const out = await v.money.place({ market: market.id, side: d.side, marginUsd: d.amount, leverage: lev, stopPct: d.stopPct, targetPct: d.targetPct, log: { ...log, because }, price })
      if (out.check) priceChecks.set(market.id, out.check)
      setSent({ fill: out.fill })
      setTimeout(() => setSent(null), 2600)
      setLog({ edits: [], nudges: [] })
      setBecause(null)
      setActive(null)
      v.setClosed(null)
    } catch (e) {
      tell(e instanceof Error ? e.message : 'The order didn’t go through.', 'error')
    } finally {
      setOpening(false)
    }
  }

  const word = (w: Word, children: ReactNode, label: string) => (
    <button
      key={w}
      type="button"
      ref={el => {
        words.current[w] = el
      }}
      data-word={w}
      aria-label={label}
      aria-expanded={active === w}
      onClick={() => (setTyping(false), setActive(a => (a === w ? null : w)))}
      className="press relative inline-flex items-center rounded-[10px] px-[9px] h-[1.3em] leading-none align-baseline"
      style={active === w ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { background: 'var(--panel)', boxShadow: (w === 'amount' && n?.over) || (w === 'stop' && n?.over) ? 'inset 0 -3px 0 var(--down)' : undefined }}
    >
      {children}
    </button>
  )
  const near = (a: number | null, b: number) => a != null && Math.abs(a - b) < 0.0005
  const chips = (w: Word) => {
    if (w === 'side') return (['long', 'short'] as const).map(k => <Choice key={k} k={k} on={d.side === k} onClick={() => set({ side: k })}>{k === 'long' ? 'Long' : 'Short'}</Choice>)
    if (w === 'amount') {
      const most = fit
      const showMost = most != null && most > 0
      const fixed = amountPresets(ready ? room : null, showMost ? 2 : 3).filter(x => !showMost || Math.abs(x - most!) > 0.005)
      return [
        ...fixed.map(x => <Choice key={x} k={`$${x}`} on={d.amount === x} onClick={() => set({ amount: x })}>{money(x)}</Choice>),
        ...(showMost ? [<Choice key="most" k="most" on={Math.abs(d.amount - most!) < 0.005} onClick={() => set({ amount: most! })}>Most {money(most!)}</Choice>] : []),
        <Choice key="other" k="other" on={false} onClick={() => (setTyped(''), setTyping(true))}>Other</Choice>,
      ]
    }
    if (w === 'lev') return [1, 2, 3, 5, 10].filter(x => x <= maxLev).map(x => <Choice key={x} k={`${x}x`} on={lev === x} onClick={() => set({ lev: x })}>{x}×</Choice>)
    if (w === 'target') return [...[0.02, 0.04, 0.06, 0.1].map(x => <Choice key={x} k={`tp${Math.round(x * 100)}%`} on={near(d.targetPct, x)} onClick={() => set({ targetPct: x })}>{pct(x, { dp: 0 })}</Choice>), <Choice key="none" k="tp-none" on={d.targetPct == null} onClick={() => set({ targetPct: null })}>None</Choice>]
    return [0.01, 0.02, 0.03, 0.05].filter(x => !n || x < n.liqDist * 0.95).map(x => <Choice key={x} k={`${Math.round(x * 100)}%`} on={near(d.stopPct, x)} onClick={() => set({ stopPct: x })}>{pct(x, { dp: 0 })}</Choice>)
  }
  const share = (x: number) => (equity > 0 ? pct(x / equity, { dp: x / equity < 0.01 ? 1 : 0 }) : null)
  const consequence = (w: Word | null): ReactNode => {
    if (!n) return null
    if (w === 'side') return d.side === 'long' ? <>Long: you make money if {sym} goes up.</> : <>Short: you make money if {sym} goes down.</>
    if (w === 'amount')
      return n.cap != null ? (
        <>
          Any amount, up to your <B>{usd(free)}</B> free. Your limit lets one trade lose up to <B>{usd(n.cap)}</B> at its stop, {pctText(mine.riskPct)} of your account.{' '}
          <button type="button" onClick={() => v.open('limits')} data-amount-limits className="press underline underline-offset-[3px] font-semibold" style={{ color: 'var(--ink)' }}>
            Change your limit
          </button>
        </>
      ) : (
        <>Any amount you choose, from your own USDC. It’s the most this trade can lose.</>
      )
    if (w === 'lev') return <>At {lev}×, your {money(d.amount)} trades like <B>{money(n.size)}</B>. A <B>{pct(n.liqDist, { dp: 1 })}</B> {d.side === 'long' ? 'drop' : 'rise'} takes all of it.</>
    if (w === 'target') return n.target != null ? <>At {px(n.target)} it closes for you, with about <B>{usd(n.win ?? 0, { sign: true })}</B>.</> : <>No take profit: you close it yourself.</>
    return (
      <>
        You lose up to <B>{usd(n.risk)}</B> at the stop{share(n.risk) ? <>, {share(n.risk)} of your account</> : <>, not your {money(d.amount)}</>}, fees in.
        {n.cap != null ? <> Your limit is {usd(n.cap)}.</> : null}
        {drilled.stop && n.cap == null && <> Ten stops in a row like this cost <B>{money(Math.round(10 * n.risk * 100) / 100)}</B>.</>}
      </>
    )
  }
  const shown: Word = active ?? 'stop'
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
              : ready
                ? `Real USDC. You can lose what you put in. Fee ${feeUsd(n?.fee ?? 0)}${builderFee > 0 && n ? `, ${feeUsd(n.size * builderFee, n.fee)} of it Nacvik’s` : ''}.`
                : `Real USDC, from $10 · a stop on every order`
  // One tap fixes what's wrong: a closer stop when even the smallest order is over your limit, the least
  // that meets Pacifica's minimum, or the most your limit allows.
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

  const cta = !connected ? (
    <button data-cta onClick={v.connect} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold flex items-center justify-center gap-2.5" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
      <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: 'var(--on-ink)' }} /> Connect your wallet to trade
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
    <HoldButton data-cta="open" onDone={open} busy={busy} disabled={!n || Boolean(block) || n.over || n.tooSmall || n.stopTooFar || tooMuch} hint="Hold to place" label={busy ? 'Placing…' : n ? `Place ${d.side} · risk ${usd(n.risk)}` : <span className="flex items-center gap-2" data-cta-waiting>Place {d.side} · risk <span aria-hidden className="inline-block h-[15px] w-[58px] rounded-[5px]" style={{ background: 'var(--on-ink)', opacity: 0.28 }} /></span>} />
  )

  return (
    <>
      <div data-area="you" className="min-w-0" data-ticket>
        <YouLabel />
        <h1 className="sent text-[27px] lg:text-[34px] leading-[1.42] lg:leading-[1.42]" data-sentence>
          {word('side', d.side === 'long' ? 'Long' : 'Short', `Side: ${d.side}`)} <button type="button" data-word="market" aria-label={`Market: ${sym}. Change it`} onClick={() => ((marketIntent.tab = 'all'), v.open('market'))} className="press relative inline-flex items-center gap-[0.25em] rounded-[10px] px-[9px] h-[1.3em] leading-none align-baseline" style={{ background: 'var(--panel)' }}>{market ? <TokenIcon src={market.icon} symbol={sym} size={22} /> : <span aria-hidden className="skel inline-block shrink-0 !rounded-full" style={{ width: 22, height: 22 }} />}{sym}</button> <span style={{ color: 'var(--ink-3)' }}>with</span> {word('amount', <span className="num">{money(d.amount)}</span>, `Amount ${money(d.amount)}`)} <span style={{ color: 'var(--ink-3)' }}>at</span> {word('lev', <span className="num">{lev}×</span>, `Leverage ${lev}×`)}
          <span style={{ color: 'var(--ink-3)' }}>,</span> {word('stop', <span className="whitespace-nowrap">stop <span className="num">{pctText(d.stopPct)}</span></span>, `Stop loss ${pctText(d.stopPct)}`)}
          {d.targetPct != null && (
            <>
              <span style={{ color: 'var(--ink-3)' }}>,</span> {word('target', <span className="whitespace-nowrap">take <span className="num">{pctText(d.targetPct)}</span></span>, `Take profit ${pctText(d.targetPct)}`)}
            </>
          )}
          <span style={{ color: 'var(--ink-3)' }}>.</span>
          {v.money.example && <Ex className="ml-2" />}
        </h1>

        <div className="mt-1.5 lg:mt-3 min-h-[22px] lg:min-h-[44px]">
          <AnimatePresence initial={false} mode="wait">
            <motion.div key={active ?? 'line'} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} className="grid gap-2.5">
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
                  <label className="flex-1 min-w-0 h-11 rounded-[13px] flex items-center gap-1 px-3.5 text-[15.5px] font-semibold num" style={{ background: 'var(--raised)', boxShadow: 'inset 0 0 0 1.5px var(--ink)' }}>
                    <span style={{ color: 'var(--ink-3)' }}>$</span>
                    <input
                      autoFocus
                      inputMode="decimal"
                      enterKeyHint="done"
                      aria-label="Amount in USDC"
                      placeholder={ready ? `Up to ${cents(room).toFixed(2)}` : 'Amount'}
                      value={typed}
                      onChange={e => setTyped(e.target.value.replace(/[^0-9.,]/g, '').slice(0, 12))}
                      onKeyDown={e => e.key === 'Escape' && setTyping(false)}
                      className="min-w-0 flex-1 bg-transparent outline-none"
                      style={{ color: 'var(--ink)' }}
                    />
                  </label>
                  <button type="submit" className="press h-11 px-4 rounded-[13px] text-[15.5px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
                    Set
                  </button>
                  <button type="button" onClick={() => setTyping(false)} aria-label="Back to the amounts" className="press h-11 w-11 rounded-[13px] text-[18px]" style={{ boxShadow: 'inset 0 0 0 1px var(--line)', color: 'var(--ink-2)' }}>
                    ×
                  </button>
                </form>
              ) : (
                active && <div className="flex gap-1.5">{chips(active)}</div>
              )}
              <p className="text-[15.5px] lg:text-[16px] leading-snug num" style={{ color: 'var(--ink-2)' }} data-consequence>
                {consequence(shown)}
              </p>
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="mt-2 lg:mt-4 flex items-center gap-1.5 overflow-x-auto no-sb -mx-4 px-4 lg:mx-0 lg:px-0 lg:flex-wrap" role="group" aria-label="Because">
          <span className="text-[13px] font-medium mr-1 shrink-0" style={{ color: 'var(--ink-3)' }}>
            Because
          </span>
          {BECAUSE.map(k => (
            <button key={k} type="button" data-because={k} aria-pressed={because === k} onClick={e => pickBecause(k, e.currentTarget)} className="press h-9 px-3.5 rounded-full text-[13.5px] font-medium shrink-0" style={because === k ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { boxShadow: 'inset 0 0 0 1px var(--line)', color: 'var(--ink)' }}>
              {BECAUSE_LABEL[k]}
            </button>
          ))}
          {d.targetPct == null && (
            <button type="button" data-add-target onClick={() => (set({ targetPct: 0.04 }), setActive('target'))} className="press h-9 px-3.5 rounded-full text-[13.5px] font-medium shrink-0" style={{ border: '1px dashed var(--ink-3)', color: 'var(--ink-2)' }}>
              + Take profit
            </button>
          )}
        </div>
        {record && (
          <p className="mt-2.5 text-[14px] leading-snug num flex items-start gap-2" style={{ color: 'var(--agent-ink)' }} data-from-record>
            <Ring size={10} className="mt-[4px] shrink-0" />
            <span>{record}</span>
          </p>
        )}
      </div>

      <PictureArea fan={fan} onDragStop={dragStop} onDragTarget={dragTarget} onDragEnd={dragEnd} invite={!(v.me?.you.closed.length ?? 0)} />

      <div data-area="controls" className="min-w-0">
        {cta}
        <p className="mt-1.5 text-center text-[12.5px] num min-h-[18px]" style={{ color: n?.over || n?.tooSmall || n?.squeezed || tooMuch ? 'var(--ink-2)' : 'var(--ink-3)' }} data-note>
          {!n && !sent && !block ? (
            <span aria-hidden className="skel inline-block h-[12px] w-[230px] max-w-full align-middle" data-note-waiting />
          ) : (
            <>
              {note}
              {repair != null && (
                <>
                  {' '}
                  <button type="button" onClick={() => set(repair.to)} data-fit className="press underline underline-offset-[3px] font-semibold" style={{ color: 'var(--ink)' }}>
                    {repair.label}
                  </button>
                </>
              )}
            </>
          )}
        </p>
      </div>
    </>
  )
}

/**
 * One choice in a word's row. Declared here, not inside the ticket: a component made during render is a
 * new type every render, so each price tick remounted every chip and a tap that straddled a tick was lost.
 */
function Choice({ on, onClick, children, k }: { on: boolean; onClick: () => void; children: ReactNode; k: string }) {
  return (
    <button type="button" data-choice={k} aria-pressed={on} onClick={onClick} className="press flex-1 min-w-0 h-11 rounded-[13px] text-[15.5px] font-semibold num whitespace-nowrap px-1" style={on ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { background: 'var(--raised)', color: 'var(--ink)', boxShadow: 'inset 0 0 0 1px var(--line)' }}>
      {children}
    </button>
  )
}

/** Whose sentence this is: yours, with your mark. Your agent's line, above it, carries its own. */
export function YouLabel({ text = 'your trade, in one sentence' }: { text?: string }) {
  return (
    <div className="text-[13px] font-medium flex items-center gap-2 mb-0.5" style={{ color: 'var(--ink-3)' }} data-you-label>
      <Dot size={8} />
      <span>
        <span className="font-semibold" style={{ color: 'var(--ink)' }}>
          You
        </span>{' '}
        · {text}
      </span>
    </div>
  )
}

/** A number to read first, in a sentence of plain words. */
const B = ({ children }: { children: ReactNode }) => (
  <b className="font-semibold" style={{ color: 'var(--ink)' }}>
    {children}
  </b>
)

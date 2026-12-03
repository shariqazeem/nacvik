'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { liquidationPrice, TAKER_FEE, type Side } from '@/lib/practice/math'
import { BECAUSE, type Because } from '@/lib/practice/draft'
import { cleanCheck, RULE_TEXT } from '@/lib/graduation/rules'
import { pct, px, usd } from '@/lib/client/format'
import { useTrade } from '@/lib/client/hooks'
import { asView } from '@/components/venue/data'
import { tell } from '@/components/venue/bits'
import type { Fan } from './Picture'
import { TokenIcon } from '@/components/kit'
import { marketIntent } from './MarketSheet'
import { PictureArea } from './PictureArea'
import { Ex, HoldButton, priceChecks } from './bits'
import { useHx } from './state'

/**
 * Your side of the desk: the trade as one sentence. Tap a word to change it, or drag the stop on the
 * picture; the picture answers in your own dollars, and each change crosses to your agent, which says
 * what it saw. Practice orders go to POST /api/trade; real orders go to your Pacifica account, inside
 * the real-money limits. Either way the order only goes on a hold.
 */

type Draft = { side: Side; amount: number; lev: number; stopPct: number | null; targetPct: number | null }
type Word = 'side' | 'amount' | 'lev' | 'stop' | 'target'
const BECAUSE_LABEL: Record<Because, string> = { trend: 'Trend', level: 'Level', dip: 'Dip', pump: 'Pump', 'after-loss': 'After a loss', hunch: 'Hunch' }
const money = (n: number) => usd(n).replace('.00', '')
const pctText = (x: number) => pct(x, { dp: Math.abs(x * 100 - Math.round(x * 100)) < 0.05 ? 0 : 1 })

export function Ticket() {
  const { v, learned } = useHx()
  const market = v.market
  const price = v.price
  const trade = useTrade()
  const real = v.mode === 'real' && v.realOpen
  const lim = v.real.limits
  const perp = market?.kind === 'perp'
  const maxLev = real ? Math.min(lim.maxLeverage, market?.maxLeverage ?? 3) : Math.max(1, market?.maxLeverage ?? 20)
  const free = real ? (v.real.account?.available ?? 0) : v.practice.free
  const equity = real ? (v.real.account?.equity ?? 0) : v.practice.equity
  const s = learned?.strategy ?? null
  const fresh = (): Draft => (real ? { side: 'long', amount: Math.min(20, lim.perTradeUsd), lev: Math.min(3, maxLev), stopPct: 0.02, targetPct: null } : { side: 'long', amount: 100, lev: Math.min(5, maxLev), stopPct: 0.02, targetPct: null })
  const [d, setD] = useState<Draft>(fresh)
  const wasReal = useRef(real)
  if (wasReal.current !== real) {
    wasReal.current = real
    setD(fresh())
  }
  const [active, setActive] = useState<Word | null>(null)
  const [because, setBecause] = useState<Because | null>(null)
  const [log, setLog] = useState<{ edits: { word: string; from: number | string | null; to: number | string | null }[]; nudges: never[] }>({ edits: [], nudges: [] })
  const [opening, setOpening] = useState(false)
  const [sent, setSent] = useState<null | { fill: number | null }>(null)
  // The lessons arrive the first time you touch the word they belong to, never as a course.
  const [drilled, setDrilled] = useState<{ stop?: boolean }>({})
  const peak = useRef(d.lev)
  const dragFrom = useRef<number | null | undefined>(undefined)
  const words = useRef<Partial<Record<Word, HTMLElement | null>>>({})
  const sym = market?.symbol ?? 'SOL'
  const lev = Math.min(d.lev, maxLev)

  const n = useMemo(() => {
    if (price == null || !market) return null
    const size = d.amount * lev
    const fee = size * TAKER_FEE
    const liq = liquidationPrice(price, d.side, lev, market.maxLeverage)
    const liqDist = Math.abs(price - liq) / price
    const dir = d.side === 'long' ? 1 : -1
    const stop = d.stopPct != null ? price * (1 - dir * d.stopPct) : null
    const target = d.targetPct != null ? price * (1 + dir * d.targetPct) : null
    const risk = d.stopPct != null ? Math.min(d.amount, size * d.stopPct + fee * 2) : d.amount
    const win = d.targetPct != null ? size * d.targetPct - fee * 2 : null
    return { size, fee, liq, liqDist, stop, target, risk, win, stopTooFar: d.stopPct != null && d.stopPct >= liqDist * 0.95 }
  }, [price, d, lev, market])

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
    if (word === 'stop') {
      if (to == null) v.note('No stop on this one. I’ll watch how it goes.', el)
      else if (from == null) v.note(`A stop ${pctText(to as number)} away, set before opening. I’ll do the same.`, el)
      else v.note(`Stop at ${pctText(to as number)}: you’d lose about ${usd(Math.min(next.amount, next.amount * next.lev * (to as number)))} there.`, el)
    }
    if (word === 'target') v.note(to == null ? 'No take profit. You’ll close it yourself.' : `Take profit ${pctText(to as number)} away. I’ll see how often price gets there.`, el)
    if (word === 'amount' && typeof to === 'number') {
      const share = to / Math.max(1, equity)
      v.note(share <= 0.06 ? `${money(to)} is ${pct(share, { dp: 0 })} of your balance. Small trades teach me fastest.` : share >= 0.25 ? `${money(to)} is ${pct(share, { dp: 0 })} of your balance. Big for one trade. Noted.` : `${money(to)}, ${pct(share, { dp: 0 })} of your balance. Noted.`, el)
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
    setD(next)
  }
  // Dragging the stop on the picture: the sentence and the dollars follow the finger; your agent hears once, when you let go.
  const dragStop = (p: number) => {
    if (price == null || !n) return
    if (dragFrom.current === undefined) dragFrom.current = d.stopPct
    const raw = d.side === 'long' ? (price - p) / price : (p - price) / price
    const stopPct = Math.round(Math.max(0.003, Math.min(n.liqDist * 0.94, raw)) * 1000) / 1000
    if (stopPct !== d.stopPct) setD(x => ({ ...x, stopPct }))
  }
  const dragEnd = () => {
    const from = dragFrom.current
    dragFrom.current = undefined
    if (from === undefined || from === d.stopPct) return
    setLog(l => ({ ...l, edits: [...l.edits, { word: 'stop', from: from ?? null, to: d.stopPct }].slice(-30) }))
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

  const check = cleanCheck({ stopPct: d.stopPct, riskPct: d.amount / Math.max(1, equity), leverage: lev, lastResult: null, sinceLastMin: null, sizeVsLast: null })
  const tooMuch = !real && v.signedIn && d.amount + (n?.fee ?? 0) > free + 1e-9
  const busy = trade.isPending || opening
  const nudge: Word | null = s ? (lev > s.leverage ? 'lev' : d.stopPct == null ? 'stop' : null) : null
  const realBlock = !real ? null : !perp ? `Real money trades Pacifica perps. ${sym} is practice only.` : v.real.today.stopped ? `Trading stopped for today at −$${lim.dailyLossUsd}. It opens again tomorrow.` : d.stopPct == null ? 'Real orders need a stop loss.' : null
  const needsKey = real && !realBlock && !v.real.key.bound
  const needsFunds = real && !realBlock && !needsKey && free + 1e-9 < d.amount

  const open = async () => {
    if (!n || price == null || !market) return
    try {
      setOpening(true)
      if (real) {
        if (d.stopPct == null) return
        const out = await v.money.place({ market: market.id, side: d.side, marginUsd: d.amount, leverage: lev, stopPct: d.stopPct, targetPct: d.targetPct, log: { ...log, because }, price })
        const ck = (out as { check?: { pacifica: number; coingecko: number | null } }).check
        if (ck) priceChecks.set(market.id, ck)
        setSent({ fill: out.fill })
        setTimeout(() => setSent(null), 2600)
      } else {
        await v.ready()
        const out = await trade.mutateAsync({ action: 'open', market: market.id, side: d.side, margin: d.amount, leverage: lev, stop: n.stop, target: n.target, draft: { ...log, because } })
        v.setDebrief(null)
        v.tradeDone('open', asView(out.position as unknown as Record<string, unknown>))
      }
      setLog({ edits: [], nudges: [] })
      setBecause(null)
      setActive(null)
    } catch (e) {
      tell(e instanceof Error ? e.message : real ? 'The order didn’t go through.' : 'Couldn’t open the trade.', 'error')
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
      onClick={() => setActive(a => (a === w ? null : w))}
      className="press relative inline-flex items-center rounded-[10px] px-[9px] h-[1.3em] leading-none align-baseline"
      style={active === w ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { background: 'var(--panel)', boxShadow: nudge === w ? 'inset 0 -3px 0 var(--agent)' : undefined }}
    >
      {children}
    </button>
  )
  const near = (a: number | null, b: number) => a != null && Math.abs(a - b) < 0.0005
  const chips = (w: Word) => {
    if (w === 'side') return (['long', 'short'] as const).map(k => <Choice key={k} k={k} on={d.side === k} onClick={() => set({ side: k })}>{k === 'long' ? 'Long' : 'Short'}</Choice>)
    if (w === 'amount') return (real ? [5, 10, 20, 25].filter(x => x <= lim.perTradeUsd) : [25, 50, 100, 250]).map(x => <Choice key={x} k={`$${x}`} on={d.amount === x} onClick={() => set({ amount: x })}>${x}</Choice>)
    if (w === 'lev') return (real ? [1, 2, 3] : [2, 3, 5, 10, 20]).filter(x => x <= maxLev).map(x => <Choice key={x} k={`${x}x`} on={lev === x} onClick={() => set({ lev: x })}>{x}×</Choice>)
    if (w === 'target') return [...[0.02, 0.04, 0.06, 0.1].map(x => <Choice key={x} k={`tp${Math.round(x * 100)}%`} on={near(d.targetPct, x)} onClick={() => set({ targetPct: x })}>{pct(x, { dp: 0 })}</Choice>), <Choice key="none" k="tp-none" on={d.targetPct == null} onClick={() => set({ targetPct: null })}>None</Choice>]
    return [
      ...[0.01, 0.02, 0.03, 0.05].filter(x => !n || x < n.liqDist * 0.95).map(x => <Choice key={x} k={`${Math.round(x * 100)}%`} on={near(d.stopPct, x)} onClick={() => set({ stopPct: x })}>{pct(x, { dp: 0 })}</Choice>),
      ...(real ? [] : [<Choice key="none" k="none" on={d.stopPct == null} onClick={() => set({ stopPct: null })}>None</Choice>]),
    ]
  }
  const consequence = (w: Word | null): ReactNode => {
    if (!n) return null
    if (w === 'side') return d.side === 'long' ? <>Long: you make money if {sym} goes up.</> : <>Short: you make money if {sym} goes down.</>
    if (w === 'amount') return real ? <>Real USDC from your Pacifica account. Up to ${lim.perTradeUsd} a trade.</> : <>What you put in. It’s the most this trade can lose.</>
    if (w === 'lev') return <>At {lev}×, your {money(d.amount)} trades like <B>{money(n.size)}</B>. A <B>{pct(n.liqDist, { dp: 1 })}</B> {d.side === 'long' ? 'drop' : 'rise'} takes all of it.</>
    if (w === 'target') return n.target != null ? <>At {px(n.target)} it closes for you, with about <B>{usd(n.win ?? 0, { sign: true })}</B>.</> : <>No take profit: you close it yourself.</>
    return n.stop != null ? <>You lose about <B>{usd(n.risk)}</B>, not your {money(d.amount)}.{drilled.stop && <> Ten stops in a row like this leave you <B>{money(Math.max(0, Math.round(equity - 10 * n.risk)))}</B> of your {money(Math.round(equity))}.</>}</> : <>No stop loss: only liquidation closes a losing trade, and it takes all {money(d.amount)}.</>
  }
  const shown: Word = active ?? (d.stopPct != null ? 'stop' : 'lev')
  const note = sent
    ? `Placed on Pacifica${sent.fill != null ? ` at ${px(sent.fill)}` : ''}, with its stop.`
    : realBlock
      ? realBlock
      : tooMuch
        ? `That’s more than your ${usd(free)} free.`
        : n?.stopTooFar
          ? 'That stop is past the liquidation price.'
          : real
            ? `Real USDC on Pacifica · inside $${lim.perTradeUsd} and ${lim.maxLeverage}× · fee ${usd(n?.fee ?? 0)}`
            : check.clean
              ? `Practice USDC on live prices · a clean trade · fee ${usd(n?.fee ?? 0)}`
              : `Won’t count as clean: ${RULE_TEXT[check.broken[0]].replace(/^./, c => c.toLowerCase())}.`

  return (
    <>
      <div data-area="you" className="min-w-0">
        <h1 className="sent text-[27px] lg:text-[34px] leading-[1.42] lg:leading-[1.42]" data-sentence>
          {word('side', d.side === 'long' ? 'Long' : 'Short', `Side: ${d.side}`)} <button type="button" data-word="market" aria-label={`Market: ${sym}. Change it`} onClick={() => ((marketIntent.tab = 'all'), v.open('market'))} className="press relative inline-flex items-center gap-[0.25em] rounded-[10px] px-[9px] h-[1.3em] leading-none align-baseline" style={{ background: 'var(--panel)' }}>{market ? <TokenIcon src={market.icon} symbol={sym} size={22} /> : <span aria-hidden className="skel inline-block shrink-0 !rounded-full" style={{ width: 22, height: 22 }} />}{sym}</button> <span style={{ color: 'var(--ink-3)' }}>with</span> {word('amount', <span className="num">{money(d.amount)}</span>, `Amount ${money(d.amount)}`)} <span style={{ color: 'var(--ink-3)' }}>at</span> {word('lev', <span className="num">{lev}×</span>, `Leverage ${lev}×`)}
          <span style={{ color: 'var(--ink-3)' }}>,</span> {word('stop', d.stopPct != null ? <span className="whitespace-nowrap">stop <span className="num">{pctText(d.stopPct)}</span></span> : <span className="whitespace-nowrap">no stop</span>, d.stopPct != null ? `Stop loss ${pctText(d.stopPct)}` : 'No stop loss')}
          {d.targetPct != null && (
            <>
              <span style={{ color: 'var(--ink-3)' }}>,</span> {word('target', <span className="whitespace-nowrap">take <span className="num">{pctText(d.targetPct)}</span></span>, `Take profit ${pctText(d.targetPct)}`)}
            </>
          )}
          <span style={{ color: 'var(--ink-3)' }}>.</span>
          {real && v.money.example && <Ex className="ml-2" />}
        </h1>

        <div className="mt-1.5 lg:mt-3 min-h-[22px] lg:min-h-[44px]">
          <AnimatePresence initial={false} mode="wait">
            <motion.div key={active ?? 'line'} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} className="grid gap-2.5">
              {active && <div className="flex gap-1.5">{chips(active)}</div>}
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
      </div>

      <PictureArea fan={fan} onDragStop={d.stopPct != null ? dragStop : undefined} onDragEnd={dragEnd} invite={!v.practice.trades} />

      <div data-area="controls" className="min-w-0">
        {needsKey ? (
          <button data-cta onClick={() => v.open('approve')} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
            Approve trading
          </button>
        ) : needsFunds ? (
          <button data-cta onClick={() => v.open('deposit')} className="press w-full h-[56px] rounded-[18px] text-[17px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
            Add USDC
          </button>
        ) : (
          <HoldButton data-cta="open" onDone={open} busy={busy} disabled={!n || tooMuch || Boolean(n?.stopTooFar) || Boolean(realBlock)} hint="Hold to open" label={busy ? 'Opening…' : n ? `${real ? 'Place real' : 'Open'} ${d.side} · risk ${usd(n.risk)}` : <span className="flex items-center gap-2" data-cta-waiting>{real ? 'Place real' : 'Open'} {d.side} · risk <span aria-hidden className="inline-block h-[15px] w-[58px] rounded-[5px]" style={{ background: 'var(--on-ink)', opacity: 0.28 }} /></span>} />
        )}
        <p className="mt-1.5 text-center text-[12.5px] num min-h-[18px]" style={{ color: 'var(--ink-3)' }}>
          {!n && !sent && !realBlock ? <span aria-hidden className="skel inline-block h-[12px] w-[230px] max-w-full align-middle" data-note-waiting /> : note}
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
    <button type="button" data-choice={k} aria-pressed={on} onClick={onClick} className="press flex-1 min-w-0 h-11 rounded-[13px] text-[15.5px] font-semibold num" style={on ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { background: 'var(--raised)', color: 'var(--ink)', boxShadow: 'inset 0 0 0 1px var(--line)' }}>
      {children}
    </button>
  )
}

/** A number to read first, in a sentence of plain words. */
const B = ({ children }: { children: ReactNode }) => (
  <b className="font-semibold" style={{ color: 'var(--ink)' }}>
    {children}
  </b>
)

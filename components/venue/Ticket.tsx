'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { liquidationPrice, TAKER_FEE, TOKEN_FUNDING, type Side } from '@/lib/practice/math'
import { BECAUSE, type Because } from '@/lib/practice/draft'
import { cleanCheck, RULE_TEXT } from '@/lib/graduation/rules'
import { pct, px, usd } from '@/lib/client/format'
import { useTrade } from '@/lib/client/hooks'
import { TokenIcon } from '@/components/kit'
import { cx } from '@/components/ui'
import { AgentLine as Underline } from '@/components/agent/AgentMarks'
import { Example, IcCheck, tell } from './bits'
import type { Level, Zone } from './Chart'
import type { AgentRead } from './lib'
import { asView } from './data'
import { useVenue } from './store'

/**
 * The trade as one sentence: "Long SOL with $100 at 5×, stop loss 2%." Tap a word to change it. The chart
 * answers (the liquidation line walks as leverage changes) and each change leaves the word as a small
 * ring and lands on your agent, which says what it saw. Everything it notices goes with the trade, so it
 * learns from it. On the real account the same sentence is held to your limits and placed on Pacifica.
 */

export type Draft = { side: Side; amount: number; lev: number; stopPct: number | null; targetPct: number | null }
export type DraftView = { levels: Level[]; zone: Zone | null }
type Word = 'side' | 'market' | 'amount' | 'lev' | 'stop' | 'target'
const WORD_KEYS: [keyof Draft, Word][] = [
  ['side', 'side'],
  ['amount', 'amount'],
  ['lev', 'lev'],
  ['stopPct', 'stop'],
  ['targetPct', 'target'],
]
const BECAUSE_LABEL: Record<Because, string> = { trend: 'Trend', level: 'Level', dip: 'Dip', pump: 'Pump', 'after-loss': 'After a loss', hunch: 'Hunch' }
const money = (n: number) => usd(n).replace('.00', '')

function levChoices(max: number, real: boolean): number[] {
  if (real) return [1, 2, 3].filter(x => x <= max)
  const all = [1, 2, 3, 5, 10, 20, 50].filter(x => x <= Math.max(1, max))
  if (max > 1 && !all.includes(max)) all.push(max)
  const pick = all.length > 5 ? all.filter(x => x !== 1) : all
  return pick.slice(-5)
}

export function Ticket({ read, onDraft }: { read: AgentRead | null; onDraft: (d: DraftView) => void }) {
  const v = useVenue()
  const market = v.market!
  const price = v.price
  const real = v.mode === 'real'
  const lim = v.real.limits
  const trade = useTrade()
  const maxLev = real ? Math.min(lim.maxLeverage, market.maxLeverage) : Math.max(1, market.maxLeverage)
  const balance = real ? (v.real.account?.available ?? 0) : v.practice.free
  const s = v.me?.agent.learned?.strategy ?? null
  const fresh = (side: Side): Draft => (real ? { side, amount: Math.min(20, lim.perTradeUsd), lev: Math.min(3, maxLev), stopPct: 0.02, targetPct: null } : { side, amount: 100, lev: Math.min(s?.leverage ?? 5, maxLev), stopPct: s?.stopPct ?? 0.02, targetPct: null })
  const [d, setD] = useState<Draft>(() => fresh('long'))
  const [active, setActive] = useState<Word | null>(null)
  const [because, setBecause] = useState<Because | null>(null)
  const [log, setLog] = useState<{ edits: { word: string; from: number | string | null; to: number | string | null }[]; nudges: { word: string; action: 'fix' | 'keep' }[] }>({ edits: [], nudges: [] })
  const [confirm, setConfirm] = useState<null | 'ask' | 'sending' | { fill: number | null; orderId: number | null }>(null)
  const [opening, setOpening] = useState(false)
  const peakLev = useRef(d.lev)
  const words = useRef<Partial<Record<Word | 'because', HTMLElement | null>>>({})
  useEffect(() => {
    setD(fresh(d.side))
    setActive(null)
    setConfirm(null)
    peakLev.current = real ? Math.min(3, maxLev) : Math.min(s?.leverage ?? 5, maxLev)
  }, [market.id, real]) // eslint-disable-line react-hooks/exhaustive-deps

  const n = useMemo(() => {
    if (price == null) return null
    const size = d.amount * d.lev
    const fee = size * TAKER_FEE
    const liq = liquidationPrice(price, d.side, d.lev, market.maxLeverage)
    const liqDist = Math.abs(price - liq) / price
    const stop = d.stopPct != null ? (d.side === 'long' ? price * (1 - d.stopPct) : price * (1 + d.stopPct)) : null
    const target = d.targetPct != null ? (d.side === 'long' ? price * (1 + d.targetPct) : price * (1 - d.targetPct)) : null
    const risk = d.stopPct != null ? Math.min(d.amount, size * d.stopPct + fee * 2) : d.amount
    const win = d.targetPct != null ? size * d.targetPct - fee * 2 : null
    const hourly = size * Math.abs(market.kind === 'perp' ? (market.funding ?? 0) : TOKEN_FUNDING)
    const stopTooFar = d.stopPct != null && d.stopPct >= liqDist * 0.95
    return { size, fee, liq, liqDist, stop, target, risk, win, hourly, stopTooFar }
  }, [price, d, market.maxLeverage, market.kind, market.funding])

  const levels: Level[] = useMemo(() => {
    if (!n) return []
    const out: Level[] = [{ price: n.liq, tone: 'liq', label: `Liquidation ${px(n.liq)} · ${pct(n.liqDist, { dp: 1 })} away` }]
    if (n.stop != null) out.push({ price: n.stop, tone: 'stop', label: `Stop ${px(n.stop)} · −${usd(n.risk)}` })
    if (n.target != null) out.push({ price: n.target, tone: 'target', label: `Take profit ${px(n.target)}` })
    return out
  }, [n])
  const zone: Zone | null = n && price != null ? (n.stop != null ? { from: price, to: n.stop, tone: 'risk' } : { from: price, to: n.liq, tone: 'liq' }) : null
  useEffect(() => onDraft({ levels, zone }), [levels, zone?.from, zone?.to]) // eslint-disable-line react-hooks/exhaustive-deps

  const sym = market.symbol
  const drop = d.side === 'long' ? 'drop' : 'rise'
  const fallWord = d.side === 'long' ? 'falls' : 'rises'

  // ---- your agent noticing, as you build: each note flies from the word you touched ----------------
  const noticeChange = (word: Word, from: unknown, to: unknown, next: Draft) => {
    if (price == null) return
    const el = words.current[word]
    if (word === 'side') v.note(to === 'long' ? `Long: you’re betting ${sym} rises. I’ll watch which side pays you.` : `Short: you’re betting ${sym} falls. I’ll watch which side pays you.`, el)
    if (word === 'lev' && typeof from === 'number' && typeof to === 'number') {
      const liq = liquidationPrice(price, next.side, to, market.maxLeverage)
      const dist = Math.abs(price - liq) / price
      if (to > from) {
        peakLev.current = Math.max(peakLev.current, to)
        v.note(`You tried ${to}×. Liquidation came up to ${px(liq)}, only ${pct(dist, { dp: 1 })} away.`, el)
      } else if (peakLev.current > to) v.note(`You went back to ${to}× after seeing the liquidation price. I noticed.`, el)
      else v.note(`${to}×. Liquidation moves out to ${px(liq)}, ${pct(dist, { dp: 1 })} away.`, el)
    }
    if (word === 'stop') {
      if (to == null) v.note('No stop on this one. I’ll watch how it goes.', el)
      else if (from == null) v.note(`A stop ${pct(to as number, { dp: 0 })} away, set before opening. I’ll do the same.`, el)
      else v.note(`Stop at ${pct(to as number, { dp: 0 })}: you’d lose about ${usd(Math.min(next.amount, next.amount * next.lev * (to as number)))} there.`, el)
    }
    if (word === 'amount' && typeof to === 'number') {
      const share = to / Math.max(1, v.practice.equity)
      v.note(real ? `${money(to)} of your ${usd(balance)}. Inside your $${lim.perTradeUsd} limit.` : share <= 0.06 ? `${money(to)} is ${pct(share, { dp: 0 })} of your balance. Small trades teach me fastest.` : share >= 0.25 ? `${money(to)} is ${pct(share, { dp: 0 })} of your balance. Big for one trade. Noted.` : `${money(to)}, ${pct(share, { dp: 0 })} of your balance. Noted.`, el)
    }
    if (word === 'target' && typeof to === 'number') v.note(next.stopPct ? `Take profit at ${pct(to, { dp: 0 })}, ${(to / next.stopPct).toFixed(1).replace('.0', '')}× your stop. I’ll remember your exits.` : `Take profit at ${pct(to, { dp: 0 })}. Noted.`, el)
    if (word === 'target' && to == null) v.note('No take profit: you’ll close it yourself. I’ll watch when you do.', el)
  }
  const set = (p: Partial<Draft>) => {
    const next = { ...d, ...p }
    const changed = WORD_KEYS.filter(([k]) => k in p && p[k] !== d[k]).map(([k, word]) => ({ word, from: d[k], to: p[k] ?? null }))
    if (changed.length) setLog(l => ({ ...l, edits: [...l.edits, ...changed].slice(-30) }))
    for (const c of changed) noticeChange(c.word, c.from, c.to, next)
    setD(next)
  }
  const pickBecause = (k: Because, el: HTMLElement) => {
    const next = because === k ? null : k
    setBecause(next)
    if (!next) return
    const lvl = d.side === 'long' ? (read?.support ?? read?.resistance) : (read?.resistance ?? read?.support)
    const lines: Record<Because, string> = {
      level: lvl ? `A level. ${sym} ${lvl.role === 'support' ? 'held' : 'turned down at'} ${px(lvl.price)} ${lvl.touches} times. I’ll look for levels like that with you.` : 'A level. I’ll look for levels like that with you.',
      trend: 'With the trend. I’ll check the 1-hour trend on every trade you take.',
      dip: 'Buying a dip. I’ll track how your dips do.',
      pump: 'After a pump. I’ll watch whether chasing moves pays you.',
      'after-loss': 'Right after a loss. I’ll note how these go for you.',
      hunch: 'A hunch. Fair. I’ll see how your hunches do.',
    }
    v.note(lines[next], el)
  }

  // Once it has learned you, the agent underlines the word your record disagrees with.
  const nudgeWord: Word | null = s && !real ? (d.lev > s.leverage ? 'lev' : d.stopPct == null ? 'stop' : null) : null

  const check = cleanCheck({ stopPct: d.stopPct, riskPct: d.amount / Math.max(1, v.practice.equity), leverage: d.lev, lastResult: null, sinceLastMin: null, sizeVsLast: null })
  const tooMuch = v.signedIn && d.amount + (n?.fee ?? 0) > balance + 1e-9
  const busy = trade.isPending || opening
  const perp = market.kind === 'perp'
  const underMin = real && perp && market.minOrder != null && d.amount * d.lev < market.minOrder

  const openPractice = async () => {
    if (!n || price == null) return
    try {
      setOpening(true)
      await v.ready()
      const out = await trade.mutateAsync({ action: 'open', market: market.id, side: d.side, margin: d.amount, leverage: d.lev, stop: n.stop, target: n.target, draft: { ...log, because } })
      v.setDebrief(null)
      v.tradeDone('open', asView(out.position as unknown as Record<string, unknown>))
      setLog({ edits: [], nudges: [] })
      setBecause(null)
      setActive(null)
    } catch (e) {
      tell(e instanceof Error ? e.message : 'Couldn’t open the trade.', 'error')
    } finally {
      setOpening(false)
    }
  }
  const placeReal = async () => {
    if (!n || price == null || d.stopPct == null) return
    if (confirm == null) {
      if (!v.real.key.bound) return v.open('approve')
      return setConfirm('ask')
    }
    setConfirm('sending')
    try {
      const out = await v.money.place({ market: market.id, side: d.side, marginUsd: d.amount, leverage: d.lev, stopPct: d.stopPct, targetPct: d.targetPct, log: { ...log, because }, price })
      setConfirm({ fill: out.fill, orderId: out.orderId })
      setLog({ edits: [], nudges: [] })
      setBecause(null)
      setTimeout(() => setConfirm(null), 2600)
    } catch (e) {
      setConfirm(null)
      tell(e instanceof Error ? e.message : 'The order didn’t go through.', 'error')
    }
  }

  // ---- the sentence ----------------------------------------------------------------------------------
  const word = (w: Word, children: ReactNode, label: string) => (
    <span key={w} className="relative inline-flex flex-col items-stretch align-baseline">
      <button
        type="button"
        ref={el => {
          words.current[w] = el
        }}
        data-word={w}
        aria-label={label}
        aria-expanded={active === w}
        onClick={() => (w === 'market' ? v.go('markets') : setActive(a => (a === w ? null : w)))}
        className={cx('rounded-[11px] px-2 h-[1.42em] leading-none transition-colors press inline-flex items-center gap-1.5 border', active === w ? 'bg-ink text-white border-ink' : 'bg-paper-2 border-transparent hover:border-line')}
      >
        {children}
      </button>
      {nudgeWord === w && active !== w && <Underline className="absolute left-2 right-2 -bottom-[9px]" />}
    </span>
  )

  const chips = (w: Word): ReactNode => {
    if (w === 'side')
      return (
        <div className="grid grid-cols-2 gap-2">
          {(['long', 'short'] as const).map(k => (
            <Choice key={k} on={d.side === k} onClick={() => set({ side: k })} big data-choice={k}>
              <span className="text-[16px] font-bold">{k === 'long' ? 'Long' : 'Short'}</span>
              <span className={cx('block text-[12px] font-medium', d.side === k ? 'text-white/70' : 'text-ink-3')}>{k === 'long' ? `you profit if ${sym} rises` : `you profit if ${sym} falls`}</span>
            </Choice>
          ))}
        </div>
      )
    if (w === 'amount') {
      const opts = real ? [10, 15, 20, 25].filter(x => x <= lim.perTradeUsd) : [25, 50, 100, 250]
      return (
        <div className="flex gap-2">
          {opts.map(x => (
            <Choice key={x} on={d.amount === x} onClick={() => set({ amount: x })} data-choice={`$${x}`}>
              <span className="num">${x}</span>
            </Choice>
          ))}
        </div>
      )
    }
    if (w === 'lev')
      return (
        <div className="flex gap-2">
          {levChoices(maxLev, real).map(x => (
            <Choice key={x} on={d.lev === x} onClick={() => set({ lev: x })} data-choice={`${x}x`}>
              <span className="num">{x}×</span>
            </Choice>
          ))}
        </div>
      )
    if (w === 'stop' || w === 'target') {
      const opts = w === 'stop' ? [0.01, 0.02, 0.03, 0.05].filter(x => !n || x < n.liqDist * 0.95) : [0.02, 0.04, 0.06, 0.1]
      const cur = w === 'stop' ? d.stopPct : d.targetPct
      return (
        <div className="flex gap-2">
          {opts.map(x => (
            <Choice key={x} on={cur === x} onClick={() => set(w === 'stop' ? { stopPct: x } : { targetPct: x })} data-choice={`${Math.round(x * 100)}%`}>
              <span className="num">{pct(x, { dp: 0 })}</span>
            </Choice>
          ))}
          {!(real && w === 'stop') && (
            <Choice on={cur == null} onClick={() => set(w === 'stop' ? { stopPct: null } : { targetPct: null })} data-choice="none">
              None
            </Choice>
          )}
        </div>
      )
    }
    return null
  }
  const consequence = (w: Word | null): string | null => {
    if (!n) return null
    if (w === 'side') return d.side === 'long' ? `Long: you make money if ${sym} goes up.` : `Short: you make money if ${sym} goes down.`
    if (w === 'amount') return real ? `Real USDC from your Pacifica account. Up to $${lim.perTradeUsd} a trade.` : 'What you put in. It’s the most this trade can lose.'
    if (w === 'lev') return `At ${d.lev}×, your ${money(d.amount)} trades like ${money(n.size)}. A ${pct(n.liqDist, { dp: 1 })} ${drop} takes all of it: liquidated at ${px(n.liq)}.`
    if (w === 'stop') return n.stop != null ? `If ${sym} ${fallWord} to ${px(n.stop)}, you lose about ${usd(n.risk)}, not your ${money(d.amount)}.` : `No stop loss: only liquidation would close a losing trade, at ${px(n.liq)}.`
    if (w === 'target') return n.target != null ? `At ${px(n.target)} it closes for you, with about ${usd(n.win ?? 0, { sign: true })}.` : 'No take profit: you close it yourself.'
    return null
  }

  const realBlock: { text: string; action?: { label: string; run: () => void } } | null = !real
    ? null
    : !perp
      ? { text: `Real money trades Pacifica perps. ${sym} is practice only.`, action: { label: 'Switch to practice', run: () => v.setMode('practice') } }
      : v.real.today.stopped
        ? { text: `Trading stopped for today at −$${lim.dailyLossUsd}. It opens again tomorrow.` }
        : null
  const needsFunds = real && !realBlock && balance + 1e-9 < d.amount

  const canOpen = price != null && n != null && d.amount >= 1 && !n.stopTooFar && !busy
  const cta = !v.signedIn ? 'Start with $1,000 practice USDC' : busy ? 'Opening…' : real ? `Place real order · risk ${usd(n?.risk ?? d.amount)}` : `Open ${d.side} · risk ${usd(n?.risk ?? d.amount)}`

  return (
    <div data-ticket className="grid gap-3">
      <div className="font-heading font-black tight text-[23px] lg:text-[28px] leading-[1.68] lg:leading-[1.62] text-ink -my-1.5">
        {word('side', d.side === 'long' ? 'Long' : 'Short', `Side: ${d.side}`)}{' '}
        {word(
          'market',
          <>
            <TokenIcon src={market.icon} symbol={sym} size={21} />
            {sym}
          </>,
          `Market: ${sym}`,
        )}{' '}
        <span className="text-ink-3">with</span> {word('amount', <span className="num">{money(d.amount)}</span>, `Amount: ${usd(d.amount)}`)} <span className="text-ink-3">at</span> {word('lev', <span className="num">{d.lev}×</span>, `Leverage: ${d.lev}×`)}
        <span className="text-ink-3">,</span>{' '}
        {word('stop', d.stopPct != null ? <span>stop loss <span className="num">{pct(d.stopPct, { dp: 0 })}</span></span> : 'no stop loss', d.stopPct != null ? `Stop loss: ${pct(d.stopPct, { dp: 0 })}` : 'No stop loss')}
        {d.targetPct != null && (
          <>
            <span className="text-ink-3">,</span> {word('target', <span>take profit <span className="num">{pct(d.targetPct, { dp: 0 })}</span></span>, `Take profit: ${pct(d.targetPct, { dp: 0 })}`)}
          </>
        )}
        <span className="text-ink-3">.</span>
      </div>

      <div className="min-h-[22px]">
        <AnimatePresence initial={false} mode="wait">
          {active && active !== 'market' ? (
            <motion.div key={active} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} className="grid gap-2.5">
              {chips(active)}
              <p className="text-[14px] text-ink-2 leading-snug num">{consequence(active)}</p>
            </motion.div>
          ) : (
            <motion.p key="line" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.16 }} className="text-[14px] text-ink-2 leading-snug num">
              {consequence(d.stopPct != null ? 'stop' : 'lev')}
            </motion.p>
          )}
        </AnimatePresence>
      </div>

      <div className={cx('items-center gap-1.5 overflow-x-auto no-scrollbar -mx-4 pl-4 pr-10 lg:mx-0 lg:px-0 lg:flex-wrap [mask-image:linear-gradient(to_right,#000_calc(100%-44px),transparent)] lg:[mask-image:none]', v.signedIn ? 'flex' : 'hidden lg:flex')} role="group" aria-label="Because">
        <span className="text-[13px] font-semibold text-ink-3 mr-0.5 shrink-0">Because</span>
        {BECAUSE.map(k => (
          <button key={k} type="button" data-because={k} aria-pressed={because === k} onClick={e => pickBecause(k, e.currentTarget)} className={cx('h-8 px-3 rounded-full text-[13.5px] font-semibold press transition-colors shrink-0', because === k ? 'bg-ink text-white' : 'bg-paper-2 text-ink hover:bg-[#EDEDEA]')}>
            {BECAUSE_LABEL[k]}
          </button>
        ))}
        {d.targetPct == null && (
          <button type="button" data-add-target onClick={() => setActive('target')} className="h-8 px-3 rounded-full border border-line text-[13.5px] font-semibold text-ink-2 hover:border-ink press shrink-0">
            + Take profit
          </button>
        )}
      </div>

      <div>
        <AnimatePresence mode="wait" initial={false}>
          {realBlock ? (
            <motion.div key="block" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="rounded-[16px] bg-paper-2 px-4 py-3.5 text-[14.5px] text-ink-2 leading-snug">
              {realBlock.text}
              {realBlock.action && (
                <button onClick={realBlock.action.run} className="block mt-2 font-semibold text-ink underline underline-offset-2">
                  {realBlock.action.label}
                </button>
              )}
            </motion.div>
          ) : confirm === 'ask' ? (
            <motion.div key="ask" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} onAnimationComplete={() => document.querySelector('[data-confirm]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })} className="rounded-[18px] bg-ink text-white p-4 scroll-mb-[96px] lg:scroll-mb-6" data-confirm>
              <div className="text-[14px] leading-snug">
                <span className="font-semibold">Real USDC on Pacifica.</span> <span className="text-white/70">Only what you put in is at risk, and you can lose it. Your stop at {n?.stop ? px(n.stop) : '—'} goes in with the order.</span>
              </div>
              <div className="grid grid-cols-[1fr_auto] gap-2 mt-3">
                <button onClick={placeReal} data-confirm-go className="h-12 rounded-[14px] bg-white text-ink text-[15.5px] font-semibold press num">
                  Confirm {d.side} · {money(d.amount)} at {d.lev}×
                </button>
                <button onClick={() => setConfirm(null)} className="h-12 px-4 rounded-[14px] border border-white/20 text-[15px] font-semibold press">
                  Back
                </button>
              </div>
            </motion.div>
          ) : confirm ? (
            <motion.div key="send" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="h-[54px] rounded-[16px] bg-ink text-white flex items-center justify-center gap-2.5 text-[15.5px] font-semibold">
              {confirm === 'sending' ? (
                <>
                  <span className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                  Sending to Pacifica…
                </>
              ) : (
                <>
                  <IcCheck size={17} />
                  <span className="num">Filled{confirm.fill != null ? ` at ${px(confirm.fill)}` : ''}</span>
                  {confirm.orderId != null && <span className="text-white/55 text-[13px] font-medium num">order {confirm.orderId}</span>}
                  {v.money.example && <Example dark />}
                </>
              )}
            </motion.div>
          ) : (
            <motion.button
              key="go"
              data-cta
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12 }}
              onClick={() => (!v.signedIn ? v.open('onboard') : needsFunds ? v.open('deposit') : real ? placeReal() : openPractice())}
              disabled={!v.signedIn ? false : needsFunds ? false : !canOpen || tooMuch || Boolean(underMin)}
              className="h-[54px] w-full rounded-[16px] bg-ink text-white text-[16.5px] font-semibold press hover:bg-[#26262A] disabled:opacity-40 num"
            >
              {needsFunds ? 'Add USDC' : cta}
            </motion.button>
          )}
        </AnimatePresence>

        <div className="mt-2.5 text-center text-[12.5px] leading-snug text-ink-3 num">
          {!v.signedIn ? (
            'Free, on live Pacifica prices. No wallet needed to practise.'
          ) : real ? (
            needsFunds ? (
              `Your Pacifica account has ${usd(balance)} free. Add USDC from your wallet to place this.`
            ) : underMin ? (
              `Pacifica’s smallest ${sym} order is $${market.minOrder}. Raise the amount or the leverage.`
            ) : (
              <>
                Up to ${lim.perTradeUsd} a trade · {lim.maxLeverage}× at most · a stop on every order · stops for the day at −${lim.dailyLossUsd}
              </>
            )
          ) : tooMuch ? (
            <span className="text-ink-2">That’s more than your {usd(balance)} free.</span>
          ) : n?.stopTooFar ? (
            <span className="text-ink-2">That stop is past the liquidation price. Bring it closer or lower the leverage.</span>
          ) : check.clean ? (
            v.path.ready ? (
              <>A clean trade · fee {usd(n?.fee ?? 0)}</>
            ) : (
              <>
                A clean trade: it counts toward real money · fee {usd(n?.fee ?? 0)}
              </>
            )
          ) : (
            <>Won’t count toward real money: {RULE_TEXT[check.broken[0]].replace(/^./, c => c.toLowerCase())}.</>
          )}
        </div>
      </div>
    </div>
  )
}

function Choice({ on, onClick, children, big = false, ...rest }: { on: boolean; onClick: () => void; children: ReactNode; big?: boolean; 'data-choice'?: string }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} {...rest} className={cx('flex-1 min-w-0 rounded-[14px] font-semibold press transition-colors text-center', big ? 'h-[62px] px-3' : 'h-11 px-2 text-[15.5px]', on ? 'bg-ink text-white' : 'bg-paper-2 text-ink hover:bg-[#EDEDEA]')}>
      {children}
    </button>
  )
}

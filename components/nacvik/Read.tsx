'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Finding } from '@/lib/agent/learn'
import { cx, Dot, Ex, Ring, SPRING, tone } from './bits'
import { useHx, type StepN } from './state'
import { Marks, ModeWord } from './Ready'

/**
 * Two doors on the first screen, and the read after connect. Someone new starts with lesson one and $10. Someone
 * who already trades brings their history: on connect the agent reads up to 2,000 of their past fills, prices
 * their edge and their leaks in dollars, and writes their strategy from them. Every number on the read is
 * theirs, counted as it arrives. Nothing is placed by connecting.
 */

export type Door = 'new' | 'pro'
const DOOR_KEY = 'nacvik.door'
const SEEN_KEY = 'nacvik.read.'

export function readDoor(): Door | null {
  try {
    const d = localStorage.getItem(DOOR_KEY)
    return d === 'new' || d === 'pro' ? d : null
  } catch {
    return null
  }
}

/** The door you chose, kept in this browser, so the read after connect knows what you came for. */
export function useDoor(): [Door, (d: Door) => void] {
  const [door, setDoor] = useState<Door>('new')
  useEffect(() => {
    const d = readDoor()
    if (d) setDoor(d)
  }, [])
  const choose = useCallback((d: Door) => {
    setDoor(d)
    try {
      localStorage.setItem(DOOR_KEY, d)
    } catch {
      // Private mode: the choice lasts the visit.
    }
  }, [])
  return [door, choose]
}

export function Doors({ door, onDoor, className = '' }: { door: Door; onDoor: (d: Door) => void; className?: string }) {
  return (
    <div role="tablist" aria-label="Where you start" className={cx('grid grid-cols-2 p-1 rounded-[16px]', className)} style={{ background: 'var(--panel)' }} data-doors>
      {(['new', 'pro'] as const).map(k => {
        const on = door === k
        return (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onDoor(k)}
            className="press h-11 lg:h-12 rounded-[12px] text-[15px] lg:text-[16px] font-semibold flex items-center justify-center gap-2"
            style={on ? { background: 'var(--paper)', boxShadow: 'inset 0 0 0 1px var(--line)', color: 'var(--ink)' } : { color: 'var(--ink-3)' }}
            data-door={k}
          >
            {k === 'new' ? <Dot size={7} style={{ opacity: on ? 1 : 0.45 }} /> : <Ring size={9} style={{ opacity: on ? 1 : 0.45 }} />}
            {k === 'new' ? 'I’m new to perps' : 'I already trade'}
          </button>
        )
      })}
    </div>
  )
}

/** What each door gets, in one line under the switch. */
export function DoorLine({ door, className = '' }: { door: Door; className?: string }) {
  return (
    <p className={cx('text-[14px] lg:text-[16px] leading-snug font-medium num', className)} style={{ color: 'var(--ink-2)' }} data-door-line>
      {door === 'new' ? (
        <>
          <b className="strong" style={{ color: 'var(--ink)' }}>Start with $10.</b> On $10, your limits keep a trade’s worst case to $0.20.
        </>
      ) : (
        <>
          <b className="strong" style={{ color: 'var(--ink)' }}>Bring your history.</b> It reads up to 2,000 of your past fills and writes your strategy from them.
        </>
      )}
    </p>
  )
}

type Row = { title: string; usd: number; trades: number }

/** Dollars for a read: whole dollars from $100 up, with separators; cents below, where they matter. */
export const money = (n: number) => {
  const a = Math.abs(n)
  const sign = n > 0.005 ? '+' : n < -0.005 ? '−' : ''
  return a >= 100 ? `${sign}$${Math.round(a).toLocaleString('en-US')}` : `${sign}$${a.toFixed(2)}`
}

/** One finding as a row: what it is, then what it made or cost, with how many trades under the dollars. */
function FindingRow({ r, big }: { r: Row; big?: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 py-2" style={{ borderTop: '1px solid var(--line)' }} data-read-row>
      <span className={cx('min-w-0 font-semibold leading-snug', big ? 'text-[16px] lg:text-[17px]' : 'text-[14.5px]')}>{r.title}</span>
      <span className="text-right shrink-0">
        <span className={cx('block num strong leading-snug', big ? 'text-[16px] lg:text-[17px]' : 'text-[14.5px]')} style={{ color: tone(r.usd) }}>
          {money(r.usd)}
        </span>
        <span className="block num text-[12px] font-medium" style={{ color: 'var(--ink-3)' }}>
          {r.trades} {r.trades === 1 ? 'trade' : 'trades'}
        </span>
      </span>
    </div>
  )
}

/** The read, laid out: one sentence, the edge, the leaks, the net. Shared by the example and the real one. */
function ReadBody({ sentence, edge, leaks, net, trades, big = false }: { sentence: string | null; edge: Row[]; leaks: Row[]; net: number; trades: number; big?: boolean }) {
  return (
    <>
      {sentence && (
        <p className={cx('sent leading-[1.2] [text-wrap:balance]', big ? 'text-[24px] lg:text-[30px] mt-3' : 'text-[19px] lg:text-[23px] mt-2')} data-read-sentence>
          {sentence}
        </p>
      )}
      {edge.length > 0 && (
        <div className={big ? 'mt-5' : 'mt-3.5'} data-read-edge>
          <div className="text-[12.5px] lg:text-[13px] font-semibold pb-1.5" style={{ color: 'var(--ink-3)' }}>
            Your edge · what pays you
          </div>
          {edge.map(r => (
            <FindingRow key={r.title} r={r} big={big} />
          ))}
        </div>
      )}
      {leaks.length > 0 && (
        <div className={big ? 'mt-4' : 'mt-3'} data-read-leaks>
          <div className="text-[12.5px] lg:text-[13px] font-semibold pb-1.5" style={{ color: 'var(--ink-3)' }}>
            Your leaks · what they cost you · never copied
          </div>
          {leaks.map(r => (
            <FindingRow key={r.title} r={r} big={big} />
          ))}
        </div>
      )}
      <div className={cx('flex items-baseline justify-between gap-3 pt-2.5 mt-1', big ? 'text-[16px]' : 'text-[14.5px]')} style={{ borderTop: '1.5px solid var(--ink)' }} data-read-net>
        <span className="strong">
          All {trades} {trades === 1 ? 'trade' : 'trades'}
        </span>
        <span className="num strong" style={{ color: tone(net) }}>
          {money(net)}
        </span>
      </div>
    </>
  )
}

/** The second door, before connecting: what the read looks like, on example numbers. */
export function ProExample({ className = '' }: { className?: string }) {
  const edge: Row[] = [
    { title: 'You win with the trend', usd: 3412, trades: 86 },
    { title: 'Good entries at levels that held', usd: 1180, trades: 41 },
  ]
  const leaks: Row[] = [
    { title: 'Jumping back in after a loss', usd: -2140, trades: 41 },
    { title: 'Moving your stop further away', usd: -964, trades: 23 },
  ]
  return (
    <div className={cx('min-w-0', className)} data-pro-example>
      <div className="flex items-center justify-between gap-3 h-9">
        <span className="text-[14px] lg:text-[16px] font-semibold flex items-center gap-2 min-w-0">
          <Ring size={10} />
          <span className="whitespace-nowrap">What 1,240 fills say</span>
        </span>
        <Ex />
      </div>
      <ReadBody sentence="You make your money with the trend and give part of it back right after a loss." edge={edge} leaks={leaks} net={1912} trades={384} />
      <div className="mt-3.5 flex items-center gap-3 flex-wrap" data-pro-example-line>
        <Marks r={{ you: 5, calls: 0, yes: 0 }} size="sm" />
        <span className="text-[13.5px] font-semibold">Strategy written. Its calls start now. No money.</span>
      </div>
    </div>
  )
}

const top = (fs: Finding[], sign: 1 | -1): Row[] =>
  fs
    .filter(f => f.impact * sign > 0.005)
    .sort((a, b) => b.impact * sign - a.impact * sign)
    .slice(0, 3)
    .map(f => ({ title: f.title, usd: f.impact, trades: f.trades.length }))

const monthOf = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })

/**
 * After connect, once per wallet: the read. While the fills arrive it counts them, honestly, and the first five
 * marks land as your closed trades are found. Then one sentence about your money, your edge and your leaks in
 * dollars, the net, and the step it reached. Someone new with no history goes straight to the desk.
 */
export function ReadLive() {
  const h = useHx()
  const { v } = h
  const wallet = v.wallet
  const hist = v.me?.history ?? null
  const [shown, setShown] = useState<boolean | null>(null)
  const [closed, setClosed] = useState(false)
  // Decided once, when the first answer about your history arrives: show the read, or don't.
  useEffect(() => {
    if (shown != null || !wallet || !hist) return
    let seen = false
    try {
      seen = localStorage.getItem(SEEN_KEY + wallet) === '1'
    } catch {
      seen = false
    }
    const reading = hist.importing || hist.running
    const show = !seen && (reading || hist.trades > 0 || readDoor() === 'pro')
    setShown(show)
    if (show) {
      try {
        localStorage.setItem(SEEN_KEY + wallet, '1')
      } catch {
        // Private mode: it may show again next visit.
      }
    }
  }, [shown, wallet, hist])
  return <AnimatePresence>{shown && !closed && <ReadReal key="read" onClose={() => setClosed(true)} />}</AnimatePresence>
}

function ReadReal({ onClose }: { onClose: () => void }) {
  const h = useHx()
  const { v } = h
  const hist = v.me?.history ?? null
  const learned = v.me?.agent.learned ?? null
  const reading = Boolean(hist && (hist.importing || hist.running))
  const trades = learned?.trades ?? hist?.trades ?? 0
  const strategy = learned?.strategy ?? null
  const edge = useMemo(() => top(learned?.best ?? [], 1), [learned?.best])
  const leaks = useMemo(() => top(learned?.mistakes ?? [], -1), [learned?.mistakes])
  const sentence = strategy?.headline ?? sentenceOf(edge, leaks)
  const r = h.ready
  return (
    <ReadView
      reading={reading}
      fills={hist?.fills ?? 0}
      trades={trades}
      markets={hist?.markets ?? 0}
      first={hist?.first ?? null}
      sentence={sentence}
      edge={edge}
      leaks={leaks}
      net={learned?.pnl ?? 0}
      written={Boolean(strategy)}
      need={Math.max(0, h.gates?.need ?? learned?.needed ?? 5)}
      marks={r}
      step={r.step}
      onClose={onClose}
    />
  )
}

/** A sentence when Claude hasn't written one: the best finding and the costliest leak, in dollars. */
function sentenceOf(edge: Row[], leaks: Row[]): string | null {
  if (edge[0] && leaks[0]) return `${edge[0].title}. ${leaks[0].title} has cost you ${money(-leaks[0].usd).slice(1)}.`
  if (edge[0]) return `${edge[0].title}.`
  if (leaks[0]) return `${leaks[0].title}: ${money(leaks[0].usd)}.`
  return null
}

const EX_EDGE: Row[] = [
  { title: 'You win with the trend', usd: 3412, trades: 86 },
  { title: 'Good entries at levels that held', usd: 1180, trades: 41 },
  { title: 'SOL is your market', usd: 902, trades: 64 },
]
const EX_LEAKS: Row[] = [
  { title: 'Jumping back in after a loss', usd: -2140, trades: 41 },
  { title: 'Moving your stop further away', usd: -964, trades: 23 },
]
const EX_FILLS = 1240
const EX_MS = 6400

/**
 * The read as an EXAMPLE, behind ?demo=read: a trader with 1,240 fills connects. The count climbs the way a real
 * read arrives (a page at a time), the five marks land as closed trades are found, then the read. Nobody's
 * record, and labelled.
 */
export function ReadExample() {
  const [closed, setClosed] = useState(false)
  const [ms, setMs] = useState(0)
  useEffect(() => {
    let raf = 0
    const t0 = performance.now()
    const tick = () => {
      const e = performance.now() - t0
      setMs(e)
      if (e < EX_MS + 200) raf = requestAnimationFrame(tick)
    }
    const start = setTimeout(() => (raf = requestAnimationFrame(tick)), 500)
    return () => {
      clearTimeout(start)
      cancelAnimationFrame(raf)
    }
  }, [])
  const k = Math.min(1, ms / EX_MS)
  // Pages of 100 arrive about a second apart: the count steps, it doesn't spin.
  const fills = k >= 1 ? EX_FILLS : Math.min(EX_FILLS, Math.floor((k * 13) ** 1.02) * 100)
  const reading = k < 1
  const you = Math.min(5, Math.floor(k * 6.2))
  return (
    <AnimatePresence>
      {!closed && (
        <ReadView
          key="read-ex"
          example
          reading={reading}
          fills={fills}
          trades={reading ? Math.round(fills * 0.31) : 384}
          markets={7}
          first={Math.floor(Date.UTC(2026, 2, 3) / 1000)}
          sentence={reading ? null : 'You make your money with the trend and give part of it back right after a loss.'}
          edge={reading ? [] : EX_EDGE}
          leaks={reading ? [] : EX_LEAKS}
          net={1912}
          written={!reading}
          need={0}
          marks={{ you, calls: 0, yes: 0 }}
          step={reading ? 0 : 1}
          onClose={() => setClosed(true)}
        />
      )}
    </AnimatePresence>
  )
}

type ViewProps = {
  reading: boolean
  fills: number
  trades: number
  markets: number
  first: number | null
  sentence: string | null
  edge: Row[]
  leaks: Row[]
  net: number
  written: boolean
  need: number
  marks: { you: number; calls: number; yes: number }
  step: StepN
  example?: boolean
  onClose: () => void
}

function ReadView({ reading, fills, trades, markets, first, sentence, edge, leaks, net, written, need, marks, step, example = false, onClose }: ViewProps) {
  const none = !reading && trades === 0
  return (
    <motion.div initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', stiffness: 210, damping: 28 }} className="fixed inset-0 z-[66] overflow-y-auto no-sb" style={{ background: 'var(--paper)', color: 'var(--ink)' }} role="dialog" aria-modal aria-label="Your read" data-read data-reading={reading ? '1' : undefined}>
      <div className="mx-auto max-w-[1180px] px-5 lg:px-10 pt-7 pb-[calc(110px+env(safe-area-inset-bottom))] lg:pt-14 lg:pb-8 grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] gap-6 lg:gap-14 lg:items-start">
        <div className="min-w-0">
          <div className="text-[13px] lg:text-[14px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
            <Ring size={10} live={reading} /> {reading ? 'Your agent is reading your history' : none ? 'Your agent looked for your history' : 'Your agent read your history'}
            {example && <Ex />}
          </div>
          <div className="wide num text-[56px] lg:text-[88px] leading-[0.98] mt-2" data-read-fills>
            {fills.toLocaleString('en-US')}
          </div>
          <h1 className="sent text-[22px] lg:text-[28px] leading-[1.2] mt-1.5 [text-wrap:balance]">
            {reading
              ? `${fills === 1 ? 'fill' : 'fills'} read so far, newest first.`
              : none
                ? 'No closed trades on this wallet yet.'
                : `${fills === 1 ? 'fill' : 'fills'} read: ${trades} ${trades === 1 ? 'trade' : 'trades'}${markets ? ` in ${markets} ${markets === 1 ? 'market' : 'markets'}` : ''}${first ? `, back to ${monthOf(first)}` : ''}.`}
          </h1>
          <p className="text-[15px] lg:text-[17px] leading-snug mt-2 font-medium" style={{ color: 'var(--ink-2)' }}>
            {reading
              ? 'Up to 2,000, a page at a time. It can take a minute, and it carries on if you go to the desk.'
              : none
                ? 'History from other exchanges isn’t read yet. Your agent learns from your first close here.'
                : 'Read only. Nothing was placed.'}
          </p>
          <div className="mt-6 lg:mt-8 rounded-[20px] px-4 py-3.5" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-read-ready>
            <div className="flex items-center justify-between gap-x-3 gap-y-3 flex-wrap">
              <span className="flex items-center gap-2.5 strong text-[16px]">
                <Ring size={12} />
                <ModeWord step={step} />
              </span>
              <Marks r={marks} size="md" />
            </div>
            <p className="text-[14px] lg:text-[15px] font-semibold mt-2" data-read-step>
              {written ? 'Strategy written. Its calls start now. No money.' : reading ? 'Your closed trades land here as they’re found.' : `${need} more ${need === 1 ? 'trade' : 'trades'}, then it writes your strategy.`}
            </p>
          </div>
        </div>
        <div className="min-w-0">
          {reading && !edge.length && !leaks.length ? (
            <div aria-hidden data-read-wait>
              <span className="skel block h-[24px] w-[88%]" />
              <span className="skel block h-[24px] w-[64%] mt-2" />
              <span className="skel block h-[14px] w-[40%] mt-6" />
              <span className="skel block h-[40px] w-full mt-2" />
              <span className="skel block h-[40px] w-full mt-1.5" />
              <span className="skel block h-[14px] w-[48%] mt-5" />
              <span className="skel block h-[40px] w-full mt-2" />
            </div>
          ) : !none ? (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
              <ReadBody sentence={sentence} edge={edge} leaks={leaks} net={net} trades={trades} big />
            </motion.div>
          ) : null}
        </div>
      </div>
      <div className="fixed lg:static bottom-0 inset-x-0 px-5 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] lg:pt-0 lg:mx-auto lg:max-w-[1180px] lg:px-10 lg:pb-14 bg-[linear-gradient(to_top,var(--paper)_80%,transparent)] lg:bg-none">
        <motion.button whileTap={{ scale: 0.97 }} transition={SPRING} type="button" onClick={onClose} className="press w-full lg:w-auto lg:min-w-[360px] h-[56px] px-6 rounded-[18px] text-[17px] font-semibold flex items-center justify-center gap-2.5" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-read-go>
          {written ? (
            <>
              Trade. It calls beside you <Ring size={11} color="var(--on-ink)" />
            </>
          ) : reading ? (
            'Go to the desk'
          ) : (
            'Make your first trade'
          )}
        </motion.button>
      </div>
    </motion.div>
  )
}

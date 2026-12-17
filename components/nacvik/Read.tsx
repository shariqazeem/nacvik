'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useMemo, useState } from 'react'
import type { Finding } from '@/lib/agent/learn'
import { cx, Ex, SPRING } from './bits'
import { useHx } from './state'
import { Its, Lab } from './desk/kit'
import { Findings, FirstRules, ItsWords, money, Reading, ResultBlock, type Find, type FirstRule, type ReadStage, type TradeResult } from './Reveal'

export { money }

/**
 * Two doors on the first screen, and the read after connect (17 Dec, the clean round: the same three stages as Read
 * your trades). Someone who already trades brings their history: on connect the agent reads up to 2,000 of their
 * past fills, counting them in, then draws the result after fees trade by trade, what pays, what costs, and the
 * rules it starts from. Every number is theirs. Nothing is placed by connecting.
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

const finds = (fs: Finding[], sign: 1 | -1): Find[] =>
  fs
    .filter(f => f.impact * sign > 0.005)
    .sort((a, b) => b.impact * sign - a.impact * sign)
    .slice(0, 2)
    .map(f => ({ title: f.title, detail: f.detail, impact: f.impact, trades: f.trades }))

/** Pacifica's fill times are in milliseconds, our own records in seconds: read either. */
const monthOf = (t: number) => new Date(t < 1e12 ? t * 1000 : t).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })

/** After connect, once per wallet: the read. Someone new with no history goes straight to the desk. */
export function ReadLive() {
  const h = useHx()
  const { v } = h
  const wallet = v.wallet
  const hist = v.me?.history ?? null
  const [shown, setShown] = useState<boolean | null>(null)
  const [closed, setClosed] = useState(false)
  // Decided once, when the first answer about your history arrives: show the read, or don't.
  useEffect(() => {
    // The first-visit sheet goes first: the read waits until it is closed, so its count and line play where they're seen.
    if (shown != null || !wallet || !hist || v.sheet === 'onboard') return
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
  }, [shown, wallet, hist, v.sheet])
  return <AnimatePresence>{shown && !closed && <ReadReal key="read" onClose={() => setClosed(true)} />}</AnimatePresence>
}

function ReadReal({ onClose }: { onClose: () => void }) {
  const h = useHx()
  const { v } = h
  const hist = v.me?.history ?? null
  const learned = v.me?.agent.learned ?? null
  const reading = Boolean(hist && (hist.importing || hist.running))
  const trades = learned?.trades ?? hist?.trades ?? 0
  const closed = v.me?.you.closed
  // The line is drawn only when it is every trade the result counts (the page carries the newest 100).
  const results = useMemo<TradeResult[]>(() => {
    const rs = (closed ?? []).filter(p => p.pnl != null).map(p => ({ id: p.id, symbol: p.symbol, pnl: p.pnl as number, at: (p.closed_at ?? 0) * 1000 }))
    return rs.length === trades ? rs.sort((a, b) => a.at - b.at || a.id - b.id) : []
  }, [closed, trades])
  const best = useMemo(() => finds(learned?.best ?? [], 1), [learned?.best])
  const mistakes = useMemo(() => finds(learned?.mistakes ?? [], -1), [learned?.mistakes])
  return (
    <ReadView
      reading={reading}
      fills={hist?.fills ?? 0}
      trades={trades}
      wins={learned?.wins ?? results.filter(r => r.pnl > 0).length}
      markets={hist?.markets ?? 0}
      first={hist?.first ?? null}
      sentence={learned?.strategy?.headline ?? null}
      best={best}
      mistakes={mistakes}
      results={results}
      rules={(learned?.strategy?.lines ?? []).slice(0, 4)}
      net={learned?.pnl ?? 0}
      need={Math.max(0, h.readiness?.need ?? learned?.needed ?? 5)}
      onAgent={() => {
        onClose()
        h.go('agent')
      }}
      onClose={onClose}
    />
  )
}

const EX_BEST: Find[] = [
  { title: 'You win with the trend', impact: 3412, trades: Array.from({ length: 86 }, (_, i) => -1 - i) },
  { title: 'SOL is your market', impact: 902, trades: Array.from({ length: 64 }, (_, i) => -100 - i) },
]
const EX_COSTS: Find[] = [
  { title: 'Back in after a loss', impact: -2140, trades: Array.from({ length: 41 }, (_, i) => -200 - i) },
  { title: 'Moving your stop further away', impact: -964, trades: Array.from({ length: 23 }, (_, i) => -300 - i) },
]
const EX_RULES: FirstRule[] = [
  { key: 'ex-wait', text: 'After a loss, wait an hour', impact: -2140 },
  { key: 'ex-stop', text: 'Leave the stop where you set it', impact: -964 },
  { key: 'ex-trend', text: 'With the 1-hour trend', impact: 3412 },
]
const EX_FILLS = 1240
const EX_MS = 6400

/**
 * The read as an EXAMPLE, behind ?demo=read: a trader with 1,240 fills connects. The count climbs the way a real read
 * arrives (a page at a time), then the read. Nobody's record, and labelled.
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
  return (
    <AnimatePresence>
      {!closed && (
        <ReadView
          key="read-ex"
          stage={k < 0.62 ? 'fills' : k < 0.85 ? 'orders' : 'trades'}
          example
          reading={reading}
          fills={fills}
          trades={384}
          wins={151}
          markets={7}
          first={Math.floor(Date.UTC(2026, 2, 3) / 1000)}
          sentence="You make your money with the trend and give part of it back right after a loss."
          best={EX_BEST}
          mistakes={EX_COSTS}
          results={[]}
          rules={EX_RULES}
          net={1912}
          need={0}
          onAgent={() => setClosed(true)}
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
  wins: number
  markets: number
  first: number | null
  sentence: string | null
  best: Find[]
  mistakes: Find[]
  results: TradeResult[]
  rules: FirstRule[]
  net: number
  need: number
  example?: boolean
  stage?: ReadStage
  onAgent: () => void
  onClose: () => void
}

function ReadView({ reading, fills, trades, wins, markets, first, sentence, best, mistakes, results, rules, net, need, example = false, stage, onAgent, onClose }: ViewProps) {
  const none = !reading && trades === 0
  const narrow = reading || none
  const [drawn, setDrawn] = useState(false)
  const [ringed, setRinged] = useState<number[]>([])
  useEffect(() => {
    if (!reading && !results.length) setDrawn(true)
  }, [reading, results.length])
  useEffect(() => {
    if (!drawn || !mistakes.length) return
    const id = window.setTimeout(() => setRinged(mistakes[0].trades), Math.min(2, best.length) * 95 + 320)
    return () => window.clearTimeout(id)
  }, [drawn]) // eslint-disable-line react-hooks/exhaustive-deps
  const head = (
    <Lab className="flex items-center gap-2 flex-wrap" style={{ letterSpacing: 0, textTransform: 'none', fontSize: 13 }}>
      <Its />
      <span style={{ color: 'var(--ink)' }}>Your history</span>
      <span>
        · {trades === 1 ? '1 trade' : `${trades} trades`}
        {markets ? ` · ${markets === 1 ? '1 market' : `${markets} markets`}` : ''}
        {first ? ` · since ${monthOf(first)}` : ''}
      </span>
      {example && <Ex />}
    </Lab>
  )
  return (
    <motion.div initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', stiffness: 210, damping: 28 }} className="fixed inset-0 z-[66] overflow-y-auto no-sb" style={{ background: 'var(--paper)', color: 'var(--ink)' }} role="dialog" aria-modal aria-label="Your read" data-read data-reading={reading ? '1' : undefined}>
      <div className="mx-auto max-w-[1180px] px-5 lg:px-10 pt-8 pb-[calc(110px+env(safe-area-inset-bottom))] lg:pt-20 lg:pb-8">
        {reading ? (
          <div className="max-w-[620px] mx-auto">
            <Reading who={example ? 'an example' : 'your history'} fills={fills} stage={stage ?? (trades ? 'trades' : 'fills')} wait={null} />
          </div>
        ) : none ? (
          <div className="max-w-[620px] mx-auto">
            {head}
            <div className="mt-3 k-loud xl">0</div>
            <p className="text-[17px] font-semibold mt-2">No closed trade yet.</p>
            <p className="k-small mt-1">Your agent learns from your first close here.</p>
          </div>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] gap-6 lg:gap-14 lg:items-start">
            <div className="min-w-0">
              {head}
              <div className="mt-3">
                <ResultBlock net={net} results={results} wins={wins} ringed={ringed} onDrawn={() => setDrawn(true)} />
              </div>
            </div>
            <div className="min-w-0 lg:pt-8">
              <Findings best={best} mistakes={mistakes} landed={drawn} />
              {drawn && (
                <>
                  <FirstRules rules={rules} needed={need} k0={Math.min(2, best.length) + Math.min(2, mistakes.length)} />
                  <ItsWords sentence={sentence} />
                  <p className="k-small mt-4">Past trades, not a promise. You can lose what you put in.</p>
                </>
              )}
            </div>
          </div>
        )}
      </div>
      <div className={cx('fixed lg:static bottom-0 inset-x-0 px-5 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] lg:pt-0 lg:mx-auto lg:pb-14 bg-[linear-gradient(to_top,var(--paper)_80%,transparent)] lg:bg-none', narrow ? 'lg:max-w-[620px] lg:px-0' : 'lg:max-w-[1180px] lg:px-10')}>
        <motion.button whileTap={{ scale: 0.97 }} transition={SPRING} type="button" onClick={trades > 0 && !reading ? onAgent : onClose} className="k-btn w-full lg:w-auto lg:min-w-[360px]" style={{ height: 52, fontSize: 16 }} data-read-go>
          {reading ? 'Look around while it reads' : trades > 0 ? 'Your agent' : 'Make your first trade'}
        </motion.button>
      </div>
    </motion.div>
  )
}

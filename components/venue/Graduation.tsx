'use client'

import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useState } from 'react'
import { usd } from '@/lib/client/format'
import { cx } from '@/components/ui'
import { useSignIn } from '@/components/wallet/Wallet'
import { Example, Road } from './bits'
import { useVenue } from './store'

/**
 * The moment real money opens. A token's curve fills, touches its line, and the token moves to a real
 * pool; here your fifth clean trade carries the dot to the line, the line opens and ink floods the page,
 * and what settles is your real account on Solana mainnet, with the five trades that opened it under it.
 * About 2.5 seconds, a tap skips it, and it plays once. No score and no reward: an account opening.
 *
 * Phases: 0 the closing trade · 1 the dot travels to the line · 2 the line opens · 3 the account settles.
 */
export function Graduation() {
  const v = useVenue()
  return <AnimatePresence>{v.graduating && <Moment key="grad" />}</AnimatePresence>
}

const ROAD_TOP = 150
const ROAD_H = 190
const LINE = ROAD_TOP + 24
const CARD_TOP = 64
const CARD_H = 212

function Moment() {
  const v = useVenue()
  const signIn = useSignIn()
  const [phase, setPhase] = useState(0)
  const [vp, setVp] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const read = () => setVp({ w: window.innerWidth, h: window.innerHeight })
    read()
    window.addEventListener('resize', read)
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const t = still ? [setTimeout(() => setPhase(3), 50)] : [setTimeout(() => setPhase(1), 250), setTimeout(() => setPhase(2), 1150), setTimeout(() => setPhase(3), 2350)]
    return () => (window.removeEventListener('resize', read), t.forEach(clearTimeout))
  }, [])
  if (!vp) return null
  const col = Math.min(vp.w, 480)
  const side = (vp.w - col) / 2
  const clip = phase < 2 ? `inset(${LINE - 1}px ${side + 20}px ${vp.h - LINE - 1}px ${side + 20}px round 1px)` : phase === 2 ? 'inset(0px 0px 0px 0px round 0px)' : `inset(${CARD_TOP}px ${side + 16}px ${Math.max(0, vp.h - CARD_TOP - CARD_H)}px ${side + 16}px round 26px)`
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  const fifth = v.graduating && v.graduating !== 'replay' ? v.graduating : null
  const trades = v.path.recent.filter(s => s.clean).slice(0, 5)
  const guest = v.guest || !v.real.wallet
  const lim = v.real.limits
  const done = (fund: boolean) => {
    v.endGraduation()
    if (!fund) return
    if (guest) return signIn.open()
    v.setMode('real')
    v.go('account')
    if (v.realOpen) setTimeout(() => v.open('deposit'), 450)
  }

  return (
    <motion.div className="fixed inset-0 z-[90] bg-white overflow-hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }} data-graduation={phase} onClick={() => phase < 3 && setPhase(3)}>
      <div className="absolute inset-y-0" style={{ left: side, width: col }}>
        {/* paper: the closing trade, and the dot's last step to the line */}
        <motion.div animate={{ opacity: phase >= 3 ? 0 : 1 }} transition={{ duration: 0.2 }} className="absolute inset-x-5 top-[52px]">
          <div className="flex items-baseline justify-between text-[13.5px] font-semibold text-ink-2 num">
            <span>{fifth ? `${fifth.side === 'long' ? 'Long' : 'Short'} ${fifth.symbol} ${fifth.leverage}× · closed` : 'Your fifth clean trade'}</span>
            {fifth?.pnl != null && <span className={fifth.pnl > 0.004 ? 'text-up' : fifth.pnl < -0.004 ? 'text-down' : 'text-ink'}>{usd(fifth.pnl, { sign: true })}</span>}
          </div>
          <h1 className="font-heading font-black tight text-[32px] leading-[1] mt-2.5">Clean.</h1>
        </motion.div>
        <motion.div animate={{ opacity: phase >= 3 ? 0 : 1 }} transition={{ duration: 0.2 }} className="absolute inset-x-5" style={{ top: ROAD_TOP }}>
          <Road clean={phase >= 1 ? 5 : 4} height={ROAD_H} />
          <p className="mt-3 text-[12.5px] text-ink-3">Five clean practice trades. Profit didn’t count either way.</p>
        </motion.div>

        {/* paper, after: the limits, and the five trades that opened it */}
        {phase >= 3 && (
          <div className="absolute inset-x-5 bottom-0 overflow-y-auto pb-[calc(18px+env(safe-area-inset-bottom))]" style={{ top: CARD_TOP + CARD_H + 18 }} onClick={e => e.stopPropagation()}>
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.35 }} className="grid grid-cols-4 gap-2 text-[11.5px] text-ink-3 leading-tight">
              {[
                [`$${lim.perTradeUsd}`, 'a trade'],
                [`${lim.maxLeverage}×`, 'at most'],
                ['A stop', 'on every order'],
                [`−$${lim.dailyLossUsd}`, 'stops the day'],
              ].map(([a, b]) => (
                <div key={b}>
                  <div className="num text-ink text-[16px] font-bold leading-tight">{a}</div>
                  {b}
                </div>
              ))}
            </motion.div>
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.5 }} className="mt-5 text-[12.5px] font-semibold text-ink-3">
              Opened {date} by these trades
            </motion.div>
            <div className="mt-0.5 divide-y divide-line">
              {trades.map((r, i) => (
                <motion.div key={r.id} initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.55 + i * 0.09, duration: 0.3 }} className="flex items-center gap-3 py-[9px] text-[14px]">
                  <span className="num w-3.5 text-ink-3 font-semibold">{trades.length - i}</span>
                  <span className="font-semibold flex-1 truncate">
                    {r.label} <span className="font-normal text-ink-3">· stop set · clean</span>
                  </span>
                  <span className={cx('num text-[13.5px] font-semibold', r.pnl > 0.004 ? 'text-up' : r.pnl < -0.004 ? 'text-down' : 'text-ink')}>{usd(r.pnl, { sign: true })}</span>
                </motion.div>
              ))}
            </div>
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1.05 }} className="mt-5 grid gap-1">
              <button onClick={() => done(true)} data-grad-fund className="h-[54px] rounded-[16px] bg-ink text-white text-[16.5px] font-semibold press">
                {guest ? 'Connect wallet' : 'Add USDC'}
              </button>
              <button onClick={() => done(false)} data-grad-later className="h-11 text-[15px] font-semibold text-ink-2 press">
                Keep practising
              </button>
              {!guest && <p className="text-[12px] text-ink-3 text-center leading-snug">Real USDC. Only what you put in is at risk, and you can lose it.</p>}
            </motion.div>
          </div>
        )}
      </div>

      {/* ink: the line opens, floods the page, then settles as your real account */}
      <motion.div className="absolute inset-0 bg-ink text-white" initial={false} animate={{ clipPath: clip, opacity: phase >= 1 ? 1 : 0 }} transition={{ clipPath: phase === 2 ? { duration: 0.6, ease: [0.7, 0, 0.2, 1] } : { type: 'spring', stiffness: 190, damping: 25 }, opacity: { duration: 0.01, delay: phase === 1 ? 0.85 : 0 } }}>
        <div className="absolute inset-y-0" style={{ left: side, width: col }}>
          <motion.div animate={{ opacity: phase === 2 ? 1 : 0 }} transition={{ duration: 0.25 }} className="absolute inset-x-5" style={{ top: ROAD_TOP }}>
            <Road clean={5} height={ROAD_H} dark />
          </motion.div>
          <motion.div animate={{ opacity: phase === 2 ? 1 : 0, y: phase === 2 ? 0 : -8 }} transition={{ duration: 0.3, delay: phase === 2 ? 0.3 : 0 }} className="absolute inset-x-5 top-[52px]">
            <div className="text-[13.5px] font-semibold text-white/60 num">{date}</div>
            <h1 className="font-heading font-black tight text-[32px] leading-[1] mt-2.5 whitespace-nowrap">Real money is open.</h1>
          </motion.div>

          {/* the account */}
          <motion.div animate={{ opacity: phase >= 3 ? 1 : 0 }} transition={{ duration: 0.3, delay: phase >= 3 ? 0.2 : 0 }} className="absolute px-5 pt-[18px] flex flex-col" style={{ top: CARD_TOP, left: 16, right: 16, height: CARD_H }}>
            <div className="flex items-center justify-between text-[13px] font-semibold">
              <span className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-white" /> Real money
              </span>
              <span className="flex items-center gap-2 text-white/55">
                {v.money.example && <Example dark />}
                <span className="label !text-[9.5px]">Solana mainnet</span>
              </span>
            </div>
            <div className="mt-auto pb-5">
              <div className="num font-heading font-black tracking-[-0.03em] text-[46px] leading-none">
                $0.00 <span className="text-[16px] font-bold tracking-normal text-white/55">USDC</span>
              </div>
              <div className="mt-3 flex items-center justify-between gap-3 text-[13px] text-white/60 num">
                <span>Pacifica</span>
                {guest ? <span className="text-right text-white/80">Connect your Solana wallet to open it. Your practice comes with you.</span> : <Typed text={`${v.real.wallet!.slice(0, 6)}…${v.real.wallet!.slice(-6)}`} go={phase >= 3} />}
              </div>
            </div>
          </motion.div>
        </div>
      </motion.div>

      {phase < 3 && <div className={cx('absolute bottom-[max(22px,env(safe-area-inset-bottom))] inset-x-0 text-center text-[12.5px] font-medium', phase === 2 ? 'text-white/50' : 'text-ink-3')}>Tap to skip</div>}
    </motion.div>
  )
}

function Typed({ text, go }: { text: string; go: boolean }) {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!go) return
    let i = 0
    const id = setInterval(() => {
      i += 1
      setN(i)
      if (i >= text.length) clearInterval(id)
    }, 38)
    return () => clearInterval(id)
  }, [go, text])
  return <span>{text.slice(0, n) || ' '}</span>
}

'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { motion, useReducedMotion } from 'framer-motion'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import type { Curve, CurveStep } from '@/lib/graduation/curve'
import { RULE_TEXT } from '@/lib/graduation/rules'
import { ago, usd } from '@/lib/client/format'
import { post, useSession } from '@/lib/client/hooks'
import { useNow } from '../kit'
import { cx } from '../ui'

/**
 * Graduate: like a token on a launchpad, your curve fills, and at 100 you graduate. Only clean trades
 * fill it, and a broken rule pulls it back and names the trade. Your agent has its own curve on the same
 * chart. The practice part tops out at 80; the Five, five blind Hard Days, adds the last 20. Profit never
 * moves either curve; it's kept beside them.
 */

type ExamDay = { n: number; run: number | null; done: boolean; you: { pass: boolean; pnl: number; liquidated: boolean } | null; agent: { pass: boolean; pnl: number } | null; day: { symbol: string; name: string; kind: string; openTs: number } | null }
type Exam = { id: number; days: ExamDay[]; agentSits: boolean; verdict: { pass: boolean; passed: number; reason: string | null } | null; agent: { pass: boolean; passed: number } | null; finished: boolean }
type Curves = { you: Curve | null; agent: Curve | null; rules: { practiceCap: number; five: number; clean: number; broken: number; cleanPerDay: number }; exam: Exam | null }

const RULES = ['Stop loss set before you open', 'Risk at the stop: 5% of your balance or less', '5× leverage or less', 'Stop never moved further away', 'No chasing a move that already ran', 'No bigger trade straight after a loss']

export function Graduate() {
  const session = useSession()
  const signedIn = Boolean(session.data?.wallet)
  const q = useQuery({
    queryKey: ['curves', session.data?.wallet],
    queryFn: async () => {
      const r = await fetch('/api/curves', { cache: 'no-store' })
      if (!r.ok) throw new Error('No curves')
      return (await r.json()) as Curves
    },
    enabled: signedIn,
    refetchInterval: 15_000,
  })
  const you = q.data?.you ?? null
  const agent = q.data?.agent ?? null
  const cap = q.data?.rules.practiceCap ?? 80
  const practice = you ? Math.min(cap, you.value - (you.passedFive ? 20 : 0)) : 0

  return (
    <div className="max-w-[1240px] mx-auto px-4 md:px-8 pt-4 md:pt-10 pb-28 md:pb-16">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_420px] gap-x-12 gap-y-6 items-start">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-2">
            <span className="h-6 px-2.5 rounded-full bg-ink text-white grid place-items-center text-[11.5px] tracking-[0.06em] uppercase">Graduate</span>
            Clean trades fill it. PnL never does.
          </div>
          <h1 className="font-heading font-black tight text-[38px] md:text-[60px] leading-[0.98] mt-3 [text-wrap:balance]">{you?.graduated ? 'You graduated.' : 'Fill your curve, go live.'}</h1>
          <p className="text-[16px] md:text-[19px] text-ink-2 mt-2.5 leading-snug max-w-[600px]">Like a token on a launchpad: every clean trade fills your curve, a broken rule pulls it back. At 100 you graduate to a small live account on Solana. Your agent has its own curve.</p>

          <div className="grid grid-cols-2 gap-3 mt-6">
            <Head who="you" curve={you} loading={signedIn && q.isLoading} />
            <Head who="agent" curve={agent} loading={signedIn && q.isLoading} />
          </div>
          <CurveChart you={you} agent={agent} cap={cap} className="mt-4 h-[260px] md:h-[340px]" />

          {!signedIn ? (
            <div className="mt-6 rounded-[22px] border border-line p-5">
              <div className="font-heading font-black text-[22px] tight">Your curve starts with your first trade.</div>
              <p className="text-[14.5px] text-ink-2 mt-1.5 leading-snug">Play a Hard Day or practise on today’s market. Every clean trade counts, on a past day or a live one.</p>
              <div className="grid grid-cols-2 gap-2 mt-4">
                <Link href="/" className="h-[52px] rounded-[16px] bg-ink text-white text-[16px] font-semibold grid place-items-center press">
                  Play a Hard Day
                </Link>
                <Link href="/trade" className="h-[52px] rounded-[16px] border border-line text-[16px] font-semibold grid place-items-center press hover:border-ink">
                  Practise today
                </Link>
              </div>
            </div>
          ) : (
            <Steps steps={you?.steps ?? []} />
          )}
        </div>

        <aside className="min-w-0 lg:sticky lg:top-[92px] grid gap-4">
          <Five exam={q.data?.exam ?? null} practice={practice} cap={cap} passed={Boolean(you?.passedFive)} signedIn={signedIn} />
          <LiveGate graduated={Boolean(you?.graduated)} />
          <div className="rounded-[22px] bg-paper-2 p-4 md:p-5">
            <div className="text-[14px] font-semibold text-ink">What counts as clean</div>
            <ul className="mt-2.5 grid gap-1.5">
              {RULES.map(r => (
                <li key={r} className="flex items-start gap-2 text-[14px] text-ink-2 leading-snug">
                  <svg width="14" height="14" viewBox="0 0 12 12" className="mt-[3px] shrink-0 text-ink" aria-hidden>
                    <path d="M2.5 6.2 5 8.6l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  {r}
                </li>
              ))}
            </ul>
            <p className="text-[12.5px] text-ink-3 mt-3 leading-snug">Each clean trade adds 8, up to 3 a day. A broken rule takes 5 back. A liquidation always counts against you, whatever it made.</p>
          </div>
        </aside>
      </div>
    </div>
  )
}

function Head({ who, curve, loading }: { who: 'you' | 'agent'; curve: Curve | null; loading: boolean }) {
  return (
    <div className={cx('rounded-[20px] p-4', who === 'you' ? 'bg-paper-2' : 'border border-line')}>
      <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-2">
        {who === 'you' ? <span className="w-[11px] h-[11px] rounded-full bg-ink" /> : <span className="w-[12px] h-[12px] rounded-full border-[2.4px] border-agent" />}
        {who === 'you' ? 'You' : 'Your agent'}
      </div>
      <div className={cx('num font-extrabold tracking-[-0.02em] text-[40px] md:text-[48px] leading-none mt-2', who === 'agent' ? 'text-agent' : 'text-ink', loading && 'opacity-30')}>
        {curve?.value ?? 0}
        <span className="text-[15px] font-semibold text-ink-3 tracking-normal ml-1">/ 100</span>
      </div>
      <div className="text-[12.5px] text-ink-3 mt-1.5 num">
        {curve ? (
          <>
            {curve.cleanCount} clean · {curve.brokenCount} broken · PnL <span className={cx(curve.pnl >= 0 ? 'text-up' : 'text-down')}>{usd(curve.pnl, { sign: true })}</span>
          </>
        ) : who === 'agent' ? (
          'Starts once it trades your strategy'
        ) : (
          'No trades yet'
        )}
      </div>
    </div>
  )
}

/** Both curves on one chart: a stepped line per trade, the Five's line at 80 and graduation at 100. */
function CurveChart({ you, agent, cap, className = '' }: { you: Curve | null; agent: Curve | null; cap: number; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const reduce = useReducedMotion()
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const ys = (c: Curve | null) => [0, ...(c?.steps ?? []).map(s => s.value), ...(c?.passedFive ? [c.value] : [])]
  const a = ys(you)
  const b = ys(agent)
  const n = Math.max(12, a.length, b.length)
  const label = `Your curve ${you?.value ?? 0} of 100, your agent's ${agent?.value ?? 0} of 100.`
  return (
    <div ref={box} className={`relative ${className}`} role="img" aria-label={label}>
      {size &&
        (() => {
          const L = 10
          const R = 54
          const T = 16
          const B = 10
          const W = size.w - L - R
          const H = size.h - T - B
          const x = (i: number) => L + (i / (n - 1)) * W
          const y = (v: number) => T + (1 - v / 100) * H
          const path = (vs: number[]) => vs.map((v, i) => (i === 0 ? `M${x(0)},${y(v)}` : `H${x(i)}V${y(v)}`)).join('')
          const head = (vs: number[]) => ({ cx: x(vs.length - 1), cy: y(vs[vs.length - 1]) })
          const ha = head(a)
          const hb = head(b)
          return (
            <svg width={size.w} height={size.h} className="absolute inset-0" style={{ overflow: 'visible' }}>
              {[0, 25, 50].map(v => (
                <line key={v} x1={L} x2={L + W} y1={y(v)} y2={y(v)} stroke="#F0F0ED" />
              ))}
              <line x1={L} x2={L + W} y1={y(cap)} y2={y(cap)} stroke="#B9B9BE" strokeDasharray="4 4" />
              <text x={L + W + 8} y={y(cap)} dominantBaseline="central" fontSize={11} fontWeight={600} fill="#8D8D94">
                The Five
              </text>
              <rect x={L} y={y(100) - 1.5} width={W} height={3} rx={1.5} fill="#0B0B0C" />
              <text x={L + W + 8} y={y(100)} dominantBaseline="central" fontSize={11} fontWeight={700} fill="#0B0B0C">
                Live
              </text>
              {/* the fill under your curve */}
              <motion.path d={`${path(a)}V${y(0)}H${x(0)}Z`} fill="#0B0B0C" initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 0.05 }} transition={{ duration: 0.8 }} />
              <motion.path d={path(b)} fill="none" stroke="#D21DBE" strokeWidth={2.4} strokeLinejoin="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.1, ease: 'easeOut' }} />
              <motion.path d={path(a)} fill="none" stroke="#0B0B0C" strokeWidth={2.6} strokeLinejoin="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.1, ease: 'easeOut' }} />
              {/* your next clean trade, as a ghost step */}
              {you && !you.graduated && a[a.length - 1] < cap && (
                <motion.g initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.4, duration: 0.5 }}>
                  <path d={`M${ha.cx},${ha.cy}H${x(a.length)}V${y(Math.min(cap, a[a.length - 1] + 8))}`} fill="none" stroke="#0B0B0C" strokeOpacity={0.35} strokeWidth={2} strokeDasharray="3 4" />
                  <text x={x(a.length) + 6} y={y(Math.min(cap, a[a.length - 1] + 8))} dominantBaseline="central" fontSize={11.5} fontWeight={700} fill="#8D8D94">
                    +8 next clean trade
                  </text>
                </motion.g>
              )}
              <motion.circle cx={hb.cx} cy={hb.cy} r={6.5} fill="#FFFFFF" stroke="#D21DBE" strokeWidth={3} initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 1.1, type: 'spring', stiffness: 500, damping: 20 }} style={{ transformOrigin: `${hb.cx}px ${hb.cy}px` }} />
              <motion.circle cx={ha.cx} cy={ha.cy} r={6} fill="#0B0B0C" stroke="#FFFFFF" strokeWidth={2} initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 1.1, type: 'spring', stiffness: 500, damping: 20 }} style={{ transformOrigin: `${ha.cx}px ${ha.cy}px` }} />
            </svg>
          )
        })()}
    </div>
  )
}

/** What moved your curve, newest first: every step names its trade and the rule. */
function Steps({ steps }: { steps: CurveStep[] }) {
  const now = useNow(30_000)
  const recent = [...steps].reverse().slice(0, 8)
  if (!recent.length)
    return (
      <div className="mt-6 rounded-[22px] border border-line p-5">
        <div className="font-heading font-black text-[20px] tight">Nothing on your curve yet.</div>
        <p className="text-[14.5px] text-ink-2 mt-1.5 leading-snug">Your next trade with a stop, 5× or less, risking 5% or less of your balance, adds 8.</p>
        <div className="grid grid-cols-2 gap-2 mt-4">
          <Link href="/day/play" className="h-[50px] rounded-[16px] bg-ink text-white text-[15.5px] font-semibold grid place-items-center press">
            Play a Hard Day
          </Link>
          <Link href="/trade" className="h-[50px] rounded-[16px] border border-line text-[15.5px] font-semibold grid place-items-center press hover:border-ink">
            Practise today
          </Link>
        </div>
      </div>
    )
  return (
    <div className="mt-6">
      <div className="text-[14px] font-semibold text-ink">What moved your curve</div>
      <ul className="mt-2 divide-y divide-line">
        {recent.map(s => (
          <li key={String(s.id)} className="flex items-center gap-3 py-3">
            <span className={cx('num w-[46px] shrink-0 text-[17px] font-extrabold', s.delta > 0 ? 'text-ink' : s.delta < 0 ? 'text-down' : 'text-ink-3')}>{s.delta > 0 ? `+${s.delta}` : s.delta < 0 ? `−${Math.abs(s.delta)}` : '0'}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[14.5px] font-semibold text-ink truncate">{s.clean ? s.why : RULE_TEXT[s.broken[0]]}</span>
              <span className="block text-[12.5px] text-ink-3 truncate">
                {s.label ?? 'A trade'} · {ago(s.at, now)}
              </span>
            </span>
            <span className={cx('num text-[13px] font-semibold shrink-0', s.pnl >= 0 ? 'text-up' : 'text-down')}>{usd(s.pnl, { sign: true })}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Five({ exam, practice, cap, passed, signedIn }: { exam: Exam | null; practice: number; cap: number; passed: boolean; signedIn: boolean }) {
  const router = useRouter()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const open = exam && !exam.finished ? exam : null
  const start = async () => {
    setBusy(true)
    try {
      await post('/api/exam', {})
      await qc.invalidateQueries({ queryKey: ['curves'] })
      router.push('/day/play?mode=exam')
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Couldn’t start the Five.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="rounded-[22px] border border-line p-4 md:p-5">
      <div className="flex items-center justify-between">
        <div className="font-heading font-black text-[22px] tight">The Five</div>
        <span className="text-[12.5px] font-semibold text-ink-3 num">{passed ? 'Passed' : open ? `Day ${Math.min(5, open.days.filter(d => d.done).length + 1)} of 5` : practice >= cap ? 'Open' : `Opens at ${cap}`}</span>
      </div>
      <p className="text-[14px] text-ink-2 mt-1.5 leading-snug">Five blind Hard Days: two crashes, a pump, a quiet day and one at random. Pass four on rules kept. A liquidation fails it outright. Your agent sits the same five.</p>
      <div className="grid grid-cols-5 gap-1.5 mt-4" aria-label="The five days">
        {Array.from({ length: 5 }).map((_, i) => {
          const d = open?.days[i] ?? exam?.days[i]
          const st = d?.you ? (d.you.pass ? 'pass' : 'fail') : d?.done ? 'done' : 'todo'
          return (
            <div key={i} className={cx('h-11 rounded-[12px] grid place-items-center text-[13px] font-bold num', st === 'pass' ? 'bg-ink text-white' : st === 'fail' ? 'bg-[#FBEDE8] text-down' : 'bg-paper-2 text-ink-3')}>
              {st === 'pass' ? '✓' : st === 'fail' ? '✕' : i + 1}
            </div>
          )
        })}
      </div>
      {exam?.finished && exam.verdict && (
        <p className={cx('text-[14px] mt-3 font-semibold', exam.verdict.pass ? 'text-ink' : 'text-down')}>{exam.verdict.pass ? `Passed ${exam.verdict.passed} of 5.` : exam.verdict.reason}</p>
      )}
      {!passed && (
        <>
          {!open && practice < cap && (
            <div className="mt-4">
              <div className="flex items-center justify-between text-[12.5px] font-semibold">
                <span className="text-ink-3">Your curve</span>
                <span className="num">
                  {practice} of {cap}
                </span>
              </div>
              <div className="mt-1.5 h-[6px] rounded-full bg-paper-2 overflow-hidden">
                <div className="h-full rounded-full bg-ink" style={{ width: `${(practice / cap) * 100}%` }} />
              </div>
            </div>
          )}
          {open ? (
            <Link href="/day/play?mode=exam" className="mt-4 h-[52px] rounded-[16px] bg-ink text-white text-[16px] font-semibold grid place-items-center press">
              Play day {Math.min(5, open.days.filter(d => d.done).length + 1)}
            </Link>
          ) : practice >= cap && signedIn ? (
            <button onClick={start} disabled={busy} className="mt-4 h-[52px] w-full rounded-[16px] bg-ink text-white text-[16px] font-semibold press disabled:opacity-50">
              Sit the Five · about 8 minutes
            </button>
          ) : null}
        </>
      )}
    </div>
  )
}

function LiveGate({ graduated }: { graduated: boolean }) {
  return (
    <div className={cx('rounded-[22px] p-4 md:p-5', graduated ? 'bg-ink text-white' : 'border border-line')}>
      <div className="flex items-center justify-between">
        <div className="font-heading font-black text-[22px] tight">Live on Solana</div>
        <span className={cx('text-[12.5px] font-semibold', graduated ? 'text-white/60' : 'text-ink-3')}>{graduated ? 'Open' : 'At 100'}</span>
      </div>
      <p className={cx('text-[14px] mt-1.5 leading-snug', graduated ? 'text-white/75' : 'text-ink-2')}>A small live account: $25 to start, up to 3×, a stop loss on every order, a daily loss stop. Your agent can trade it; withdrawals always need your wallet.</p>
      <Link href="/live" className={cx('mt-4 h-[48px] rounded-[16px] text-[15px] font-semibold grid place-items-center press', graduated ? 'bg-white text-ink' : 'bg-paper-2 text-ink')}>
        {graduated ? 'Go live' : 'How live works'}
      </Link>
    </div>
  )
}

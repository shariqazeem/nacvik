'use client'

import Link from 'next/link'
import { motion, useReducedMotion } from 'framer-motion'
import { useQuery } from '@tanstack/react-query'
import { usd } from '@/lib/client/format'
import { useSession } from '@/lib/client/hooks'
import { cx } from '../ui'

/**
 * Hard Days, for when you come back: the day you left, today's day (the same one for everyone), a crash,
 * a pump or a quiet day on demand, and your record, a tile per day you've played. Each tile is the day's
 * own line, so your record reads like the market's worst days, with how you did on each.
 */

type Tile = { run: number; mode: string; symbol: string; name: string; kind: 'crash' | 'pump' | 'quiet'; openTs: number; pnl: number; kept: boolean; trades: number; liquidated: boolean; spark: number[]; playedAt: number }
type Home = { record: Tile[]; playing: { id: number; mode: string; at: number } | null; daily: { ready: boolean; mover?: boolean; run: number | null; done: boolean; pnl: number | null; kept: boolean | null }; played: number; total: number }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const date = (s: number) => {
  const d = new Date(s * 1000)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}

const KINDS = [
  { kind: 'crash', title: 'Crash', note: 'falls hard', spark: [50, 52, 48, 40, 42, 30, 24, 26, 18] },
  { kind: 'pump', title: 'Pump', note: 'rips up', spark: [20, 18, 24, 30, 28, 40, 48, 46, 58] },
  { kind: 'quiet', title: 'Quiet', note: 'barely moves', spark: [36, 38, 35, 37, 36, 38, 36, 37, 36] },
] as const

function Spark({ points, className = '', stroke = '#0B0B0C', range }: { points: number[]; className?: string; stroke?: string; range?: [number, number] }) {
  const lo = range?.[0] ?? Math.min(...points)
  const hi = range?.[1] ?? Math.max(...points)
  const w = 100
  const h = 36
  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${((i / (points.length - 1)) * w).toFixed(1)},${(h - 3 - ((p - lo) / (hi - lo || 1)) * (h - 6)).toFixed(1)}`).join('')
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className={className} aria-hidden>
      <path d={d} fill="none" stroke={stroke} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

export function DaysHub() {
  const reduce = useReducedMotion()
  const session = useSession()
  const q = useQuery({
    queryKey: ['days-home', session.data?.wallet],
    queryFn: async () => {
      const r = await fetch('/api/days', { cache: 'no-store' })
      if (!r.ok) throw new Error('No Hard Days')
      return (await r.json()) as Home
    },
    enabled: !session.isLoading,
  })
  const h = q.data
  const record = h?.record ?? []

  return (
    <div className="max-w-[1240px] mx-auto px-4 md:px-8 pt-4 md:pt-10 pb-28 md:pb-16">
      <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-2">
        <span className="h-6 px-2.5 rounded-full bg-ink text-white grid place-items-center text-[11.5px] tracking-[0.06em] uppercase">Hard Days</span>
        Real days, played blind
      </div>
      <h1 className="font-heading font-black tight text-[38px] md:text-[60px] leading-[0.98] mt-3">The days that wiped people out.</h1>
      <p className="text-[16px] md:text-[19px] text-ink-2 mt-2.5 leading-snug max-w-[620px]">Crashes, pumps and quiet stretches from crypto history, with real CoinGecko prices. The coin and the date stay hidden until the day is over.</p>

      <div className="grid lg:grid-cols-[minmax(0,1fr)_420px] gap-x-12 gap-y-4 mt-6 items-start">
        <div className="min-w-0 grid gap-4">
          {h?.playing && (
            <Link href={`/day/play?mode=${h.playing.mode}`} className="rounded-[22px] bg-ink text-white p-5 flex items-center justify-between gap-4 press">
              <span>
                <span className="block text-[13px] font-semibold text-white/60">{h.playing.mode === 'daily' ? 'Today’s Hard Day' : 'Your day'} is waiting</span>
                <span className="block font-heading font-black text-[24px] tight mt-1">{h.playing.at < 0 ? 'At the open' : `Hour ${h.playing.at + 1} of 48`}</span>
              </span>
              <span className="h-11 px-5 rounded-full bg-white text-ink text-[15px] font-semibold grid place-items-center shrink-0">Continue</span>
            </Link>
          )}

          {/* today's day: the same one for everyone */}
          <div className="rounded-[22px] border border-line p-5">
            <div className="font-heading font-black text-[24px] tight">Today’s Hard Day</div>
            <p className="text-[14.5px] text-ink-2 mt-1 leading-snug">{h?.daily.mover ? 'Yesterday’s biggest mover in CoinGecko’s top 1,000 coins, blind. The same day for everyone, new at 00:00 UTC.' : 'The same blind day for everyone, new at 00:00 UTC. One go each.'}</p>
            {h?.daily.done ? (
              <div className="mt-4 flex items-center justify-between gap-3 rounded-[16px] bg-paper-2 px-4 py-3">
                <span className="text-[14.5px] font-semibold">{h.daily.kept ? 'You kept the rules' : 'You broke a rule'}</span>
                <span className={cx('num text-[16px] font-extrabold', (h.daily.pnl ?? 0) >= 0 ? 'text-up' : 'text-down')}>{usd(h.daily.pnl, { sign: true })}</span>
              </div>
            ) : (
              <Link href="/day/play?mode=daily" className="mt-4 h-[54px] rounded-[16px] bg-ink text-white text-[16px] font-semibold grid place-items-center press">
                Play today’s day
              </Link>
            )}
          </div>

          {/* any day, by kind */}
          <div>
            <div className="text-[14px] font-semibold text-ink">Play another</div>
            <div className="grid grid-cols-3 gap-2 mt-2">
              {KINDS.map(k => (
                <Link key={k.kind} href={`/day/play?kind=${k.kind}`} className="rounded-[18px] bg-paper-2 p-3.5 press hover:bg-[#EDEDEA] transition-colors">
                  <Spark points={[...k.spark]} range={[10, 64]} className="w-full h-[30px]" />
                  <span className="block font-heading font-black text-[18px] tight mt-2">{k.title}</span>
                  <span className="block text-[12.5px] text-ink-3">{k.note}</span>
                </Link>
              ))}
            </div>
          </div>
        </div>

        {/* your record */}
        <aside className="min-w-0">
          <div className="flex items-baseline justify-between">
            <div className="text-[14px] font-semibold text-ink">Your days</div>
            {h && (
              <span className="text-[12.5px] text-ink-3 num">
                {h.played} of {h.total} played
              </span>
            )}
          </div>
          {record.length ? (
            <div className="grid grid-cols-2 gap-2 mt-2">
              {record.map((t, i) => (
                <motion.div key={t.run} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(i, 8) * 0.04 }}>
                  <Link href={`/day/${t.run}`} className="block rounded-[18px] border border-line p-3 press hover:border-ink transition-colors">
                    <Spark points={t.spark} className="w-full h-[34px]" />
                    <div className="flex items-baseline justify-between mt-2 gap-2">
                      <span className="font-heading font-black text-[16px] tight">{t.symbol}</span>
                      <span className={cx('num text-[13.5px] font-bold', t.pnl >= 0 ? 'text-up' : 'text-down')}>{usd(t.pnl, { sign: true })}</span>
                    </div>
                    <div className="text-[12px] text-ink-3 mt-0.5 num">{date(t.openTs)}</div>
                    <div className={cx('text-[12px] font-semibold mt-1', t.liquidated ? 'text-down' : t.kept ? 'text-ink' : 'text-ink-3')}>{t.liquidated ? (t.pnl < 0 ? 'Liquidated' : 'Liquidated once, came back') : t.trades === 0 ? 'Sat it out' : t.kept ? 'Rules kept' : 'A rule broken'}</div>
                  </Link>
                </motion.div>
              ))}
            </div>
          ) : (
            <div className="mt-2 rounded-[18px] bg-paper-2 p-4 text-[14px] text-ink-2 leading-snug">Every day you play lands here: the coin, the date, and how you did. Your record of the market’s hardest days.</div>
          )}
        </aside>
      </div>
    </div>
  )
}

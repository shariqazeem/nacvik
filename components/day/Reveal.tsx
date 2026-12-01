'use client'

import Link from 'next/link'
import { motion, useReducedMotion } from 'framer-motion'
import { useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import { post } from '@/lib/client/hooks'
import { usd } from '@/lib/client/format'
import { useSession } from '@/lib/client/hooks'
import type { DayView, Lanes } from '@/lib/client/days'
import { AgentRing } from '../agent/AgentMarks'
import { useSignIn } from '../wallet/Wallet'
import { cx } from '../ui'
import { DayChart, type DayMark } from './DayChart'

/**
 * The end of a Hard Day. The chart keeps its shape and its labels become real prices; the coin and the
 * dates decode in; then the same trade runs again at every leverage, all at one speed, so the ones that
 * die stop where the day took them. Your agent says what it noticed, and you keep it all in an account.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const utc = (s: number) => new Date(s * 1000)
function range(a: number, b: number): string {
  const x = utc(a)
  const y = utc(b)
  if (x.getUTCFullYear() !== y.getUTCFullYear()) return `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()} – ${y.getUTCDate()} ${MONTHS[y.getUTCMonth()]} ${y.getUTCFullYear()}`
  if (x.getUTCMonth() !== y.getUTCMonth()) return `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]} – ${y.getUTCDate()} ${MONTHS[y.getUTCMonth()]} ${y.getUTCFullYear()}`
  return x.getUTCDate() === y.getUTCDate() ? `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}` : `${x.getUTCDate()}–${y.getUTCDate()} ${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}`
}
const when = (s: number) => {
  const d = utc(s)
  return `${String(d.getUTCHours()).padStart(2, '0')}:00, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`
}

/** Text that settles letter by letter out of noise: the coin and the date arriving. */
function Decode({ text, className = '' }: { text: string; className?: string }) {
  const reduce = useReducedMotion()
  const [shown, setShown] = useState(reduce ? text : text.replace(/[^\s·–]/g, '▒'))
  useEffect(() => {
    if (reduce) return setShown(text)
    const glyphs = '▒░▓#%&01'
    let frame = 0
    const t = setInterval(() => {
      frame++
      setShown(
        text
          .split('')
          .map((ch, i) => (/[\s·–]/.test(ch) || frame > 6 + i * 1.6 ? ch : glyphs[(frame + i) % glyphs.length]))
          .join(''),
      )
      if (frame > 8 + text.length * 1.6) clearInterval(t)
    }, 32)
    return () => clearInterval(t)
  }, [text, reduce])
  return (
    <span className={className}>
      <span className="sr-only">{text}</span>
      <span aria-hidden>{shown}</span>
    </span>
  )
}

export function Reveal({ view, onAgain }: { view: DayView; onAgain: () => void }) {
  const r = view.result!
  const rv = view.reveal!
  const session = useSession()
  const { open: signIn, busy } = useSignIn()
  const hasWallet = Boolean(session.data?.wallet && !session.data.guest)
  const base = rv.open
  const toBlind = (p: number) => (p / base) * 100
  const first = r.trades[0] ?? null
  const note = r.notes[0] ?? null

  useEffect(() => window.scrollTo({ top: 0 }), [])
  const marks: DayMark[] = useMemo(() => {
    const out: DayMark[] = []
    for (const [who, ts] of [['you', r.trades], ['agent', r.agent?.trades ?? []]] as const) {
      for (const t of ts) {
        out.push({ i: t.openAt, price: toBlind(t.entry), who, kind: 'in' })
        if (t.closedAt != null && t.exit != null) out.push({ i: t.closedAt, price: toBlind(t.exit), who, kind: t.reason === 'liquidated' ? 'liq' : 'out' })
      }
    }
    return out
  }, [r]) // eslint-disable-line react-hooks/exhaustive-deps

  // The day's result leads; a liquidation leads only when it decided the day.
  const liq = r.trades.filter(t => t.reason === 'liquidated')
  const headline = !first ? 'You sat it out.' : r.pnl >= 0.005 ? `${usd(r.pnl, { sign: true })} on the day.` : liq.length ? `Liquidated at ${liq[0].leverage}×.` : `${usd(r.pnl)} on the day.`
  const what = (t: (typeof r.trades)[number]) =>
    `your ${t.leverage}× ${t.side} ${t.reason === 'liquidated' ? `was liquidated${t.closeTs ? ` by ${when(t.closeTs)}` : ''}` : t.reason === 'stop' ? `hit its stop at ${usd(t.pnl)}` : t.reason === 'target' ? `took profit at ${usd(t.pnl, { sign: true })}` : t.pnl >= 0 ? `made ${usd(t.pnl, { sign: true })}` : `lost ${usd(-t.pnl)}`}`
  const said = r.trades.slice(0, 3).map(what)
  const sub = !first ? 'Your $1,000 practice USDC is untouched.' : r.trades.length === 1 ? `${said[0][0].toUpperCase()}${said[0].slice(1)}.` : `${r.trades.length} trades: ${said.join(', ')}${r.trades.length > 3 ? ', and more' : ''}.`

  return (
    <div className="max-w-[1240px] mx-auto px-4 md:px-8 pt-4 md:pt-10 pb-28 md:pb-16">
      <div className="grid lg:grid-cols-[minmax(0,1fr)_420px] gap-x-12 gap-y-6 items-start">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-2">
            <span className="h-6 px-2.5 rounded-full border border-ink text-ink grid place-items-center text-[11.5px] tracking-[0.06em] uppercase">Revealed</span>
            Real prices from CoinGecko
          </div>
          <h1 className="font-heading font-black tight text-[38px] md:text-[60px] leading-[0.98] mt-3">
            <Decode text={`${rv.symbol} · ${range(rv.openTs, rv.closeTs)}`} />
          </h1>
          <motion.p initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.7, duration: 0.4 }} className="text-[17px] md:text-[20px] text-ink-2 mt-2 leading-snug">
            {rv.event ?? `${rv.name}, ${rv.kind === 'crash' ? 'a crash' : rv.kind === 'pump' ? 'a pump' : 'a quiet stretch'}`}{' '}
            <span className="num">
              {usd(rv.open).replace('.00', '')} → {usd(rv.close).replace('.00', '')}
            </span>
            , {rv.kind === 'pump' ? 'up' : 'down'} to <span className="num">{usd(rv.kind === 'pump' ? rv.high : rv.low)}</span> at the {rv.kind === 'pump' ? 'top' : 'low'}.
          </motion.p>
          <DayChart candles={view.candles} before={view.before} hours={view.hours} marks={marks} real={{ open: base, ts: rv.candles.map(c => c.ts) }} label={`${rv.name}, ${range(rv.openTs, rv.closeTs)}, hourly candles`} className="mt-4 h-[300px] md:h-[440px]" />
          <p className="text-[12px] text-ink-3 mt-2">Hourly candles from CoinGecko. You are the ink dots{r.agent ? '; your agent, the magenta rings' : ''}. Times in UTC.</p>
        </div>

        <aside className="min-w-0 lg:sticky lg:top-[92px]">
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.9, duration: 0.4 }}>
            <div className={cx('font-heading font-black tight text-[32px] md:text-[36px] leading-[1.02]', r.pnl >= 0.005 ? 'text-up' : liq.length ? 'text-down' : 'text-ink')}>{headline}</div>
            <p className="text-[15px] text-ink-2 mt-1.5 leading-snug">{sub}</p>
            <button
              onClick={async () => {
                try {
                  const { path } = await post<{ path: string }>(`/api/days/${view.id}/share`, {})
                  const url = `${window.location.origin}${path}`
                  const text = `${rv.symbol}, ${range(rv.openTs, rv.closeTs)}. ${headline} Played blind on Nacvik.`
                  if (typeof navigator.share === 'function') {
                    await navigator.share({ title: 'A Hard Day on Nacvik', text, url }).catch(() => {})
                  } else {
                    await navigator.clipboard?.writeText(url).catch(() => {})
                    window.open(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`, '_blank', 'noopener,noreferrer')
                    toast.success('Link copied')
                  }
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : 'Couldn’t share this day.')
                }
              }}
              className="mt-3 h-10 px-4 rounded-full border border-line text-[14px] font-semibold inline-flex items-center gap-2 press hover:border-ink"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 3v12M7 8l5-5 5 5M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
              </svg>
              Share this day
            </button>
          </motion.div>

          <LanesView lanes={r.lanes} hours={view.hours} />

          {(note || !first) && (
            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 2.6, duration: 0.4 }} className="mt-5 rounded-[20px] bg-paper-2 p-4">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-ink-3">
                <AgentRing size={14} />
                Your agent watched
              </div>
              <div className="mt-2 grid gap-1.5">
                {first && note ? (
                  [...note.bad, ...note.good].slice(0, 2).map((line, i) => (
                    <p key={i} className="text-[15.5px] font-semibold text-ink leading-snug">
                      {line}
                    </p>
                  ))
                ) : (
                  <p className="text-[15.5px] font-semibold text-ink leading-snug">{satOut(r.lanes)}</p>
                )}
              </div>
              <p className="text-[13px] text-ink-3 mt-2">It learns from every day you play and every trade you make.</p>
            </motion.div>
          )}

          {r.curve && r.curve.after !== r.curve.before && (
            <p className="mt-4 text-[14px] text-ink-2">
              Your curve <span className="num font-semibold">{r.curve.before}</span> → <span className={cx('num font-semibold', r.curve.after > r.curve.before ? 'text-ink' : 'text-down')}>{r.curve.after}</span>
            </p>
          )}

          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 2.9, duration: 0.4 }} className="mt-6">
            {view.exam ? (
              view.exam.n < 5 ? (
                <button onClick={onAgain} className="h-[54px] w-full rounded-[16px] bg-ink text-white text-[16px] font-semibold press">
                  Day {view.exam.n + 1} of the Five
                </button>
              ) : (
                <Link href="/graduate" className="h-[54px] w-full rounded-[16px] bg-ink text-white text-[16px] font-semibold press grid place-items-center">
                  See how you did in the Five
                </Link>
              )
            ) : hasWallet ? (
              <div className="grid grid-cols-2 gap-2">
                <button onClick={onAgain} className="h-[54px] rounded-[16px] bg-ink text-white text-[16px] font-semibold press">
                  Play another day
                </button>
                <Link href="/day" className="h-[54px] rounded-[16px] border border-line text-[16px] font-semibold press grid place-items-center hover:border-ink">
                  All Hard Days
                </Link>
              </div>
            ) : (
              <div className="rounded-[22px] border border-line p-4 md:p-5">
                <div className="font-heading font-black text-[22px] tight leading-tight">Save your result and meet your agent</div>
                <p className="text-[14px] text-ink-2 mt-1.5 leading-snug">Connect Solflare, Phantom or Backpack. This day, your curve and your agent come with you.</p>
                <button onClick={signIn} disabled={busy} className="mt-4 h-[54px] w-full rounded-[16px] bg-ink text-white text-[16px] font-semibold press disabled:opacity-60">
                  {busy ? 'Check your wallet…' : 'Connect a Solana wallet'}
                </button>
                <div className="grid grid-cols-2 gap-2 mt-2">
                  <button onClick={onAgain} className="h-11 rounded-[14px] bg-paper-2 text-[14.5px] font-semibold press">
                    Play another day
                  </button>
                  <Link href="/trade" className="h-11 rounded-[14px] bg-paper-2 text-[14.5px] font-semibold press grid place-items-center">
                    Practise today
                  </Link>
                </div>
              </div>
            )}
          </motion.div>
        </aside>
      </div>
    </div>
  )
}

/** When you didn't trade: what the day did to leverage anyway. */
function satOut(l: Lanes): string {
  const dead = l.rows.filter(r => r.liquidated)
  const lived = l.rows.filter(r => !r.liquidated)
  const side = l.side === 'long' ? 'long' : 'short'
  if (!dead.length) return `Every ${side} from the open survived this one. On quiet days the cost is fees and funding, not liquidation.`
  const firstDead = dead[0]
  return `Sitting out was a decision. A ${firstDead.lev}× ${side} from the open was liquidated${firstDead.whenTs ? ` by ${when(firstDead.whenTs)} UTC` : ''}${lived.length ? `; only ${lived.map(r => `${r.lev}×`).join(' and ')} survived` : ''}.`
}

/** The same trade at every leverage, held to the end with no stop. All lanes run at one speed. */
function LanesView({ lanes, hours }: { lanes: Lanes; hours: number }) {
  const reduce = useReducedMotion()
  const span = Math.max(1, hours - 1 - lanes.from)
  const RUN = 1.7
  const title = lanes.own != null ? `Your ${lanes.side}, at every leverage` : `A ${lanes.side} from the open, at every leverage`
  return (
    <div className="mt-6">
      <div className="text-[14px] font-semibold text-ink">{title}</div>
      <p className="text-[12.5px] text-ink-3 mt-0.5">
        Same entry, same {usd(lanes.margin).replace('.00', '')}, held to the end with no stop. Modelled on CoinGecko prices.
      </p>
      <div className="mt-3 grid gap-2.5" role="list">
        {lanes.rows.map(row => {
          const frac = row.liquidated && row.when != null ? Math.max(0.02, Math.min(1, (row.when - lanes.from) / span)) : 1
          const mine = row.lev === lanes.own
          const delay = 0.5
          return (
            <div key={row.lev} role="listitem" className="grid grid-cols-[44px_minmax(0,1fr)_96px] items-center gap-2.5" aria-label={`${row.lev}×: ${row.liquidated ? `liquidated${row.whenTs ? ` at ${when(row.whenTs)} UTC` : ''}` : `survived, ${usd(row.pnl, { sign: true })}`}`}>
              <span className={cx('num text-[15px]', mine ? 'font-extrabold text-ink' : 'font-semibold text-ink-2')}>
                {row.lev}×{mine && <span className="block text-[10.5px] font-semibold text-ink-3 -mt-0.5">you</span>}
              </span>
              <div className="relative h-[14px]">
                <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[2px] bg-paper-2 rounded-full" />
                <motion.div
                  className={cx('absolute left-0 top-1/2 -translate-y-1/2 h-[3px] rounded-full origin-left', row.liquidated ? 'bg-down' : 'bg-ink')}
                  style={{ width: `${frac * 100}%` }}
                  initial={reduce ? false : { scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: RUN * frac, ease: 'linear', delay }}
                />
                <motion.span
                  className={cx('absolute top-1/2 -translate-y-1/2 -translate-x-1/2 grid place-items-center', row.liquidated ? 'text-down' : 'text-ink')}
                  style={{ left: `${frac * 100}%` }}
                  initial={reduce ? false : { scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ delay: delay + RUN * frac, type: 'spring', stiffness: 500, damping: 20 }}
                  aria-hidden
                >
                  {row.liquidated ? (
                    <svg width="13" height="13" viewBox="0 0 12 12"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
                  ) : (
                    <span className="w-[9px] h-[9px] rounded-full bg-ink" />
                  )}
                </motion.span>
              </div>
              <motion.span initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: delay + RUN * frac }} className={cx('num text-right text-[13.5px] leading-tight', row.liquidated ? 'text-down font-semibold' : row.pnl >= 0 ? 'text-up font-semibold' : 'text-ink-2 font-semibold')}>
                {row.liquidated ? (
                  <>
                    Liquidated
                    {row.whenTs && <span className="block text-[11px] font-medium text-ink-3">{when(row.whenTs)}</span>}
                  </>
                ) : (
                  usd(row.pnl, { sign: true })
                )}
              </motion.span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

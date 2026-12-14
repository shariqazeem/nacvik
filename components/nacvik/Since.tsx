'use client'

import { motion } from 'framer-motion'
import { useEffect, useState } from 'react'
import { useSummary, useWouldYou, type Summary } from '@/lib/client/agent'
import { tell } from '@/components/venue/bits'
import { clock, Dot, Ex, Ring, signed, tone, Voice } from './bits'
import { JOBS, useHx } from './state'

/**
 * Since you left: what your agent did while you were away. The headline, its one sentence, its worst
 * trade against the daily limit, each step with its time, and one question about its latest trade:
 * "Would you have taken it?". The buttons sit under the log, never over it.
 */

const SEEN = 'nv-last-seen'
const AWAY = 30 * 60 // half an hour away counts as "left"

/** The last time this browser had the app open, in Unix seconds; null on a first visit or a short break. */
export function useLastVisit(): number | null {
  const [since, setSince] = useState<number | null>(null)
  useEffect(() => {
    const now = Math.floor(Date.now() / 1000)
    let last: number | null = null
    try {
      const raw = Number(window.localStorage.getItem(SEEN))
      if (Number.isFinite(raw) && raw > 0) last = raw
    } catch {}
    if (last != null && now - last >= AWAY) setSince(last)
    const mark = () => {
      try {
        window.localStorage.setItem(SEEN, String(Math.floor(Date.now() / 1000)))
      } catch {}
    }
    mark()
    const t = setInterval(() => document.visibilityState === 'visible' && mark(), 60_000)
    const vis = () => mark()
    document.addEventListener('visibilitychange', vis)
    window.addEventListener('pagehide', mark)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', vis)
      window.removeEventListener('pagehide', mark)
    }
  }, [])
  return since
}

const away = (s: number) => {
  const m = Math.max(1, Math.round(s / 60))
  if (m < 60) return `${m}m`
  const hrs = Math.floor(m / 60)
  if (hrs < 48) return `${hrs}h ${m % 60}m`
  return `${Math.floor(hrs / 24)} days`
}

/** The live one: shown once per visit, only when your agent did something while you were away. */
export function SinceLive() {
  const h = useHx()
  const since = useLastVisit()
  const q = useSummary(h.example ? null : since)
  const [closed, setClosed] = useState(false)
  const s = q.data
  if (h.example || closed || since == null || !s) return null
  if (!s.trades && !s.steps.length) return null
  return <Since s={s} onClose={() => setClosed(true)} />
}

/** The EXAMPLE one, behind ?demo=back. */
export function SinceExample() {
  const h = useHx()
  const [would, setWould] = useState<boolean | null>(null)
  const now = Math.floor(Date.now() / 1000)
  const worst = Math.min(0, ...h.steps.filter(x => (x.money ?? 0) < 0).map(x => x.money as number))
  const placed = h.steps.filter(x => x.job === 'place').length
  const s: Summary = {
    since: now - 9 * 3600 - 12 * 60,
    trades: placed,
    pnl: h.today,
    headline: `Your agent made ${placed} ${placed === 1 ? 'trade' : 'trades'} while you were away.`,
    sentence: h.steps[0]?.text ?? null,
    worst: { usd: worst, limitUsd: h.v.real.limits.dailyLossUsd || 10 },
    steps: h.steps.map((x, i) => ({ id: `ex-${i}`, at: x.at, account: 'real', job: x.job, text: x.text, money: x.money, skipped: x.skipped })),
    latest: { account: 'real', orderId: 0, symbol: 'SOL', side: 'long', pnl: h.steps.find(x => x.money != null)?.money ?? null, open: false, would },
  }
  return <Since s={s} example onClose={h.endBack} onWould={setWould} />
}

function Since({ s, example = false, onClose, onWould }: { s: Summary; example?: boolean; onClose: () => void; onWould?: (w: boolean) => void }) {
  const h = useHx()
  const wy = useWouldYou()
  const [mine, setMine] = useState<boolean | null>(null)
  const now = Math.floor(Date.now() / 1000)
  const steps = [...s.steps].sort((a, b) => b.at - a.at)
  const L = s.latest ?? null
  const would = mine ?? L?.would ?? null
  const answer = (w: boolean) => {
    setMine(w)
    if (onWould) return onWould(w)
    if (!L) return
    wy.mutate(L.positionId != null ? { positionId: L.positionId, would: w } : { orderId: L.orderId, would: w }, { onError: e => (setMine(null), tell(e.message || 'That didn’t go through. Try again.', 'error')) })
  }
  const lost = s.worst ? Math.max(0, -s.worst.usd) : 0
  const k = s.worst && s.worst.limitUsd > 0 ? Math.min(1, lost / s.worst.limitUsd) : 0
  return (
    <motion.div initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', stiffness: 210, damping: 28 }} className="fixed inset-0 z-[65] overflow-y-auto no-sb" style={{ background: 'var(--paper)', color: 'var(--ink)' }} data-since>
      <div className="mx-auto max-w-[1180px] px-5 lg:px-10 pt-7 pb-10 lg:pt-14 grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6 lg:gap-12 lg:items-start">
        <div className="min-w-0">
          <div className="text-[13px] font-medium flex items-center gap-2" style={{ color: 'var(--ink-3)' }}>
            Since you left · {away(now - s.since)} ago {example && <Ex />}
          </div>
          <div className="wide num text-[64px] lg:text-[96px] leading-[0.98] mt-2" style={{ color: tone(s.pnl) }} data-since-pnl>
            {signed(s.pnl)}
          </div>
          <h1 className="sent text-[22px] lg:text-[28px] leading-[1.2] mt-2" data-since-headline>
            {s.headline}
          </h1>

          {s.sentence && (
            <div className="mt-5 flex items-start gap-3" data-since-sentence>
              <Ring size={20} className="mt-[3px]" />
              <Voice size={19}>{s.sentence}</Voice>
            </div>
          )}

          {s.worst && (
            <div className="mt-6 rounded-[20px] p-4 lg:p-5" style={{ background: 'var(--panel)' }} data-since-worst>
              <div className="text-[13px] font-medium" style={{ color: 'var(--ink-3)' }}>
                Its worst trade, against your daily limit
              </div>
              <div className="flex items-baseline gap-2.5 mt-1.5">
                <span className="wide num text-[28px] lg:text-[34px] leading-none whitespace-nowrap shrink-0" style={{ color: tone(s.worst.usd) }}>
                  {lost > 0 ? signed(s.worst.usd) : '$0.00'}
                </span>
                <span className="text-[15px] font-medium num" style={{ color: 'var(--ink-2)' }}>
                  of the ${s.worst.limitUsd} it may lose in a day
                </span>
              </div>
              <div className="h-[6px] rounded-full mt-3 overflow-hidden" style={{ background: 'var(--line)' }}>
                <div className="h-full rounded-full" style={{ width: `${Math.max(k > 0 ? 2 : 0, k * 100)}%`, background: 'var(--ink)' }} />
              </div>
              <p className="text-[13.5px] mt-2" style={{ color: 'var(--ink-2)' }}>
                {lost <= 0 ? 'No trade lost money.' : k >= 1 ? 'At the limit. It stopped for the day.' : 'Inside the limit.'}
              </p>
            </div>
          )}

          {L && (
            <div className="mt-4 rounded-[20px] p-4 lg:p-5" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-would={would == null ? 'ask' : would ? 'yes' : 'no'}>
              <div className="text-[13px] font-medium num" style={{ color: 'var(--ink-3)' }}>
                Its latest {L.account === 'real' ? 'trade' : 'practice trade'} · {L.side === 'long' ? 'Long' : 'Short'} {L.symbol} · {L.account === 'real' ? 'real USDC' : 'practice money'}
                {L.open ? ' · still open' : L.pnl != null ? ' · ' : ''}
                {!L.open && L.pnl != null && (
                  <b className="font-semibold" style={{ color: tone(L.pnl) }}>
                    {signed(L.pnl)}
                  </b>
                )}
              </div>
              <div className="sent text-[20px] lg:text-[22px] leading-tight mt-1.5">Would you have taken it?</div>
              <div className="grid grid-cols-2 gap-2 mt-3">
                {([false, true] as const).map(w => (
                  <button key={String(w)} type="button" onClick={() => answer(w)} aria-pressed={would === w} disabled={wy.isPending} data-would-answer={w ? 'yes' : 'no'} className="press h-12 rounded-[16px] text-[15.5px] font-semibold disabled:opacity-50" style={would === w ? { background: 'var(--ink)', color: 'var(--on-ink)' } : { boxShadow: 'inset 0 0 0 1.5px var(--line)' }}>
                    {w ? 'Yes, I would' : 'No, I wouldn’t'}
                  </button>
                ))}
              </div>
              <p className="text-[13.5px] mt-2.5 min-h-[19px]" style={{ color: 'var(--ink-2)' }}>
                {would == null ? 'Your answer is saved with this trade.' : 'Saved. Tap the other one to change it.'}
              </p>
            </div>
          )}
        </div>

        <div className="min-w-0">
          <div className="rounded-[24px] p-4 lg:p-6" style={{ background: 'var(--panel)' }} data-since-steps>
            <h2 className="text-[13px] font-medium mb-1" style={{ color: 'var(--ink-3)' }}>
              Every step it took
            </h2>
            {steps.length ? (
              steps.map((x, i) => (
                <motion.div key={x.id} initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.25 + Math.min(i, 10) * 0.06 }} className="flex gap-3 py-2.5 text-[15px] leading-snug" style={{ borderTop: i ? '1px solid var(--line)' : undefined }} data-since-step>
                  <span className="num w-11 shrink-0 font-medium" style={{ color: 'var(--ink-3)' }}>
                    {clock(x.at)}
                  </span>
                  <span className="pt-[4px] shrink-0">{x.skipped ? <Ring size={11} color="var(--ink-3)" /> : <Ring size={11} />}</span>
                  <span className="flex-1 min-w-0">
                    <b className="font-semibold">{x.skipped ? 'Skips' : JOBS.find(j => j.key === x.job)?.verb}.</b> <span style={{ color: 'var(--ink-2)' }}>{x.text}</span>
                  </span>
                  {x.money != null && (
                    <span className="num font-semibold shrink-0" style={{ color: tone(x.money) }}>
                      {signed(x.money)}
                    </span>
                  )}
                </motion.div>
              ))
            ) : (
              <p className="text-[15px] py-2" style={{ color: 'var(--ink-2)' }}>
                It looked and found nothing that fits your strategy.
              </p>
            )}
          </div>
          <div className="grid grid-cols-[1fr_auto] gap-2 mt-4">
            <button data-since-close onClick={onClose} className="press h-[56px] rounded-[18px] text-[16.5px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}>
              Done
            </button>
            {h.seat !== 'you' && (
              <button onClick={() => (h.setSeat('you'), onClose())} data-since-takeback className="press h-[56px] px-5 rounded-[18px] text-[15.5px] font-semibold flex items-center gap-2" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)', background: 'var(--paper)' }}>
                <Dot size={10} /> Take it back
              </button>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  )
}

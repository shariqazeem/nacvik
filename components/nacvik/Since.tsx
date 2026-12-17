'use client'

import { motion } from 'framer-motion'
import { useEffect, useState } from 'react'
import { useSummary, useWouldYou, type Summary } from '@/lib/client/agent'
import { tell } from '@/components/venue/bits'
import { usd } from '@/lib/client/format'
import { Cells, ItsLine, Lab, Words } from './desk/kit'
import { clock, Dot, Ex, Ring, signed, tone, Voice } from './bits'
import { JOBS, useHx } from './state'

/**
 * Since you left (17 Dec): what your agent did while you were away. Three figures (placed, skipped, the result),
 * its worst trade against its day limit as a meter, its headline and sentence behind Its words, one question about
 * its latest trade ("Would you have taken it?"), and each step as a short row that opens. The buttons sit under the log.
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
  const placed = s.trades
  const skipped = s.steps.filter(x => x.skipped).length
  const running = h.seat !== 'you'
  return (
    <motion.div initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', stiffness: 210, damping: 28 }} className="fixed inset-0 z-[65] overflow-y-auto no-sb" style={{ background: 'var(--paper)', color: 'var(--ink)' }} data-since>
      <div className="mx-auto max-w-[1180px] px-5 lg:px-10 pt-7 pb-10 lg:pt-14 grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-6 lg:gap-12 lg:items-start">
        <div className="min-w-0">
          <div className="k-lab flex items-center gap-2">
            Since you left · {away(now - s.since)} ago {example && <Ex />}
          </div>
          <div className="mt-3 rounded-[6px] overflow-hidden" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-since-figs>
            <Cells
              className="big"
              items={[
                { key: 'placed', l: 'It placed', v: String(placed) },
                { key: 'skipped', l: 'It skipped', v: String(skipped) },
                { key: 'pnl', l: 'Result', v: signed(s.pnl), tone: tone(s.pnl) },
              ]}
            />
          </div>
          <span className="sr-only" data-since-pnl>
            {signed(s.pnl)}
          </span>

          {s.worst && (
            <div className="mt-4" data-since-worst>
              <div className="flex items-baseline justify-between gap-3">
                <Lab>Its worst trade</Lab>
                <span className="k-small k-num">{lost <= 0 ? 'none lost money' : k >= 1 ? `at its $${s.worst.limitUsd} day limit · stopped` : `${usd(lost)} of $${s.worst.limitUsd} a day`}</span>
              </div>
              <div className="h-[5px] rounded-full mt-2 overflow-hidden" style={{ background: 'var(--line)' }}>
                <div className="h-full rounded-full" style={{ width: `${Math.max(k > 0 ? 2 : 0, k * 100)}%`, background: 'var(--ink)', transition: 'width .6s cubic-bezier(.3,.7,.2,1)' }} />
              </div>
            </div>
          )}

          {(s.headline || s.sentence) && (
            <Words className="mt-4">
              <span data-since-headline>{s.headline}</span>
              {s.sentence ? <span data-since-sentence> {s.sentence}</span> : null}
            </Words>
          )}

          {L && (
            <div className="mt-4 rounded-[6px] p-4" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }} data-would={would == null ? 'ask' : would ? 'yes' : 'no'}>
              <div className="k-small k-num">
                Its latest {L.account === 'real' ? 'trade' : 'practice trade'} · {L.side === 'long' ? 'Long' : 'Short'} {L.symbol}
                {L.open ? ' · still open' : L.pnl != null ? ' · ' : ''}
                {!L.open && L.pnl != null && (
                  <b className="font-semibold" style={{ color: tone(L.pnl) }}>
                    {signed(L.pnl)}
                  </b>
                )}
              </div>
              <div className="text-[18px] leading-tight font-[700] mt-1.5">Would you have taken it?</div>
              <div className="grid grid-cols-2 gap-2 mt-3">
                {([false, true] as const).map(w => (
                  <button key={String(w)} type="button" onClick={() => answer(w)} aria-pressed={would === w} disabled={wy.isPending} data-would-answer={w ? 'yes' : 'no'} className="k-btn md disabled:opacity-50" style={would === w ? undefined : { background: 'var(--paper)', color: 'var(--ink)', boxShadow: 'inset 0 0 0 1px var(--line)' }}>
                    {w ? 'Yes, I would' : 'No, I wouldn’t'}
                  </button>
                ))}
              </div>
              <p className="k-small mt-2 min-h-[18px]">{would == null ? '' : 'Saved. Tap the other one to change it.'}</p>
            </div>
          )}
        </div>

        <div className="min-w-0">
          <Lab>Every step it took</Lab>
          <div className="mt-1.5 -mx-4" data-since-steps>
            {steps.length ? (
              steps.map(x => (
                <div key={x.id} data-since-step>
                  <ItsLine at={x.at} text={x.text} v={x.money != null ? signed(x.money) : undefined} tone={x.money != null ? tone(x.money) : undefined} skipped={x.skipped} />
                </div>
              ))
            ) : (
              <p className="px-4 py-2 k-small">It looked and found nothing that fits your strategy.</p>
            )}
          </div>
          <div className="grid grid-cols-[1fr_auto] gap-2 mt-4">
            <button data-since-close onClick={onClose} className="k-btn">
              {running ? 'Leave it running' : 'Done'}
            </button>
            {running && (
              <button onClick={() => (h.setSeat('you'), onClose())} data-since-takeback className="k-btn line px-5">
                Take it back
              </button>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  )
}


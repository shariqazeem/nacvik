'use client'

/*
 * Pieces of your account that more than one screen shows: your limits and your agent's (with how much of
 * today's stop is used), the offer to let it ask first, the line while its calls are paused, and what it is
 * doing now.
 */

import { pct, px, usd } from '@/lib/client/format'
import { useSteps } from '@/lib/client/agent'
import { verdictOf } from '@/lib/agent/judge'
import { useNow } from '@/components/kit'
import { cx, Dot, Ring, signed, tone } from './bits'
import { JOBS, useHx, type JobKey } from './state'
import { pnlNow } from './trade/Cards'

function livePnl(p: { side: 'long' | 'short'; entry: number; margin: number; lev: number }, mark: number | null, fee = 0) {
  if (mark == null) return 0
  return ((p.side === 'long' ? 1 : -1) * (p.margin * p.lev * (mark - p.entry))) / p.entry - fee
}

/** What an open trade loses if its stop fills from here: the whole result at the stop, fees in. */
function worstOf(p: { side: 'long' | 'short'; entry: number; margin: number; lev: number; stop: number | null }, fees = 0) {
  if (p.stop == null) return -p.margin
  return Math.max(-p.margin, livePnl(p, p.stop) - fees)
}

/** While the calls' share of today's Claude budget is spent, your agent makes no calls. Say so, with the time it's back. */
export function Paused({ className = '' }: { className?: string }) {
  const h = useHx()
  const now = useNow()
  const until = h.example ? null : (h.v.me?.aiPausedUntil ?? null)
  if (until == null || until <= now) return null
  const d = new Date(until * 1000)
  const at = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
  return (
    <p className={cx('text-[13.5px] leading-snug font-medium', className)} style={{ color: 'var(--ink-2)' }} data-paused role="status">
      Your agent’s calls pause until {at} UTC: today’s share of Claude for calls is used. Real money keeps its own.
    </p>
  )
}

/** True when the hold can be offered here: your agent has earned asking you first, your money is ready, and it is off. */
export function useAskOffer() {
  const h = useHx()
  const { v } = h
  return !h.example && v.signedIn && !v.guest && h.seat === 'you' && Boolean(h.gates?.canAsk) && h.lockedFor('together') == null
}

/**
 * Once your agent's calls have earned it: the offer, in the flow. It leads to the evidence (its calls replayed,
 * a stop on every one, no money beside every result), and the hold to let it ask lives there, beside them.
 * Nothing starts from here.
 */
export function AskOffer({ compact = false }: { compact?: boolean }) {
  const h = useHx()
  const n = h.gates?.calls ?? 0
  return (
    <div className="min-w-0" data-ask-offer>
      <p className={cx('leading-snug', compact ? 'text-[14px] mb-2' : 'text-[15px] mb-2 text-center')} style={{ color: 'var(--ink-2)' }}>
        <b className="font-semibold" style={{ color: 'var(--ink)' }}>{n ? `${n} calls, no money.` : 'Its calls are in.'}</b> It can ask you before each real trade now.
      </p>
      <button type="button" onClick={() => h.go('pass')} className={cx('press w-full font-semibold flex items-center justify-center gap-2.5', compact ? 'h-[48px] rounded-[16px] text-[15.5px]' : 'h-[56px] rounded-[20px] text-[16px]')} style={{ background: 'var(--ink)', color: 'var(--on-ink)' }} data-see-evidence>
        <Ring size={12} color="var(--on-ink)" /> See its calls, then decide
      </button>
    </div>
  )
}

const share = (f: number) => `${(f * 100).toFixed(f * 100 < 1 ? 1 : 0)}%`

/**
 * Both sets of limits, drawn as what stays in your hands: yours for the whole account (what one trade may
 * lose at its stop, the most leverage, where your day stops), and your agent's, always inside yours. With
 * how much of today's stop is used.
 */
export function Limits({ today, edit = true }: { today?: number; edit?: boolean }) {
  const { v } = useHx()
  const mine = v.real.mine.now
  const next = v.real.mine.next
  const A = v.real.limits
  const equity = v.real.account?.equity ?? 0
  const perTrade = equity > 0 ? Math.floor(equity * mine.riskPct * 100) / 100 : null
  const dayStop = v.real.today.stopUsd
  const lost = Math.max(0, -(today ?? 0))
  const k = dayStop ? Math.min(1, lost / dayStop) : 0
  const stopped = v.real.today.mineStopped
  const agentStopped = v.real.today.stopped && !stopped
  const looser = next ? (Object.keys(next).filter(x => x !== 'from') as (keyof typeof mine)[]) : []
  return (
    <div className="rounded-[18px] px-4 py-3.5" style={{ boxShadow: 'inset 0 0 0 1.5px var(--ink)' }} data-limits>
      <div className="flex items-center justify-between gap-3">
        <span className="text-[13px] font-semibold flex items-center gap-2">
          <Dot size={8} /> Your limits
        </span>
        {today != null && (
          <span className="text-[13px] font-semibold num" style={{ color: tone(today) }}>
            today {signed(today)}
          </span>
        )}
      </div>
      <div className="grid grid-cols-3 gap-2 mt-3 num">
        {[
          [share(mine.riskPct), perTrade != null ? `${usd(perTrade)} a trade, at its stop` : 'of the account a trade, at its stop'],
          [`${mine.maxLeverage}×`, 'leverage at most'],
          [`−${share(mine.dailyPct)}`, dayStop != null ? `−${usd(dayStop)} ends your day` : 'of the account ends your day'],
        ].map(([n, kk]) => (
          <div key={kk}>
            <div className="strong text-[19px] leading-none">{n}</div>
            <div className="text-[11.5px] mt-1 leading-tight font-medium" style={{ color: 'var(--ink-3)' }}>
              {kk}
            </div>
          </div>
        ))}
      </div>
      <p className="text-[12.5px] mt-2.5 leading-snug" style={{ color: 'var(--ink-2)' }}>
        A stop on every order, yours and your agent’s. The server checks each one before it’s placed.
      </p>
      {looser.length > 0 && next && (
        <p className="text-[12.5px] mt-1.5 leading-snug num" style={{ color: 'var(--ink-3)' }} data-looser>
          From 00:00 UTC: {looser.map(x => (x === 'maxLeverage' ? `${next[x]}×` : x === 'riskPct' ? `${share(next[x] ?? 0)} a trade` : `−${share(next[x] ?? 0)} a day`)).join(', ')}.
        </p>
      )}
      <div className="mt-3 pt-3 flex items-start justify-between gap-3" style={{ borderTop: '1px solid var(--line)' }}>
        <span className="text-[13px] font-semibold flex items-center gap-2 shrink-0" style={{ color: 'var(--agent-ink)' }}>
          <Ring size={10} /> Your agent
        </span>
        <span className="num text-[13px] font-medium text-right" style={{ color: 'var(--agent-ink)' }}>
          {v.real.size.words.size} · {Math.min(A.maxLeverage, mine.maxLeverage)}× · −{usd(v.real.today.agentStopUsd ?? A.dailyLossUsd ?? 10).replace('.00', '')} a day · always inside yours
        </span>
      </div>
      {today != null && dayStop != null && (
        <div className="mt-3" data-limits-today>
          <div className="h-[6px] rounded-full overflow-hidden" style={{ background: 'var(--line)' }}>
            <div className="h-full rounded-full" style={{ width: `${Math.max(k * 100, lost > 0 ? 3 : 0)}%`, background: 'var(--ink)', transition: 'width .5s ease' }} />
          </div>
          <div className="text-[12.5px] mt-1.5 num" style={{ color: stopped || agentStopped ? 'var(--ink)' : 'var(--ink-2)', fontWeight: stopped || agentStopped ? 600 : 400 }}>
            {stopped ? 'Your day stop is reached. Trading opens again at 00:00 UTC.' : agentStopped ? 'Your agent’s day stop is reached. You can still trade.' : `${usd(lost)} of your ${usd(dayStop)} day stop used today.`}
          </div>
        </div>
      )}
      {edit && v.signedIn && !v.guest && (
        <button type="button" onClick={() => v.open('limits')} data-change-limits className="press mt-3 h-9 px-3.5 rounded-full text-[13.5px] font-semibold" style={{ boxShadow: 'inset 0 0 0 1px var(--line)' }}>
          Change your limits
        </button>
      )}
    </div>
  )
}

export function useAgentNow(scope: 'market' | 'all' = 'market', said: string | null = null) {
  const h = useHx()
  const { v } = h
  const now = useNow()
  const log = useSteps({ limit: scope === 'all' ? 40 : 12 })
  const open = v.positions().filter(p => scope === 'all' || p.marketId === v.marketId)
  const mine = h.example ? null : (open.find(p => p.by === 'you') ?? null)
  const its = h.example ? null : (open.find(p => p.by === 'agent') ?? null)
  // Its call on this market (a trade with no money), when it has one open.
  const call = h.example ? null : ((v.me?.agent.open ?? []).find(p => scope === 'all' || p.market_id === v.marketId) ?? null)
  const steps: AnyStep[] = h.example ? h.steps : (log.data?.steps ?? [])
  const nextAt = h.example ? null : (log.data?.nextLookAt ?? null)
  const left = nextAt != null ? Math.max(0, nextAt - now) : null
  const note = v.noticed[0]?.text
  const deb = scope === 'market' ? v.closed : null
  const lesson = deb ? v.lessonOf(deb) : null
  const itsPnl = its ? pnlNow(v, its) : 0
  const itsWorst = its ? worstOf(its) : 0
  const callPnl = call ? (call.upnl ?? 0) : 0
  const fresh = steps[0] && now - steps[0].at < 900 ? steps[0] : null
  const ex = h.example
  const pr = h.proposal
  const strategy = Boolean(h.learned?.strategy)
  const state = pr ? 'asking' : ex ? (h.seat === 'you' ? 'making calls' : h.agentPos ? 'trading' : 'waiting') : its ? 'trading' : h.seat === 'together' ? 'asks first' : h.seat === 'agent' ? 'looking' : strategy ? 'making calls' : 'learning'
  const text =
    said ??
    (pr
      ? pr.why
      : ex
        ? (h.steps[0]?.text ?? h.readText)
        : deb
          ? lesson
            ? (lesson.note?.bad[0] ?? lesson.note?.good[0] ?? 'Debriefed. I’ve added it to what I know about how you trade.')
            : 'Reading the fill. Then it goes into what I know about how you trade.'
          : (note ??
            (its
              ? `I’m ${its.side} ${its.symbol} from ${px(its.entry)} with your USDC, ${signed(itsPnl)} so far. Worst case from here ${signed(itsWorst)}.`
              : mine
                ? `I’m watching with you.${mine.stop == null ? ' There’s no stop on this one.' : v.price != null ? ` Your stop is ${pct(Math.abs(v.price - mine.stop) / v.price, { dp: 1 })} away.` : ''}`
                : call
                  ? verdictOf(call.context) == null
                    ? `My call: ${call.side} ${call.symbol} from ${px(call.entry)}${call.stop != null ? `, stop ${px(call.stop)}` : ''}. No money on it. Would you have taken it? Judge it on the Agent tab before you see how it goes.`
                    : `My call: ${call.side} ${call.symbol} from ${px(call.entry)}, ${signed(callPnl)} so far. No money on it.`
                  : (fresh?.text ?? h.readText))))
  const job: JobKey = pr ? 'propose' : ex ? (h.steps[0]?.job ?? 'read') : deb ? 'debrief' : note ? 'notice' : its ? 'manage' : mine ? 'notice' : call ? 'propose' : (fresh?.job ?? 'read')
  const verb = JOBS.find(j => j.key === job)?.verb ?? 'Reads'
  const waiting = v.loading && !h.example
  return { state, text, job, verb, steps, left, waiting, mine, its, call, itsPnl, itsWorst }
}
export type AnyStep = { at: number; job: JobKey; text: string; money?: number; skipped?: boolean; by?: 'claude' | 'rules' }

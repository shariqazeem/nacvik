'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { pct, usd } from '@/lib/client/format'
import { REAL_LIMITS } from '@/lib/live/limits'
import { PAST_TO_JUDGE, type ReadyCheck } from '@/lib/agent/readiness'
import { usePast } from '@/lib/client/agent'
import { Sheet } from '@/components/venue/bits'
import { HoldButton, signed } from '../bits'
import { exPairs, EX_PAST, useHx } from '../state'
import { Cells, Gauge, Its, Lab, Loud, Open, Spark, States, Ticks } from './kit'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const andList = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

/**
 * Where your agent is, and the one thing that moves it.
 * - Learning: what it learns from and what it needs next, in its own words; on the Agent page, its checks too.
 * - Ready: "I'm ready.", the evidence behind it, and a hold to unlock it.
 * - Trading: what it may do with your balance, asking you first or not, and one tap to take it back.
 */
export function StateSec({ full = false, onPast, onEdit }: { full?: boolean; onPast?: () => void; onEdit?: () => void }) {
  if (full) return <StateFull onPast={onPast} onEdit={onEdit} />
  return <StateCompact />
}

function StateCompact() {
  const h = useHx()
  const { v } = h
  const r = h.ready
  const rd = h.readiness
  const lim = v.real.mine.now
  const ex = h.example
  const per = ex ? 25 : v.real.size.perTradeUsd
  const lev = Math.min(v.real.limits.maxLeverage, lim.maxLeverage)
  // Bounds, not estimates: your limit a trade on this account, and its day stop as the server holds it.
  const equity = ex ? h.balance || 25 : (v.real.account?.equity ?? 0)
  const oneTrade = equity * lim.riskPct
  const aDay = ex ? Math.min(REAL_LIMITS.dailyLossUsd ?? 10, equity * lim.dailyPct) : v.real.today.agentStopUsd
  const inh = h.learned?.inherited ?? null
  const blocked = r.state === 'ready' ? h.lockedFor('agent') : null
  const rec = rd?.practice.recent
  // Where: your pairs, and any pair where its practice of your strategy holds up (lib/agent/pairs.ts).
  const own = (h.learned?.strategy?.markets ?? []).map(m => m.symbol)
  const earned = (ex ? exPairs(rd?.practice.n ?? 10) : (v.me?.agent.pairs ?? [])).filter(p => p.earned && !own.includes(p.symbol)).map(p => p.symbol)
  const where = own.length ? `, on ${andList(own)}${earned.length ? `, and on ${andList(earned)}, where its practice holds up` : ''}` : ''
  const said =
    rd && rec
      ? `I learned ${inh && inh.keep === 'theirs' ? `${inh.name}’s strategy` : `your strategy from ${plural(rd.yours, 'trade')}${rd.marks ? ` and ${plural(rd.marks, 'mark')}` : ''}`}, and practised it ${plural(rd.practice.n, 'time')}: the last ${rec.n} won ${rec.wins}, ${signed(rec.pnl)} after fees.${rd.past && rd.past.trades >= PAST_TO_JUDGE ? ` On the last ${rd.past.days} days of prices my rules made ${signed(rd.past.pnl)}.` : ''}`
      : null

  return (
    <div className="k-sec" data-agent-state={r.state}>
      <States state={r.state} />
      {r.state === 'ready' ? (
        <div className="mt-3.5" data-ready-card>
          <p className="flex items-center gap-2 text-[19px] leading-[24px] font-bold">
            <Its /> I’m ready.
          </p>
          {said && <p className="mt-1.5 text-[14px] leading-[19px]" style={{ color: 'var(--ink-2)' }}>{said}</p>}
          {blocked ? (
            <p className="mt-3 text-[13.5px] leading-[18px]" style={{ color: 'var(--ink-2)' }} role="status" data-unlock-blocked>
              {blocked}
            </p>
          ) : (
            <>
              {/* The worst case before you hand it money: one trade at its stop, and a day, in dollars. */}
              <div className="mt-3 grid grid-cols-2 gap-3" data-unlock-worst>
                <div>
                  <p className="k-small">One trade, at its stop</p>
                  <p className="k-num text-[15px] font-semibold" style={{ color: 'var(--down)' }}>
                    at most −{usd(oneTrade)}
                  </p>
                </div>
                <div>
                  <p className="k-small">A day</p>
                  <p className="k-num text-[15px] font-semibold" style={{ color: 'var(--down)' }}>
                    it stops at −{usd(aDay)}
                  </p>
                </div>
              </div>
              <HoldButton label="Hold to unlock" onDone={() => h.setSeat('agent')} className="k-btn w-full mt-3" data-unlock="1" />
              <button type="button" className="k-btn sm q w-full mt-2" onClick={() => h.setSeat('together')} data-unlock-ask>
                Unlock, and ask me before each trade
              </button>
            </>
          )}
          <p className="k-small mt-2">
            It trades your balance on its own{where}: {per != null ? `up to $${per} a trade to start` : 'your size'}, {lev}× at most, a stop on every order, inside your limits ({pct(lim.riskPct, { dp: 0 })} a trade, −{pct(lim.dailyPct, { dp: 0 })} a day). With real money it trades only rules its practice has proved. One tap takes it back. {rd?.past ? 'Practice and past prices' : 'Its practice'}, not a promise.
          </p>
        </div>
      ) : r.state === 'trading' ? (
        <div className="mt-2.5" data-trading>
          <div className="flex items-start justify-between gap-3">
            <p className="text-[14px] leading-[19px] min-w-0">
              <b>{r.asks ? 'It asks before each trade.' : 'It trades your balance.'}</b>{' '}
              <span style={{ color: 'var(--ink-3)' }}>
                {per != null ? `Up to $${per} a trade` : 'Your size'}, {lev}× at most, inside your limits. It keeps learning.
              </span>
            </p>
            <button type="button" className="k-btn sm line shrink-0" onClick={() => h.setSeat('you')} data-takeback>
              Take it back
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-2.5" data-learning>
          <div className="flex items-start justify-between gap-3">
            <p className="text-[14px] leading-[19px] min-w-0">
              <b>It learns from what you do.</b> <span style={{ color: 'var(--ink-3)' }}>It practises with practice money, on live prices.</span>
            </p>
            <span className="k-small k-num whitespace-nowrap shrink-0" data-learning-count>
              {r.count}
            </span>
          </div>
          <p className="mt-2 flex items-start gap-2 text-[13.5px] leading-[18px]" style={{ color: 'var(--ink-2)' }} data-agent-says>
            <span className="mt-[3px] shrink-0">
              <Its />
            </span>
            <span>{r.next}</span>
          </p>
        </div>
      )}
    </div>
  )
}

const dateOf = (sec: number) => new Date(sec * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/** One ready check as a row: its ring, its name and its figure. A tap opens its words. */
function CheckRow({ c, extra, since }: { c: ReadyCheck; extra?: ReactNode; since?: string | null }) {
  return (
    <Open
      data={c.key}
      head={
        <>
          <i className={c.ok ? 'k-cm ok' : 'k-cm'} role="img" aria-label={c.ok ? 'Holds' : 'Not yet'} />
          <span className="flex-1 min-w-0 truncate" style={{ fontWeight: c.ok ? 600 : 540, color: c.ok ? 'var(--ink)' : 'var(--ink-2)' }}>
            {c.short}
          </span>
          {extra}
          <span className="k-num font-[640] whitespace-nowrap" style={{ color: c.ok ? 'var(--ink)' : 'var(--ink-3)' }}>
            {c.sv}
          </span>
        </>
      }
      words={`${c.text}: ${c.v}${c.s ? ` · ${c.s}` : ''}${since ? ` · since ${since}` : ''}.`}
    />
  )
}

/**
 * Where your agent is, on the Agent page (17 Dec, the clean round): the three states, then its ready checks as its
 * ring cut into arcs, one loud count and one row a check, each opening its words. Ready adds the worst case in
 * dollars and Hold to unlock; Trading, Take it back and the ask-first switch. Its sentences wait one tap away:
 * "Why not yet" opens what it needs next, in its own words.
 */
function StateFull({ onPast, onEdit }: { onPast?: () => void; onEdit?: () => void }) {
  const h = useHx()
  const { v } = h
  const r = h.ready
  const rd = h.readiness
  const lim = v.real.mine.now
  const ex = h.example
  const per = ex ? 25 : v.real.size.perTradeUsd
  const lev = Math.min(v.real.limits.maxLeverage, lim.maxLeverage)
  const equity = ex ? h.balance || 25 : (v.real.account?.equity ?? 0)
  const oneTrade = equity * lim.riskPct
  const aDay = ex ? Math.min(REAL_LIMITS.dailyLossUsd ?? 10, equity * lim.dailyPct) : v.real.today.agentStopUsd
  const inh = h.learned?.inherited ?? null
  const blocked = r.state === 'ready' ? h.lockedFor('agent') : null
  const rec = rd?.practice.recent
  const own = (h.learned?.strategy?.markets ?? []).map(m => m.symbol)
  const earned = (ex ? exPairs(rd?.practice.n ?? 10) : (v.me?.agent.pairs ?? [])).filter(p => p.earned && !own.includes(p.symbol)).map(p => p.symbol)
  const where = own.length ? `, on ${andList(own)}${earned.length ? `, and on ${andList(earned)}, where its practice holds up` : ''}` : ''
  const said =
    rd && rec
      ? `I learned ${inh && inh.keep === 'theirs' ? `${inh.name}’s strategy` : `your strategy from ${plural(rd.yours, 'trade')}${rd.marks ? ` and ${plural(rd.marks, 'mark')}` : ''}`}, and practised it ${plural(rd.practice.n, 'time')}: the last ${rec.n} won ${rec.wins}, ${signed(rec.pnl)} after fees.${rd.past && rd.past.trades >= PAST_TO_JUDGE ? ` On the last ${rd.past.days} days of prices my rules made ${signed(rd.past.pnl)}.` : ''}`
      : null
  const past = usePast()
  const run = ex ? EX_PAST : past.data?.state === 'ok' ? past.data.run : null
  const first = ex || inh ? null : (v.me?.you.closed ?? []).reduce<number | null>((m, p) => (p.opened_at != null && (m == null || p.opened_at < m) ? p.opened_at : m), null)
  const [why, setWhy] = useState(false)
  const checks = rd?.checks ?? []
  const extra = (c: ReadyCheck) =>
    c.key === 'practised' ? <Ticks n={rd?.practice.toReady ?? 10} on={rd?.practice.n ?? 0} /> : c.key === 'past' && run && run.trades > 0 ? <Spark pts={run.curve} w={56} h={18} color={run.pnl >= 0 ? 'var(--up)' : 'var(--down)'} /> : undefined

  return (
    <div data-agent-state={r.state}>
      <div className="px-4 pt-3.5 pb-3.5">
        <States state={r.state} />
        {r.state === 'trading' ? (
          <>
            <div className="mt-3 flex items-center justify-between gap-3" data-trading>
              <span className="text-[15px] leading-[20px] font-semibold min-w-0">{r.asks ? 'It asks before each trade' : 'It trades your balance'}</span>
              <button type="button" className="k-btn sm line shrink-0" onClick={() => h.setSeat('you')} data-takeback>
                Take it back
              </button>
            </div>
            <div className="mt-2.5 flex items-center justify-between gap-3" data-ask-first>
              <span className="text-[13.5px] leading-[18px]" style={{ color: 'var(--ink-2)' }}>
                Ask me before each trade
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={r.asks}
                className="k-chip k-hit press"
                style={r.asks ? { boxShadow: 'inset 0 0 0 1px var(--ink)', color: 'var(--ink)', fontWeight: 660 } : undefined}
                onClick={() => h.setSeat(r.asks ? 'agent' : 'together')}
                data-ask-switch
              >
                {r.asks ? 'On' : 'Off'}
              </button>
            </div>
          </>
        ) : rd && checks.length ? (
          <div className="mt-3.5 grid grid-cols-[76px_minmax(0,1fr)_auto] items-center gap-3.5" data-ready-gauge={`${rd.done}/${checks.length}`}>
            <Gauge oks={checks.map(c => c.ok)} />
            <div className="min-w-0">
              <Loud m>
                {rd.done} of {checks.length}
              </Loud>
              <Lab className="block mt-0.5">checks hold</Lab>
            </div>
            {r.state === 'learning' && r.next && (
              <button type="button" className="k-chip k-hit press" onClick={() => setWhy(true)} data-why-not-yet>
                Why not yet <i className="k-chev r" aria-hidden />
              </button>
            )}
          </div>
        ) : r.next ? (
          <p className="mt-3 flex items-start gap-2 text-[14px] leading-[19px]" style={{ color: 'var(--ink-2)' }} data-agent-says>
            <span className="mt-[4px] shrink-0">
              <Its />
            </span>
            <span>{r.next}</span>
          </p>
        ) : null}
      </div>

      {r.state !== 'trading' && checks.length > 0 && (
        <div role="list" style={{ borderTop: '1px solid var(--line)' }} data-checks>
          {checks.map(c => (
            <CheckRow key={c.key} c={c} extra={extra(c)} since={c.key === 'learned' && first != null ? dateOf(first) : null} />
          ))}
        </div>
      )}

      {r.state === 'ready' && (
        <div data-ready-card>
          {blocked ? (
            <p className="px-4 py-3 text-[13.5px] leading-[18px]" style={{ color: 'var(--ink-2)' }} role="status" data-unlock-blocked>
              {blocked}
            </p>
          ) : (
            <>
              <Cells
                className="border-b"
                items={[
                  { key: 'one', l: 'One trade, at its stop', v: `at most −${usd(oneTrade)}`, tone: 'var(--down)' },
                  { key: 'day', l: 'A day', v: `stops at −${usd(aDay)}`, tone: 'var(--down)' },
                ]}
              />
              <div className="px-4 pt-3 pb-3.5">
                <p className="text-[14px] leading-[19px] font-semibold">It trades your real USDC. One tap takes it back.</p>
                <HoldButton label="Hold to unlock" onDone={() => h.setSeat('agent')} className="k-btn w-full mt-3" data-unlock="1" />
                <button type="button" className="k-btn sm q w-full mt-2" onClick={() => h.setSeat('together')} data-unlock-ask>
                  Unlock, and ask me before each trade
                </button>
                <p className="k-small mt-2">{rd?.past ? 'Practice and past prices' : 'Its practice'}, not a promise.</p>
              </div>
            </>
          )}
          {said && (
            <Open
              data="ready-words"
              head={
                <>
                  <Its />
                  <span className="flex-1">Its words</span>
                </>
              }
              words={
                <>
                  <b style={{ color: 'var(--ink)' }}>I’m ready.</b> {said}
                </>
              }
            />
          )}
          <Open
            data="ready-terms"
            head={<span className="flex-1">Its terms</span>}
            words={`It trades your balance on its own${where}: ${per != null ? `up to $${per} a trade to start` : 'your size'}, ${lev}× at most, a stop on every order, inside your limits (${pct(lim.riskPct, { dp: 0 })} a trade, −${pct(lim.dailyPct, { dp: 0 })} a day). With real money it trades only rules its practice has proved. One tap takes it back. ${rd?.past ? 'Practice and past prices' : 'Its practice'}, not a promise.`}
          />
        </div>
      )}

      <Sheet open={why} onClose={() => setWhy(false)} title={<Lab className="flex items-center gap-2"><Its /> Its words</Lab>}>
        <p className="text-[17px] leading-[24px] font-[560]" data-why-words>
          {r.next}
        </p>
        <div className="flex gap-2.5 mt-4">
          {h.learned?.strategy ? (
            <>
              <button type="button" className="k-btn line flex-1" onClick={() => (setWhy(false), onPast?.())} data-why-past>
                Past prices
              </button>
              <button type="button" className="k-btn line flex-1" onClick={() => (setWhy(false), onEdit?.())} data-why-edit>
                Edit its rules
              </button>
            </>
          ) : (
            <Link href="/trade" className="k-btn flex-1" onClick={() => setWhy(false)}>
              Make a trade
            </Link>
          )}
        </div>
      </Sheet>
    </div>
  )
}

'use client'

import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { pct, usd } from '@/lib/client/format'
import { REAL_LIMITS } from '@/lib/live/limits'
import { oddsWords, PAST_TO_JUDGE, type ReadyCheck } from '@/lib/agent/readiness'
import { usePast } from '@/lib/client/agent'
import { Sheet } from '@/components/venue/bits'
import { HoldButton, signed } from '../bits'
import { exPairs, EX_PAST, useHx } from '../state'
import { Cells, Gauge, Its, Lab, LuckBar, Loud, Open, Spark, States, Ticks } from './kit'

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

/**
 * The Desk's form (17 Dec): your agent in one row. Its ring with the checks that hold, where it is and its counts, and
 * the one thing to do: open the Agent page, Unlock when it's ready, Take it back while it trades.
 */
function StateCompact() {
  const h = useHx()
  const { v } = h
  const r = h.ready
  const rd = h.readiness
  const ex = h.example
  const per = ex ? 25 : v.real.size.perTradeUsd
  const checks = rd?.checks ?? []
  const oks = checks.length ? checks.map(c => c.ok) : [false, false, false, false]
  const done = checks.filter(c => c.ok).length
  const label = r.state === 'trading' ? 'Trading' : r.state === 'ready' ? 'Ready' : 'Learning'
  const sub =
    r.state === 'trading'
      ? `${per != null ? `up to $${per} a trade` : 'your size'}${r.asks ? ' · asks you first' : ''}`
      : r.state === 'ready'
        ? `${done} of ${checks.length} checks hold`
        : rd && rd.practice.n >= rd.practice.toReady
          ? `${done} of ${checks.length || 4} checks · luck ${rd.luck.pot >= 2 ? oddsWords(rd.luck.pot) : 'not beaten'}, ready at 1 in ${rd.luck.odds}`
          : `${done} of ${checks.length || 4} checks · ${rd?.practice.n ?? 0} of ${rd?.practice.toReady ?? 10} practice`
  return (
    <div className="k-sec" data-agent-state={r.state}>
      <div className="flex items-center gap-3.5">
        <button type="button" className="min-w-0 flex-1 flex items-center gap-3.5 text-left press" onClick={() => h.go('agent')} aria-label={`Your agent: ${label}. The Agent page`} data-agent-row>
          <span className="shrink-0">
            <Gauge oks={oks} size={46} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[16px] leading-[20px] font-[720]">{label}</span>
            <span className="block k-small k-num mt-0.5 truncate">{sub}</span>
            {r.state === 'learning' && rd && (
              <span className="block mt-1.5 max-w-[180px]">
                {rd.practice.n >= rd.practice.toReady ? <LuckBar pot={rd.luck.pot} odds={rd.luck.odds} /> : <Ticks n={rd.practice.toReady ?? 10} on={rd.practice.n} />}
              </span>
            )}
          </span>
        </button>
        {r.state === 'trading' ? (
          <button type="button" className="k-btn md line shrink-0" onClick={() => h.setSeat('you')} data-takeback>
            Take it back
          </button>
        ) : r.state === 'ready' ? (
          <button type="button" className="k-btn md shrink-0" onClick={() => h.go('agent')} data-unlock-go>
            Unlock
          </button>
        ) : (
          <i className="k-chev r mr-1" aria-hidden />
        )}
      </div>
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
      ? `I learned ${inh && inh.keep === 'theirs' ? `${inh.name}’s strategy` : `your strategy from ${plural(rd.yours, 'trade')}${rd.marks ? ` and ${plural(rd.marks, 'mark')}` : ''}`}, and practised it ${plural(rd.practice.n, 'time')}. Luck alone gets that far at most ${oddsWords(rd.luck.pot).replace('1 in', '1 time in')}.${rd.past && rd.past.trades >= PAST_TO_JUDGE ? ` On the last ${rd.past.days} days of prices my rules made ${signed(rd.past.pnl)}.` : ''}`
      : null
  const past = usePast()
  const run = ex ? EX_PAST : past.data?.state === 'ok' ? past.data.run : null
  const first = ex || inh ? null : (v.me?.you.closed ?? []).reduce<number | null>((m, p) => (p.opened_at != null && (m == null || p.opened_at < m) ? p.opened_at : m), null)
  const [why, setWhy] = useState(false)
  const checks = rd?.checks ?? []
  const extra = (c: ReadyCheck) =>
    c.key === 'practised' ? (
      <Ticks n={rd?.practice.toReady ?? 10} on={rd?.practice.n ?? 0} />
    ) : c.key === 'holds' && rd ? (
      <span className="block w-[56px]">
        <LuckBar pot={rd.luck.pot} odds={rd.luck.odds} />
      </span>
    ) : c.key === 'past' && run && run.trades > 0 ? <Spark pts={run.curve} w={56} h={18} color={run.pnl >= 0 ? 'var(--up)' : 'var(--down)'} /> : undefined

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

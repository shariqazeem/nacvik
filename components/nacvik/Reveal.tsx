'use client'

import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { CountUp } from '../motion'
import { cx, tone } from './bits'
import { Its, Lab, Loud, Open } from './desk/kit'

/**
 * A read of someone's trades, in three stages (17 Dec, the clean round), shared by Read your trades (/read) and the
 * read after you connect: the fills counting in with one mark each, then the result after fees drawn trade by trade,
 * what pays and what costs, and the rules its agent would start from. Its sentences open on a tap.
 */

export type TradeResult = { id: number; symbol: string; pnl: number; at: number }
export type Find = { title: string; detail?: string; impact: number; trades: number[] }
export type FirstRule = { key: string; text: string; why?: string; impact?: number }
export type ReadStage = 'fills' | 'orders' | 'trades'

/** Dollars for a read: whole dollars from $100 up, with separators; cents below, where they matter. */
export const money = (n: number) => {
  const a = Math.abs(n)
  const sign = n > 0.005 ? '+' : n < -0.005 ? '−' : ''
  return a >= 100 ? `${sign}$${Math.round(a).toLocaleString('en-US')}` : `${sign}$${a.toFixed(2)}`
}

const reduced = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
const MARKS = 204

// ---- 1. reading: the count, one mark a fill, and the step the server is on ---------------------------------------

export function Reading({ who, fills, stage, wait }: { who: ReactNode; fills: number; stage: ReadStage; wait: string | null }) {
  const steps: [ReadStage, string][] = [
    ['fills', 'Fills'],
    ['orders', 'Orders'],
    ['trades', 'Trades'],
  ]
  const at = steps.findIndex(s => s[0] === stage)
  const on = Math.min(MARKS, fills)
  return (
    <div data-read-reading>
      <Lab className="flex items-center gap-2">
        <i className="k-live" aria-hidden /> Reading <span style={{ textTransform: 'none', letterSpacing: 0 }}>{who}</span>
      </Lab>
      <div className="mt-3" data-read-fills>
        <Loud className="xxl">
          <CountUp value={fills} />
        </Loud>
      </div>
      <Lab className="block mt-1.5">{fills === 1 ? 'Fill' : 'Fills'}, newest first</Lab>
      <div className="k-marks mt-5" aria-hidden>
        {Array.from({ length: MARKS }, (_, i) => (
          <i key={i} className={i < on ? 'on' : undefined} />
        ))}
      </div>
      <div className="flex items-center gap-5 mt-5 text-[15px]" data-read-steps>
        {steps.map(([k, l], i) => (
          <span key={k} className="flex items-center gap-2" style={{ color: i <= at ? 'var(--ink)' : 'var(--ink-3)', fontWeight: i === at ? 660 : 500 }} data-step={k} data-on={i <= at ? '1' : undefined}>
            <i className={cx('k-cm', i <= at && 'ok')} aria-hidden /> {l}
          </span>
        ))}
      </div>
      <p className="k-small mt-3 min-h-[18px]" data-read-waitline>
        {wait ?? ''}
      </p>
    </div>
  )
}

// ---- 2. the result: counting as the line draws, one step a trade ---------------------------------------------------

function useDraw(n: number, run: boolean): number {
  const [k, setK] = useState(() => (reduced() ? n : 0))
  useEffect(() => {
    if (!run || !n || reduced()) {
      setK(n)
      return
    }
    setK(0)
    const ms = Math.min(2400, 500 + n * 70)
    let raf = 0
    const t0 = performance.now()
    const tick = () => {
      const p = Math.min(1, (performance.now() - t0) / ms)
      // Ease out, so the last trades settle rather than stop.
      setK(n * (1 - (1 - p) ** 2))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [n, run])
  return k
}

const H = 168
const PAD = 14

/** The result after fees, the line of it trade by trade (the two biggest tagged), and one tick a trade. */
export function ResultBlock({ net, results, wins, ringed, onDrawn }: { net: number; results: TradeResult[]; wins: number; ringed: number[]; onDrawn?: () => void }) {
  const n = results.length
  const k = useDraw(n, true)
  const done = k >= n
  useEffect(() => {
    if (done) onDrawn?.()
  }, [done]) // eslint-disable-line react-hooks/exhaustive-deps

  const geo = useMemo(() => {
    const cum = [0]
    for (const r of results) cum.push(cum[cum.length - 1] + r.pnl)
    const lo = Math.min(0, ...cum)
    const hi = Math.max(0, ...cum)
    const span = hi - lo || 1
    const x = (i: number) => (n ? 8 + (i / n) * 984 : 0)
    const y = (v: number) => PAD + (1 - (v - lo) / span) * (H - PAD * 2)
    const big = new Set([...results].map((r, i) => ({ i, a: Math.abs(r.pnl) })).sort((a, b) => b.a - a.a).slice(0, 2).map(r => r.i))
    return { cum, x, y, big }
  }, [results, n])

  // The line up to where the draw is: whole steps, then part of the next.
  const whole = Math.floor(k)
  let d = `M${geo.x(0)},${geo.y(0)}`
  for (let i = 1; i <= whole && i <= n; i++) d += ` L${geo.x(i)},${geo.y(geo.cum[i])}`
  if (whole < n) {
    const f = k - whole
    const v = geo.cum[whole] + (geo.cum[whole + 1] - geo.cum[whole]) * f
    d += ` L${geo.x(whole + f)},${geo.y(v)}`
  }
  const shown = whole >= n ? net : geo.cum[whole] + (geo.cum[Math.min(n, whole + 1)] - geo.cum[whole]) * (k - whole)
  const dots = n <= 120
  const byId = new Map(results.map((r, i) => [r.id, i]))
  const lost = n - wins
  const pos = (i: number): CSSProperties => ({ left: `${(geo.x(i + 1) / 1000) * 100}%`, top: `${(geo.y(geo.cum[i + 1]) / H) * 100}%` })

  return (
    <div data-read-result-block>
      <Loud tone={done ? tone(net) : tone(shown)} className="xl">
        <span data-read-net>{money(n ? shown : net)}</span>
      </Loud>
      <Lab className="block mt-1">After fees</Lab>
      {n > 0 && (
        <>
          <div className="relative mt-3 h-[168px] lg:h-[260px]" data-read-line>
            <svg viewBox={`0 0 1000 ${H}`} preserveAspectRatio="none" className="absolute inset-0 w-full h-full overflow-visible" aria-hidden>
              <line x1="0" x2="1000" y1={geo.y(0)} y2={geo.y(0)} stroke="var(--line)" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
              <path d={d} fill="none" stroke="var(--ink)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              {dots &&
                results.map((r, i) =>
                  i < whole ? (
                    <line key={r.id} x1={geo.x(i + 1)} x2={geo.x(i + 1)} y1={geo.y(geo.cum[i + 1])} y2={geo.y(geo.cum[i + 1])} stroke={r.pnl >= 0 ? 'var(--up)' : 'var(--down)'} strokeWidth={n > 50 ? 5 : 7} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                  ) : null,
                )}
            </svg>
            {results.map((r, i) => {
              if (!geo.big.has(i) || i >= whole) return null
              const right = geo.x(i + 1) > 720
              const high = geo.y(geo.cum[i + 1]) < 30
              return (
                <span key={`t${r.id}`} className="k-tag" style={{ ...pos(i), color: tone(r.pnl), transform: `translate(${right ? 'calc(-100% - 10px)' : '10px'}, ${high ? '4px' : '-120%'})` }} data-read-tag>
                  {r.symbol} {money(r.pnl)}
                </span>
              )
            })}
            {done &&
              ringed.map(id => {
                const i = byId.get(id)
                return i == null ? null : <span key={`r${id}`} className="k-ringed" style={pos(i)} data-read-ringed />
              })}
          </div>
          {n <= 80 ? (
            <div className="flex gap-[3px] mt-3" aria-hidden data-read-ticks>
              {results.map((r, i) => (
                <i key={r.id} className="block h-[12px] flex-1 rounded-[1.5px]" style={{ background: i < whole ? (r.pnl > 0 ? 'var(--up)' : 'var(--down)') : 'var(--line)', transition: 'background .2s ease' }} />
              ))}
            </div>
          ) : (
            <div className="k-split mt-3" aria-hidden data-read-ticks>
              <span style={{ flex: wins || 0.0001, background: 'var(--up)' }} />
              <span style={{ flex: lost || 0.0001, background: 'var(--down)' }} />
            </div>
          )}
          <div className="flex justify-between mt-1.5 text-[14px] font-[640] k-num">
            <span style={{ color: 'var(--up)' }}>{wins} won</span>
            <span style={{ color: 'var(--down)' }}>{lost} lost</span>
          </div>
        </>
      )}
    </div>
  )
}

// ---- 3. what pays, what costs, its first rules, its words ----------------------------------------------------------

function FindRow({ f, label, k }: { f: Find; label: string | null; k: number }) {
  const pays = f.impact > 0
  return (
    <div className="k-land" style={{ '--k': k } as CSSProperties} data-read-find={pays ? 'pays' : 'costs'}>
      <Open
        flush hClassName="gap-3"
        head={
          <>
            <span className="k-lab w-[52px] shrink-0" style={{ color: pays ? 'var(--up)' : 'var(--down)' }}>
              {label ?? ''}
            </span>
            <span className="flex-1 min-w-0 font-semibold leading-[19px] py-2.5">{f.title}</span>
            <span className="k-small whitespace-nowrap">{f.trades.length === 1 ? '1 trade' : `${f.trades.length} trades`}</span>
            <span className="k-num font-[680] w-[76px] text-right" style={{ color: tone(f.impact) }}>
              {money(f.impact)}
            </span>
          </>
        }
        words={f.detail}
      />
    </div>
  )
}

export function Findings({ best, mistakes, landed }: { best: Find[]; mistakes: Find[]; landed: boolean }) {
  if (!landed || (!best.length && !mistakes.length)) return null
  const rows = [...best.slice(0, 2).map((f, i) => ({ f, label: i === 0 ? 'Pays' : null })), ...mistakes.slice(0, 2).map((f, i) => ({ f, label: i === 0 ? 'Costs' : null }))]
  return (
    <div style={{ borderTop: '1px solid var(--line)' }} data-read-findings>
      {rows.map((r, i) => (
        <FindRow key={`${r.f.title}-${i}`} f={r.f} label={r.label} k={i} />
      ))}
    </div>
  )
}

export function FirstRules({ rules, needed, k0 = 0 }: { rules: FirstRule[]; needed: number; k0?: number }) {
  return (
    <div className="k-land mt-5" style={{ '--k': k0 } as CSSProperties} data-read-rules>
      <Lab className="flex items-center gap-2 pb-2">
        <Its /> Its first rules
      </Lab>
      {rules.length ? (
        <div style={{ borderTop: '1px solid var(--line)' }}>
          {rules.map(r => (
            <Open
              key={r.key}
              flush
              head={
                <>
                  <span className="flex-1 min-w-0 font-semibold">{r.text}</span>
                  {r.impact != null && (
                    <span className="k-num font-[640]" style={{ color: r.impact > 0 ? 'var(--up)' : 'var(--ink-3)' }}>
                      {money(r.impact)}
                    </span>
                  )}
                </>
              }
              words={r.why}
            />
          ))}
        </div>
      ) : (
        <p className="text-[15px] font-semibold py-3" style={{ borderTop: '1px solid var(--line)' }} data-read-rules-need>
          {needed === 1 ? '1 more trade' : `${needed} more trades`}, and it writes rules.
        </p>
      )}
    </div>
  )
}

export function ItsWords({ sentence }: { sentence: string | null }) {
  if (!sentence) return null
  return (
    <Open
      data="read-words"
      flush
      className="mt-1"
      head={
        <span className="flex-1 flex items-center gap-2 font-semibold">
          <Its /> Its words
        </span>
      }
      words={sentence}
      big
    />
  )
}

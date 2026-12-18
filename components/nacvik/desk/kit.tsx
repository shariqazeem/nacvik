'use client'

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { cx } from '../bits'
import { MY_DEFAULTS } from '@/lib/live/limits'
import { shortOf } from '@/lib/agent/stepshort'

/**
 * The desk kit (13 Dec). A dot is you, a ring is your agent, and together they are the mark. One record of what
 * each of you did, one switch for what it may do, and one loud thing a screen, which is always a number.
 * The styles live in globals.css under `.k-`.
 */

export type StepN = 0 | 1 | 2 | 3

/**
 * Which lines arrived after the list first showed with something in it: those slide down from under the
 * section label (`.k-rec.fresh`), so a live record shows where its new line came from. The first lines the
 * list loads with never move.
 */
export function useFresh(keys: string[]): (key: string) => boolean {
  const seen = useRef<Set<string> | null>(null)
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set())
  const sig = keys.join('\u0001')
  useEffect(() => {
    if (!seen.current) {
      if (keys.length) seen.current = new Set(keys)
      return
    }
    const add = keys.filter(k => !seen.current!.has(k))
    if (!add.length) return
    for (const k of add) seen.current.add(k)
    setFresh(new Set(add))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig])
  return (key: string) => fresh.has(key)
}
export type Who = 'you' | 'it' | 'both'

export const You = ({ title }: { title?: string }) => <i className="k-you" aria-hidden={!title} aria-label={title} role={title ? 'img' : undefined} />
export const Its = ({ title }: { title?: string }) => <i className="k-its" aria-hidden={!title} aria-label={title} role={title ? 'img' : undefined} />
export const Both = () => (
  <span className="k-both" aria-hidden>
    <i className="k-you" />
    <i className="k-its" />
  </span>
)
export function WhoMark({ who }: { who: Who }) {
  return who === 'you' ? <You /> : who === 'it' ? <Its /> : <Both />
}

/** The mark: your dot and its ring, no face. */
export function Mark({ size = 13 }: { size?: number }) {
  return (
    <span className="inline-flex items-center shrink-0" style={{ gap: Math.round(size * 0.23) }} aria-hidden>
      <span className="block rounded-full" style={{ width: size, height: size, background: 'var(--ink)' }} />
      <span className="block rounded-full" style={{ width: size, height: size, boxShadow: `inset 0 0 0 ${Math.max(2, size * 0.27)}px var(--agent)` }} />
    </span>
  )
}

export const ExTag = () => <span className="k-ex">EXAMPLE</span>

export function Lab({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <span className={cx('k-lab', className)} style={style}>
      {children}
    </span>
  )
}

/** A section's label, with a grey note at the right. */
export function Hd({ l, r, className }: { l: ReactNode; r?: ReactNode; className?: string }) {
  return (
    <div className={cx('k-hd', className)}>
      <span className="k-lab">{l}</span>
      {r != null && <span className="k-small text-right">{r}</span>}
    </div>
  )
}

/** One line of the record: when, who, what, and what it made or cost. */
export function Rec({
  t,
  who,
  children,
  v,
  tone,
  why,
  acts,
  fresh = false,
  className,
}: {
  t?: string | null
  who: Who
  children: ReactNode
  v?: ReactNode
  tone?: string
  why?: ReactNode
  acts?: ReactNode
  fresh?: boolean
  className?: string
}) {
  return (
    <div className={cx('k-rec', t == null && 'nt', fresh && 'fresh', className)} role="listitem">
      {t != null && <span className="t">{t}</span>}
      <span className="w">
        <WhoMark who={who} />
      </span>
      <span className="x">
        {children}
        {why ? <span className="why">{why}</span> : null}
        {acts ? <span className="acts">{acts}</span> : null}
      </span>
      <span className="v" style={tone ? { color: tone } : undefined}>
        {v}
      </span>
    </div>
  )
}

export const STATE_NAMES = ['Learning', 'Ready', 'Trading'] as const
export type AgentState = 'learning' | 'ready' | 'trading'

/**
 * Where your agent is, as one line of three: Learning (it learns from you and practises), Ready (it says so, on its
 * evidence) and Trading (you unlocked it). The state it's in is filled, with its ring; the ones behind it are ink.
 * Nothing here is a control: Ready is its call, Trading is the Unlock under it.
 */
export function States({ state, className, onPick }: { state: AgentState; className?: string; onPick?: (i: number) => void }) {
  const i = state === 'learning' ? 0 : state === 'ready' ? 1 : 2
  return (
    <div className={cx('k-auto three', className)} role={onPick ? 'group' : 'list'} aria-label="Where your agent is" data-states={state}>
      <span className="k-fill" style={{ left: `${(i * 100) / 3}%` }} aria-hidden />
      {STATE_NAMES.map((n, k) =>
        onPick ? (
          <button key={n} type="button" onClick={() => onPick(k)} aria-current={k === i ? 'step' : undefined} className={cx('press', k === i ? 'on' : k < i ? 'done' : '')} data-state={n.toLowerCase()}>
            {k === i && <Its />}
            {n}
          </button>
        ) : (
          <span key={n} role="listitem" aria-current={k === i ? 'step' : undefined} className={k === i ? 'on' : k < i ? 'done' : ''} data-state={n.toLowerCase()}>
            {k === i && <Its />}
            {n}
          </span>
        ),
      )}
    </div>
  )
}

/** Its ready checks, one line each: what it needs, where that stands, and its ring filled once it holds. */
export function Checks({ checks, className }: { checks: { key: string; ok: boolean; text: string; v: string; s?: string }[]; className?: string }) {
  return (
    <div className={cx('k-checks', className)} role="list" data-checks>
      {checks.map(c => (
        <div key={c.key} role="listitem" className={c.ok ? 'ok' : undefined} data-check={c.key} data-ok={c.ok ? '1' : '0'}>
          <i className="m" role="img" aria-label={c.ok ? 'Holds' : 'Not yet'} />
          <span className="min-w-0">
            <span className="t">{c.text}</span>
            {c.s && <span className="s">{c.s}</span>}
          </span>
          <span className="v">{c.v}</span>
        </div>
      ))}
    </div>
  )
}

/** Two or three figures in a row, hairlines between. */
export function Cells({ items, className }: { items: { l: ReactNode; v: ReactNode; s?: ReactNode; tone?: string; key?: string }[]; className?: string }) {
  return (
    <div className={cx('k-cells', className)} style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
      {items.map((c, i) => (
        <div key={c.key ?? i}>
          <span className="k-lab">{c.l}</span>
          <span className="v" style={c.tone ? { color: c.tone } : undefined}>
            {c.v}
          </span>
          {c.s != null && <span className="k-small block">{c.s}</span>}
        </div>
      ))}
    </div>
  )
}

/** An open trade: whose, what, where its stop is, and where it stands. */
export function PosRow({ who, m, s, v, tone, onClick }: { who: Who; m: ReactNode; s: ReactNode; v: ReactNode; tone?: string; onClick?: () => void }) {
  const body = (
    <>
      <span className="w">
        <WhoMark who={who} />
      </span>
      <span className="min-w-0">
        <span className="m">{m}</span>
        <span className="s">{s}</span>
      </span>
      <span className="v" style={tone ? { color: tone } : undefined}>
        {v}
      </span>
    </>
  )
  return onClick ? (
    <button type="button" onClick={onClick} className="k-pos w-full text-left press">
      {body}
    </button>
  ) : (
    <div className="k-pos">{body}</div>
  )
}

/** A rule it trades by: the rule, where it came from, and its dollar record. `flush`: no side padding, inside a padded column. */
export function RuleRow({ r, f, v, tone, flush = false }: { r: ReactNode; f?: ReactNode; v?: ReactNode; tone?: string; flush?: boolean }) {
  return (
    <div className={cx('k-rule', flush && 'flush')}>
      <span className="min-w-0">
        <span className="r">{r}</span>
        {f != null && <span className="f">{f}</span>}
      </span>
      <span className="v" style={tone ? { color: tone } : undefined}>
        {v}
      </span>
    </div>
  )
}

/** Hours and minutes, the record's clock. */
export function hm(sec: number) {
  const d = new Date(sec * 1000)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** The record's day headings: nothing for today, then Yesterday, then the date. */
export function dayOf(sec: number, now = Date.now() / 1000): string {
  const d = new Date(sec * 1000)
  const t = new Date(now * 1000)
  const start = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime() / 1000
  if (sec >= start) return ''
  if (sec >= start - 86400) return 'Yesterday'
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

/** "9 hours", "40 minutes", "2 days": how long you were away. */
export function awayFor(sec: number): string {
  const m = Math.max(1, Math.round(sec / 60))
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'}`
  return `${Math.round(h / 24)} days`
}

// ---- The clean round (17 Dec): a figure and a label, a shape for every count, one tap for its words. ----

/** The one large number of a screen: 44 px in the wide cut; `m`, 34 px, beside a gauge. */
export function Loud({ children, tone, m = false, className, style }: { children: ReactNode; tone?: string; m?: boolean; className?: string; style?: CSSProperties }) {
  return (
    <span className={cx('k-loud', m && 'm', className)} style={tone || style ? { ...style, ...(tone ? { color: tone } : {}) } : undefined}>
      {children}
    </span>
  )
}

/**
 * Its ready checks as its ring, cut into one arc a check. An arc turns magenta when its check holds; the ring stays
 * hollow, as its ring always is. The held arcs fill one after another on first view.
 */
export function Gauge({ oks, size = 76 }: { oks: boolean[]; size?: number }) {
  const n = Math.max(2, oks.length)
  const sw = size >= 60 ? 7 : 4.5
  const r = (size - sw) / 2
  const c = size / 2
  const gap = size >= 60 ? 10 : 18
  const pt = (a: number) => [c + r * Math.cos(((a - 90) * Math.PI) / 180), c + r * Math.sin(((a - 90) * Math.PI) / 180)]
  const arcs = Array.from({ length: n }, (_, i) => {
    const a0 = (i * 360) / n + gap / 2
    const a1 = a0 + 360 / n - gap
    const [x0, y0] = pt(a0)
    const [x1, y1] = pt(a1)
    return { ok: Boolean(oks[i]), d: `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}` }
  })
  let k = 0
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="k-gauge block shrink-0" role="img" aria-label={`${oks.filter(Boolean).length} of ${oks.length} checks hold`} data-gauge={oks.map(o => (o ? 1 : 0)).join('')}>
      {arcs.map((a, i) => (
        <path key={`b${i}`} d={a.d} fill="none" stroke="var(--line)" strokeWidth={sw} />
      ))}
      {arcs.map((a, i) => (a.ok ? <path key={`a${i}`} d={a.d} pathLength={1} className="on" fill="none" stroke="var(--agent)" strokeWidth={sw} style={{ '--k': k++ } as CSSProperties} /> : null))}
    </svg>
  )
}

/** One small mark a thing counted, filled as they happen: its practice trades toward ready. */
export function Ticks({ n, on }: { n: number; on: number }) {
  const lit = Math.max(0, Math.min(n, on))
  return (
    <span className="k-ticks" role="img" aria-label={`${lit} of ${n}`}>
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={i < lit ? 'on' : undefined} style={i < lit ? ({ '--k': i } as CSSProperties) : undefined} />
      ))}
    </span>
  )
}

/**
 * Its bet against luck on the way to ready (lib/agent/readiness.ts): the pot on a log scale, from 1 (where it starts)
 * to the odds it needs, so each step of the bar is the same multiple of evidence.
 */
export function LuckBar({ pot, odds = 20 }: { pot: number; odds?: number }) {
  const f = Math.max(0, Math.min(1, Math.log(Math.max(1, pot)) / Math.log(odds)))
  return (
    <span className="k-luck" role="img" aria-label={`${pot >= 2 ? `1 in ${Math.floor(pot)}` : 'Not past luck yet'}, ready at 1 in ${odds}`} data-luck={pot.toFixed(2)}>
      <i style={{ width: `${(f * 100).toFixed(1)}%` }} />
    </span>
  )
}

/** One bar in two parts of a whole: when price came to your marks, how often it turned and how often it went through. */
export function Split({ a, b, aTone = 'var(--ink)', bTone = 'color-mix(in srgb, var(--ink-3) 45%, transparent)' }: { a: number; b: number; aTone?: string; bTone?: string }) {
  const t = a + b || 1
  return (
    <span className="k-split" role="img" aria-label={`${a} and ${b}`}>
      <span>
        <i style={{ width: `${(a / t) * 100}%`, background: aTone }} />
        <i style={{ width: `${(b / t) * 100}%`, background: bTone }} />
      </span>
    </span>
  )
}

/**
 * A result over time: the line, one dot a trade (green made money, red lost it) and the $0 line, dashed. It draws
 * left to right on first view, the order the trades happened in. The width follows its box; the dots stay round.
 */
export function Curve({ pts, h = 96, className }: { pts: number[]; h?: number; className?: string }) {
  if (pts.length < 2) return null
  const lo = Math.min(0, ...pts)
  const hi = Math.max(0, ...pts)
  const span = hi - lo || 1
  const W = 1000
  const x = (i: number) => (i / (pts.length - 1)) * (W - 16) + 8
  const y = (p: number) => 8 + (1 - (p - lo) / span) * (h - 16)
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p).toFixed(1)}`).join('')
  const last = pts[pts.length - 1]
  return (
    <svg viewBox={`0 0 ${W} ${h}`} preserveAspectRatio="none" width="100%" height={h} className={cx('k-curve block', className)} aria-hidden>
      <line x1={0} x2={W} y1={y(0)} y2={y(0)} stroke="var(--line)" strokeWidth={1} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
      <path className="ln" d={d} pathLength={1} fill="none" stroke={last >= 0 ? 'var(--up)' : 'var(--down)'} strokeWidth={1.75} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {pts.slice(1).map((p, i) => (
        <line key={i} className="dot" x1={x(i + 1)} x2={x(i + 1)} y1={y(p)} y2={y(p)} stroke={p >= pts[i] ? 'var(--up)' : 'var(--down)'} strokeWidth={5} strokeLinecap="round" vectorEffect="non-scaling-stroke" style={{ '--k': i } as CSSProperties} />
      ))}
    </svg>
  )
}

/**
 * A row with words behind it: the row shows the figure, and a tap unfolds the sentence under it, word for word
 * ("Its words"). Nothing the agent says is deleted; it waits one tap away. With no words, a plain row.
 */
export function Open({ head, words, big = false, flush = false, className, hClassName, data }: { head: ReactNode; words?: ReactNode; big?: boolean; flush?: boolean; className?: string; hClassName?: string; data?: string }) {
  const [on, setOn] = useState(false)
  if (words == null || words === '' || words === false)
    return (
      <div className={cx('k-open', flush && 'flush', className)} data-open={data}>
        <div className={cx('k-open-h', hClassName)}>{head}</div>
      </div>
    )
  return (
    <div className={cx('k-open', flush && 'flush', on && 'on', className)} data-open={data}>
      <button type="button" className={cx('k-open-h', hClassName)} aria-expanded={on} onClick={() => setOn(o => !o)}>
        {head}
        <i className="k-chev" aria-hidden />
      </button>
      <div className="k-fold" inert={!on}>
        <div>
          <div className={cx('k-words', big && 'big')}>{words}</div>
        </div>
      </div>
    </div>
  )
}

/** A small line chart: equity, or a record's running result. */
export function Spark({ pts, w = 96, h = 30, color = 'var(--ink)' }: { pts: number[]; w?: number; h?: number; color?: string }) {
  if (pts.length < 2) return null
  const lo = Math.min(...pts)
  const hi = Math.max(...pts)
  const span = hi - lo || 1
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${((i / (pts.length - 1)) * (w - 2) + 1).toFixed(1)} ${(h - 2 - ((p - lo) / span) * (h - 4)).toFixed(1)}`).join('')
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block shrink-0" aria-hidden>
      <path d={d} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  )
}

/** Figures in a row: each a value and, under it, what it is; hairlines between (17 Dec). */
export function Figs({ items, className, style }: { items: { v: ReactNode; s?: ReactNode; tone?: string; key?: string }[]; className?: string; style?: CSSProperties }) {
  return (
    <div className={cx('k-cells', className)} style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))`, ...style }}>
      {items.map((c, i) => (
        <div key={c.key ?? i}>
          <span className="v" style={c.tone ? { color: c.tone } : undefined}>
            {c.v}
          </span>
          {c.s != null && <span className="k-small block">{c.s}</span>}
        </div>
      ))}
    </div>
  )
}

/** A quiet tap ("Its words" by default) that opens the sentences behind a control, in place. */
export function Words({ children, label = 'Its words', className }: { children: ReactNode; label?: string; className?: string }) {
  const [on, setOn] = useState(false)
  return (
    <div className={className}>
      <button type="button" className="k-small inline-flex items-center gap-1 font-semibold press min-h-[32px]" style={{ color: 'var(--ink-2)' }} aria-expanded={on} onClick={() => setOn(o => !o)}>
        {label} <i className="k-chev" aria-hidden />
      </button>
      <div className={cx('k-fold', on && 'on')} inert={!on}>
        <div>
          <p className="k-small pb-1 max-w-[520px]">{children}</p>
        </div>
      </div>
    </div>
  )
}

/** Your limits as the front door and How show them: a stop on every order, and three figures. */
export function LimitsFigs({ boxed = false }: { boxed?: boolean }) {
  const items = [
    { v: `${Math.round(MY_DEFAULTS.riskPct * 100)}%`, s: 'a trade, at most' },
    { v: `${MY_DEFAULTS.maxLeverage}×`, s: 'at most' },
    { v: `−${Math.round(MY_DEFAULTS.dailyPct * 100)}%`, s: 'ends your day' },
  ]
  return (
    <div className={boxed ? 'rounded-[6px] overflow-hidden' : undefined} style={boxed ? { boxShadow: 'inset 0 0 0 1px var(--line)' } : { borderTop: '1px solid var(--line)' }} data-visitor-limits>
      <div className="flex items-center justify-between gap-3 px-4 pt-3 pb-2.5">
        <span className="inline-flex items-center gap-2">
          <i className="k-you" aria-hidden />
          <Lab>Your limits</Lab>
        </span>
        <span className="k-small">a stop on every order</span>
      </div>
      <Figs items={items} style={{ borderTop: '1px solid var(--line)', borderBottom: boxed ? 'none' : undefined }} />
    </div>
  )
}

/** One of its lines, short: what it did in a few words, the sentence one tap away (the Desk, Since, the day). */
export function ItsLine({ at, text, v, tone: tn, fresh = false, skipped = false }: { at: number; text: string; v?: ReactNode; tone?: string; fresh?: boolean; skipped?: boolean }) {
  const s = shortOf(text)
  return (
    <Open
      className={fresh ? 'fresh' : undefined}
      hClassName="gap-2.5"
      head={
        <>
          <span className="k-num text-[12px] w-[38px] shrink-0" style={{ color: 'var(--ink-3)' }}>
            {hm(at)}
          </span>
          <WhoMark who="it" />
          <span className="flex-1 min-w-0 truncate" style={skipped ? { color: 'var(--ink-3)' } : undefined}>
            {s.short}
          </span>
          {v != null && v !== '—' ? (
            <span className="k-num font-[660]" style={{ color: tn }}>
              {v}
            </span>
          ) : s.note ? (
            <span className="k-small whitespace-nowrap">{s.note}</span>
          ) : null}
        </>
      }
      words={text}
    />
  )
}

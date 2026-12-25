'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useBack } from '@/components/app/back'
import { useHx } from '@/components/app/state'
import { priceWords } from '@/components/stage/chart'
import { cx, Down, TextLink, tone, Ways, X } from '@/components/ui/kit'
import { pct } from '@/lib/client/format'
import { usePrices } from '@/lib/client/hooks'
import type { Market } from '@/lib/markets/types'
import { About } from './About'
import { find, kindsOf, noteOf, usualFunding, type Kind } from './find'

/** So many of them have a live price; the rest is as new as the list itself. */
const LIVE = 30

/**
 * Every market, over the page: the name of the one you're on opens it. Type, or look through one kind; Enter takes what
 * stands first. What there is to know about the market you're on is at the top, folded.
 */
export function Markets({ open, onShut, onPick, onKeep }: {
  open: boolean
  onShut: () => void
  onPick: (id: string) => void
  /** Keep the list beside the chart. Only where there's room for it. */
  onKeep: (() => void) | null
}) {
  const el = useRef<HTMLDialogElement>(null)
  useBack(open, onShut)
  // A dialog of the browser's own: what's under it can't be reached, and the focus goes back where it was.
  useEffect(() => {
    const d = el.current
    if (open && d && !d.open) d.showModal()
    if (!open && d?.open) d.close()
  }, [open])
  const pick = useCallback(
    (id: string) => {
      onShut()
      // Shutting it takes one step back in the browser's history. The market goes in the address after that.
      let done = false
      const go = () => {
        if (done) return
        done = true
        window.removeEventListener('popstate', go)
        setTimeout(() => onPick(id), 0)
      }
      window.addEventListener('popstate', go)
      setTimeout(go, 160)
    },
    [onShut, onPick],
  )
  return (
    <dialog
      ref={el}
      className="sheet"
      aria-label="Markets"
      onCancel={e => {
        e.preventDefault()
        onShut()
      }}
      onKeyDown={e => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        onShut()
      }}
    >
      {open && <Every onPick={pick} onShut={onShut} onKeep={onKeep} />}
    </dialog>
  )
}

function Every({ onPick, onShut, onKeep }: { onPick: (id: string) => void; onShut: () => void; onKeep: (() => void) | null }) {
  const { v } = useHx()
  const s = useFind()
  const [about, setAbout] = useState(false)
  const kinds = useMemo(() => kindsOf(v.perps), [v.perps])
  const { market } = v
  return (
    <>
      <div className="find">
        <Field s={s} name={v.perps.length ? `Search ${v.perps.length} markets` : 'Search markets'} onFirst={onPick} start />
        <X label="Leave the markets" onPress={onShut} />
      </div>
      <div className="over-all">
        <Ways as="kinds" name="What kind" value={s.typed ? 'all' : s.kind} words={kinds} onPick={s.setKind} />
        <p className="also-all">
          {onKeep && (
            <TextLink className="wide" onPress={onKeep}>
              Keep the list open
            </TextLink>
          )}
          {market && (
            <button type="button" className="about" aria-expanded={about} onClick={() => setAbout(a => !a)}>
              About {market.symbol}
              <Down />
            </button>
          )}
        </p>
      </div>
      {about && market && <About m={market} />}
      <Rows s={s} onPick={onPick} />
    </>
  )
}

/** The list kept open beside the chart, for whoever trades many of them. Everything else makes room for it (trade.css). */
export function Kept({ onPick, onAway }: { onPick: (id: string) => void; onAway: () => void }) {
  const s = useFind()
  return (
    <aside className="kept" aria-label="Markets">
      <div className="find">
        <Field s={s} name="Search markets" onFirst={onPick} />
        <X label="Put the list away" onPress={onAway} />
      </div>
      <Rows s={s} onPick={onPick} />
    </aside>
  )
}

/** What you're looking for, and what there is of it. */
function useFind() {
  const { v } = useHx()
  const [kind, setKind] = useState<Kind>('all')
  const [typed, setTyped] = useState('')
  const list = useMemo(() => find(v.perps, kind, typed), [v.perps, kind, typed])
  const rows = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  /** Up, down, left and right go through what's on the screen, from the field to the last one. */
  const step = (e: KeyboardEvent) => {
    const all = [...(rows.current?.querySelectorAll('button') ?? [])]
    const at = all.indexOf(document.activeElement as HTMLButtonElement)
    if (!all.length || (at < 0 && e.key !== 'ArrowDown')) return
    const row = all.filter(b => b.offsetTop === all[0].offsetTop).length
    const by = e.key === 'ArrowDown' ? row : e.key === 'ArrowUp' ? -row : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!by) return
    e.preventDefault()
    if (at >= 0 && at + by < 0) field.current?.focus()
    else all[at < 0 ? 0 : Math.min(all.length - 1, at + by)].focus()
  }
  return {
    kind,
    typed,
    list,
    rows,
    field,
    step,
    setTyped,
    setKind: (k: Kind) => {
      setTyped('')
      setKind(k)
    },
  }
}
type Find = ReturnType<typeof useFind>

/** What you type. `start`: it has the caret at once, unless you're on a phone, whose keys would cover the list. */
function Field({ s, name, onFirst, start }: { s: Find; name: string; onFirst: (id: string) => void; start?: boolean }) {
  const { field } = s
  useEffect(() => {
    if (start && window.matchMedia('(hover: hover)').matches) field.current?.focus()
  }, [start, field])
  return <input ref={field} type="text" inputMode="search" enterKeyHint="go" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder={name} aria-label={name} value={s.typed} onChange={e => s.setTyped(e.target.value)} onKeyDown={e => (e.key === 'Enter' && s.typed && s.list.length ? onFirst(s.list[0].id) : s.step(e))} />
}

function Rows({ s, onPick }: { s: Find; onPick: (id: string) => void }) {
  const { v } = useHx()
  const live = usePrices(useMemo(() => s.list.slice(0, LIVE).map(m => m.id), [s.list])).data
  const usual = useMemo(() => usualFunding(v.perps), [v.perps])
  if (!v.perps.length)
    return (
      <div className="all" aria-busy aria-label="Loading the markets">
        {Array.from({ length: 24 }, (_, i) => (
          <i key={i} className="grey-row" />
        ))}
      </div>
    )
  if (!s.list.length) return <p className="plain grey">Nothing liquid enough to trade with that name.</p>
  return (
    <div className={cx('all', s.typed.trim() && 'found')} ref={s.rows} onKeyDown={s.step}>
      {s.list.map(m => (
        <Row key={m.id} m={m} price={live?.[m.id]?.price ?? m.price} change={live?.[m.id]?.change24h ?? m.change24h} note={noteOf(m, s.typed, usual)} here={m.id === v.marketId} onPick={onPick} />
      ))}
    </div>
  )
}

/** `note`: what's worth saying beside its name. What doesn't fit goes whole, its last part before the rest. */
function Row({ m, price, change, note, here, onPick }: { m: Market; price: number | null; change: number | null; note: readonly string[]; here: boolean; onPick: (id: string) => void }) {
  const day = change == null ? null : Math.abs(change) < 0.0005 ? 0 : change
  return (
    <button type="button" aria-current={here || undefined} onClick={() => onPick(m.id)}>
      <span className="which" title={note.join(' ') || undefined}>
        <b>{m.symbol}</b>
        {note.map(x => (
          <small key={x} className="num">
            {' '}
            {x}
          </small>
        ))}
      </span>
      <span className="num">{price != null ? priceWords(price) : ''}</span>
      <i className={cx('num', day ? tone(day * 100) : 'grey')}>{day == null ? '' : pct(day, { sign: day !== 0, dp: 1 })}</i>
    </button>
  )
}

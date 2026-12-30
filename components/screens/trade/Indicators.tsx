'use client'

import { useEffect, useRef, useState } from 'react'
import { lengthsOf, STUDIES, type StudyKind } from '@/components/stage/chart/kinds'
import { Btn, cx, Do, Main } from '@/components/ui/kit'
import { onlyIts, type ChartKey } from '@/lib/agent/chartsetup'
import { setupBy } from '@/lib/agent/setups'
import { atFactor, atLength, fits, GROUPS, put, several, spanOf, usualOf, without } from './studies'
import { setStudies, useStudies } from './useStudies'

/**
 * The column while you choose indicators: a tap puts one on the chart, and what it is stands beside the ring. `kind`: the
 * one you're at. `setup`: what your agent can trade by it and the others there, for the second button.
 */
export function Indicators({ kind, setup, onKind, onDone }: { kind: StudyKind | null; setup: ChartKey | null; onKind: (k: StudyKind | null) => void; onDone: () => void }) {
  const list = useStudies()
  const on = (k: StudyKind) => list.some(s => s.kind === k)
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && onDone()
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onDone])

  const tap = (k: StudyKind) => {
    // The one you're at goes. Another one comes on, or is only looked at when it's there already.
    if (on(k) && k === kind) {
      setStudies(l => without(l, k))
      return onKind(null)
    }
    setStudies(l => (l.some(s => s.kind === k) ? l : put(l, k)))
    onKind(k)
  }
  const plus = setup ? setupBy(setup)!.plus : undefined
  return (
    <Do className="studies">
      <div className="lengths">{kind && on(kind) && <Lengths key={kind} kind={kind} />}</div>
      {GROUPS.map(g => (
        <div key={g.name} className="group" role="group" aria-label={g.name}>
          <span aria-hidden>{g.name}</span>
          <div className="kinds">
            {g.kinds.map(k => (
              <button key={k} type="button" className="same" data-words={STUDIES[k].name} aria-pressed={on(k)} aria-current={(k === kind && on(k)) || undefined} onClick={() => tap(k)}>
                {STUDIES[k].name}
              </button>
            ))}
          </div>
        </div>
      ))}
      <Main>
        <Btn onPress={onDone}>Done</Btn>
        {setup && (
          <Btn soft href={`/agent?setup=${onlyIts(setup, true)}`} under={plus && `with ${plus}`}>
            Trade this for me
          </Btn>
        )}
      </Main>
    </Do>
  )
}

/** How many candles the one you're at takes in, and how wide it is. An average can stand there with several of them. */
function Lengths({ kind }: { kind: StudyKind }) {
  const mine = useStudies().filter(s => s.kind === kind)
  const usual = usualOf(kind)
  const lengths = mine.flatMap(s => lengthsOf(s).n ?? [])
  const { k } = lengthsOf(mine[0] ?? { kind })
  // What isn't one of the usual ones stands among them, where it belongs.
  const all = usual.n && [...new Set([...usual.n, ...lengths])].sort((a, b) => a - b)
  return (
    <>
      {all && (
        <div className="frames" role="group" aria-label={several(kind) ? 'How many candles, one or more' : 'How many candles'}>
          {all.map(x => (
            <button key={x} type="button" className="same" data-words={x} aria-pressed={lengths.includes(x)} onClick={() => setStudies(l => atLength(l, kind, x))}>
              {x}
            </button>
          ))}
          <Own kind={kind} taken={all} />
        </div>
      )}
      {usual.k && (
        <div className="frames" role="group" aria-label="How wide">
          {usual.k.map(x => (
            <button key={x} type="button" className="same" data-words={`${x}×`} aria-pressed={k === x} onClick={() => setStudies(l => atFactor(l, kind, x))}>
              {x}×
            </button>
          ))}
        </div>
      )}
    </>
  )
}

/** A length of your own. */
function Own({ kind, taken }: { kind: StudyKind; taken: number[] }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (open) field.current?.focus({ preventScroll: true })
  }, [open])
  const [least, most] = spanOf(kind) ?? [1, 500]
  const n = Number(text)
  const keep = () => {
    if (fits(kind, n) && !taken.includes(n)) setStudies(l => atLength(l, kind, n))
    setText('')
    setOpen(false)
  }
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)}>
        Other
      </button>
    )
  return (
    <form
      className={cx('own', text && !fits(kind, n) && 'off')}
      onSubmit={e => {
        e.preventDefault()
        keep()
      }}
    >
      <input
        ref={field}
        value={text}
        onChange={e => setText(e.target.value.replace(/\D/g, '').slice(0, 3))}
        onBlur={keep}
        // Escape leaves the field, not the indicators.
        onKeyDown={e => e.key === 'Escape' && (e.preventDefault(), setText(''), setOpen(false))}
        inputMode="numeric"
        enterKeyHint="done"
        autoComplete="off"
        placeholder={`${least}–${most}`}
        aria-label={`Its length, from ${least} to ${most} candles`}
      />
    </form>
  )
}

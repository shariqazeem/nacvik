'use client'

import { useEffect, useId, useRef } from 'react'
import { decimals, priceExact } from '@/components/stage/chart'
import { TextLink } from '@/components/ui/kit'

/** What you typed, as a price: digits and one dot, as fine as prices get. A pasted "$86,412.5" is 86412.5; a typed "58,9" is 58.9. */
export const priceOf = (raw: string) => {
  const thousands = /^\D*\d{1,3}(,\d{3})+(\.\d*)?\D*$/.test(raw)
  const [a, ...b] = (thousands ? raw.replace(/,/g, '') : raw.replace(',', '.')).replace(/[^\d.]/g, '').split('.')
  const whole = a.replace(/^0+(?=\d)/, '').slice(0, 9)
  return b.length ? `${whole || '0'}.${b.join('').slice(0, 12)}` : whole
}
/** A price as it stands in the field: every figure of it, and as many as the scale beside it has. */
export const priceTyped = (p: number) => {
  const [whole, rest = ''] = p.toFixed(12).replace(/\.?0+$/, '').split('.')
  const more = rest.padEnd(decimals(p), '0')
  return more ? `${whole}.${more}` : whole
}

/**
 * The price an order waits for, inside its sentence. A press on it, and you can type another. It counts once you've said
 * that you're done, so the chart doesn't jump with every figure.
 */
export function AtPrice({ at, typed, disabled, onType, onDone }: { at: number; typed: string | null; disabled: boolean; onType: (t: string | null) => void; onDone: () => void }) {
  const id = useId()
  /** You left the field with a key: then you're on the price again, and a screen reader says what it is now. */
  const back = useRef(false)
  useEffect(() => {
    if (typed != null || !back.current) return
    back.current = false
    document.getElementById(`${id}is`)?.focus({ preventScroll: true })
  }, [typed, id])
  if (disabled) return <b>{priceExact(at)}</b>
  if (typed == null)
    return (
      <TextLink id={`${id}is`} aria-label={`${priceExact(at)}. Change the price`} onPress={() => onType(priceTyped(at))}>
        {priceExact(at)}
      </TextLink>
    )
  return (
    <span className="at-price">
      <label htmlFor={id} data-words={typed || '0'}>
        <input
          id={id}
          value={typed}
          onChange={e => onType(priceOf(e.target.value))}
          onFocus={e => e.currentTarget.select()}
          onBlur={onDone}
          onKeyDown={e => {
            if (e.key !== 'Enter' && e.key !== 'Escape') return
            back.current = true
            if (e.key === 'Enter') onDone()
            else onType(null)
            e.preventDefault()
            e.stopPropagation()
          }}
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          placeholder="0"
          aria-label="The price it waits for"
          autoFocus
        />
      </label>
    </span>
  )
}

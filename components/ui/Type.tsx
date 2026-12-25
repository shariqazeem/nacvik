'use client'

import { useId, useRef, type FocusEvent, type MouseEvent, type PointerEvent } from 'react'
import { cx } from './cx'

/** What you typed, as an amount: digits, one dot, two decimals. A pasted "$1,250.00" is 1250.00; a typed "0,5" is 0.5. */
export const amountOf = (raw: string) => {
  const thousands = /^\D*\d{1,3}(,\d{3})+(\.\d*)?\D*$/.test(raw)
  const [a, ...b] = (thousands ? raw.replace(/,/g, '') : raw.replace(',', '.')).replace(/[^\d.]/g, '').split('.')
  const whole = a.replace(/^0+(?=\d)/, '').slice(0, 7)
  return b.length ? `${whole || '0'}.${b.join('').slice(0, 2)}` : whole
}

/** An amount the way it stands in a field: 25, 212.40. */
export const asTyped = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2))

/**
 * Reached, an amount is all selected, and what you type takes its place: by the keys, by the page itself, and by your first
 * press in it. The next press puts the caret where you press.
 *
 * With a mouse it's done as the button goes down. The browser would put its own caret in as it comes up, after the click,
 * and on a busy page the first digits you type would go into the old amount. A finger brings the keyboard with it, which is
 * the browser's to do: there it's selected once the tap is over.
 */
function useWhole() {
  /** All selected, and no press has been in it yet. */
  const fresh = useRef(false)
  /** What the first press in it is made with, until it's over. */
  const first = useRef('')
  return {
    onFocus: (e: FocusEvent<HTMLInputElement>) => {
      if (first.current) return
      fresh.current = true
      e.currentTarget.select()
    },
    onPointerDown: (e: PointerEvent<HTMLInputElement>) => {
      first.current = fresh.current || document.activeElement !== e.currentTarget ? e.pointerType : ''
      fresh.current = false
    },
    onMouseDown: (e: MouseEvent<HTMLInputElement>) => {
      if (first.current !== 'mouse' || e.button !== 0) return
      const el = e.currentTarget
      e.preventDefault()
      el.focus()
      el.select()
    },
    onClick: (e: MouseEvent<HTMLInputElement>) => {
      if (!first.current) return
      first.current = ''
      const el = e.currentTarget
      const was = el.value
      const all = () => void (el.value === was && el.selectionStart === el.selectionEnd && el.select())
      all()
      requestAnimationFrame(all) // an iPhone puts its caret in after the tap
    },
    /** You've left it, or typed in it. */
    over: () => {
      fresh.current = false
      first.current = ''
    },
  }
}

/**
 * Money you type, as large as money gets, or inside a title: "Add $25". A phone opens its number keys. It's as wide as what's in it, so words can stand
 * behind it. `value` is the text; Number(value) is the amount.
 */
export function Amount({ name, value, onValue, unit = '$', disabled, focus }: { name: string; value: string; onValue: (v: string) => void; unit?: string; disabled?: boolean; focus?: boolean }) {
  const id = useId()
  const { over, ...whole } = useWhole()
  // Left at 212.4, it's 212.40.
  const settle = () => {
    over()
    const as = value.includes('.') ? asTyped(Number(value) || 0) : value
    if (as !== value) onValue(as)
  }
  return (
    <span className={cx('amount', !value && 'empty')}>
      <span aria-hidden>{unit}</span>
      <label htmlFor={id} data-words={value || '0'}>
        <input
          id={id}
          value={value}
          onChange={e => {
            over()
            onValue(amountOf(e.target.value))
          }}
          {...whole}
          onBlur={settle}
          inputMode="decimal"
          enterKeyHint="done"
          autoComplete="off"
          placeholder="0"
          aria-label={name}
          disabled={disabled}
          autoFocus={focus}
        />
      </label>
    </span>
  )
}

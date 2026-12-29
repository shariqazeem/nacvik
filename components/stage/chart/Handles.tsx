'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { pressOf } from './listen'
import { CLEAR, OVER } from './touch'
import type { Chart, Handle, Mark } from './types'

/**
 * What a handle says. `name` and `value` are for a screen reader: "Stop", "56.48, loses $0.65". `words` stand beside it, and
 * `more` in small letters beyond them, for as many pixels as there are up to the chart's numbers.
 */
export type Said = { name: string; value: string; words?: string; good?: boolean; more?: ((room: number) => string) | null }

/** The words of a line can stand over other lines: paper round every letter, in one stroke behind them. */
const HALO = { WebkitTextStroke: '6px var(--paper)', paintOrder: 'stroke fill' } as const

const kindOf = (key: string) => (key.startsWith('mark:') ? 'mark' : key)
const same = (a: string[], b: string[]) => a.length === b.length && a.every((k, i) => k === b[i])

/**
 * What you can take hold of on the chart, as real sliders: the dot, the lines of a trade, your own marks. For a finger,
 * a mouse, the keyboard and a screen reader. They follow the chart after every frame it paints, and React renders only
 * when one comes or goes. Put it in a box exactly as big as the chart's canvas (`.pins` in app/nacvik.css).
 */
export function Handles({ chart, follow, say, onRemove }: {
  chart: Chart
  /** Calls back after every painted frame. Returns what stops it. */
  follow: (fn: () => void) => () => void
  say: (h: Handle) => Said
  /** Delete was pressed on a mark. */
  onRemove?: (m: Mark) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<Handle[]>([])
  const saying = useRef(say)
  const [keys, setKeys] = useState<string[]>([])
  /** The one a key is moving. */
  const pushed = useRef<string | null>(null)

  const put = useCallback(() => {
    list.current = chart.handles()
    const now = list.current.map(h => h.key)
    setKeys(was => (same(was, now) ? was : now))
    for (const el of root.current?.children ?? []) {
      const h = list.current.find(q => q.key === (el as HTMLElement).dataset.key)
      if (!h) continue
      if (h.gone) {
        dress(el as HTMLElement, h, null, null)
        continue
      }
      const said = saying.current(h)
      dress(el as HTMLElement, h, said, h.aim === h.price ? said : saying.current({ ...h, price: h.aim }))
    }
  }, [chart])
  useEffect(() => follow(put), [follow, put])
  // New words, or a new handle: in place before anyone sees it.
  useLayoutEffect(() => {
    saying.current = say
    put()
  }, [say, keys, put])

  const press = (e: PointerEvent<HTMLElement>) => pressOf(e.nativeEvent, root.current!.getBoundingClientRect(), e.currentTarget.dataset.key)
  const key = (e: KeyboardEvent<HTMLElement>) => {
    const k = e.currentTarget.dataset.key!
    const h = list.current.find(q => q.key === k)
    if (!h || e.metaKey || e.ctrlKey || e.altKey) return
    const far = e.shiftKey || e.key === 'PageUp' || e.key === 'PageDown'
    const side = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    // A point that sits on a candle goes from candle to candle. Everything else goes up to the right, as sliders do.
    const sits = /:[abn]$/.test(k)
    const up = e.key === 'ArrowUp' || e.key === 'PageUp' ? 1 : e.key === 'ArrowDown' || e.key === 'PageDown' ? -1 : sits || h.key === 'dot' ? 0 : side
    if (e.key === 'Escape' && chart.holding) chart.key(e)
    else if ((e.key === 'Delete' || e.key === 'Backspace') && h.mark) onRemove?.(h.mark)
    else if (up || (side && sits)) {
      chart.push(k, { up, side: up ? 0 : side, far })
      if (k !== 'dot') pushed.current = k
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
  /** The key is up, or the focus went on while it was still down: either way that's where the line stays. */
  const letGo = (k: string) => {
    if (pushed.current !== k) return
    pushed.current = null
    chart.push(k, { end: true })
  }
  return (
    <div className="pins" ref={root}>
      {keys.map(k => (
        <button
          key={k}
          type="button"
          data-key={k}
          role="slider"
          aria-orientation="vertical"
          aria-valuenow={0}
          className={k === 'dot' ? 'you' : `pin ${kindOf(k)}`}
          onPointerDown={e => {
            if (e.button > 0 || !chart.down(press(e))) return
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={e => chart.move(press(e))}
          onPointerUp={e => chart.up(press(e))}
          onPointerCancel={e => chart.up({ ...press(e), lost: true })}
          onLostPointerCapture={e => chart.up({ ...press(e), lost: true })}
          onKeyDown={key}
          // Enter or Space: a press without a pointer. A pointer's own tap is the chart's to tell.
          onClick={e => e.detail === 0 && k !== 'dot' && chart.push(k, { tap: true })}
          onKeyUp={e => (e.key.startsWith('Arrow') || e.key.startsWith('Page')) && letGo(k)}
          onFocus={put}
          onBlur={() => {
            letGo(k)
            put()
          }}
        >
          {k !== 'dot' && (
            <>
              <i />
              <b className="num" style={HALO} />
              <small className="num" style={HALO} />
            </>
          )}
        </button>
      ))}
    </div>
  )
}

/**
 * Writes only what changed: this runs for every frame. `heard`: what a screen reader says of it, which is where a gliding line
 * ends up and never a price on the way there. Without words it keeps the ones it has: it's on its way out, and its trade can't
 * be asked any more.
 */
function dress(el: HTMLElement, h: Handle, said: Said | null, heard: Said | null) {
  const kind = kindOf(h.key)
  const dot = kind === 'dot'
  const css = (name: string, value: string) => {
    if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value)
  }
  const attr = (name: string, value: string) => {
    if (el.getAttribute(name) !== value) el.setAttribute(name, value)
  }
  // The dot's button is 60 px and counted from its corner; a pin's own margins put its middle there.
  css('transform', dot ? `translate(${(h.x - 30).toFixed(2)}px, ${(h.y - 30).toFixed(2)}px)` : `translate(${h.x.toFixed(2)}px, ${h.y.toFixed(2)}px)`)
  // A mark nobody chose is out of sight, until the keyboard is on it.
  const seen = !h.gone && (h.a > 0.5 || h.held || el.matches(':focus-visible'))
  css('opacity', String(Math.round((seen && h.a < 0.5 ? 1 : h.a) * 100) / 100))
  css('pointer-events', seen ? 'auto' : 'none')
  if (!said || !heard) return
  if (el.classList.contains('held') !== h.held) el.classList.toggle('held', h.held)
  attr('aria-label', heard.name)
  attr('aria-valuetext', heard.value)
  attr('aria-valuemin', String(Number(h.from.toPrecision(6))))
  attr('aria-valuemax', String(Number(h.to.toPrecision(6))))
  attr('aria-valuenow', String(Number(h.aim.toPrecision(6))))
  if (dot) return
  if (el.classList.contains('bare') !== h.bare) el.classList.toggle('bare', h.bare)
  if (el.classList.contains('good') !== !!said.good) el.classList.toggle('good', !!said.good)
  const b = el.children[1] as HTMLElement
  const more = el.children[2] as HTMLElement
  const widest = Math.max(written(b, said.words ?? ''), written(more, said.more?.(h.room) ?? ''))
  // They begin at its left edge, beside your price, or clear of a finger, and further left when the chart's numbers are in the way.
  const from = kind === 'entry' ? 14 : h.covered ? 13 : -9
  const at = Math.min(from, h.room - widest)
  const left = `${Math.round(22 + at)}px`
  for (const w of [b, more]) if (w.style.left !== left) w.style.left = left
  // Too long to stand clear of their own line: it stops for them.
  b.toggleAttribute('data-on', h.covered && at < 5)
  ;[b, more].forEach((w, i) => w.toggleAttribute('data-off', !!h.turning || (h.gap ?? Infinity) < CLEAR[i]!))
  // Your price has its words close by, as long as they stand beside it and not over it.
  const off = h.covered ? OVER : kind === 'entry' && at >= from - 2 ? 16 : 25
  css('--side', `${h.below ? off : -off}px`)
  css('--more', `${h.below ? off + 19 : -off - 19}px`)
}
/** Puts words there, and says how wide they are. Measured again only when there are more letters or fewer: asking a page for a width isn't free. */
function written(el: HTMLElement, words: string): number {
  if (el.textContent !== words) {
    el.textContent = words
    if (el.dataset.n !== String(words.length)) {
      el.dataset.n = String(words.length)
      el.dataset.w = String(el.offsetWidth)
    }
  }
  return words ? Number(el.dataset.w ?? 0) : 0
}

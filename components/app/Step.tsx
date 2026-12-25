'use client'

import { useEffect, useId, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { Main, Wrong, X } from '@/components/ui/kit'
import { useColumn, type StepName } from './column'

/**
 * One thing to do, in the column (column.tsx): what it is, what it takes, and at the bottom its one button, with a cross
 * beside it. What went wrong is said right over the button that asked for it.
 *
 * Nothing in it jumps. The button is where a page's is; the title stays where it is while the words under it change; what
 * can go wrong has its line kept (give `wrong` as null until it does). A step with stages gives back a Step for each from
 * one component, so it's the same one to React, and its button keeps the focus.
 */
export function Step({ name, part, long, title, children, wrong, main, leave = 'Not now', onLeave }: {
  name: StepName
  /** Which part of it this is, when it has more than one: the form, and then what became of it. On a phone a shorter one settles down onto its button, and the picture behind it is seen again. */
  part?: string
  /** A list, which can be longer than the screen. */
  long?: boolean
  title: ReactNode
  children?: ReactNode
  /** Why it didn't go through, in a sentence. */
  wrong?: string | null
  /** Its button. */
  main?: ReactNode
  /** What the cross says to a screen reader. */
  leave?: string
  onLeave?: () => void
}) {
  const id = useId()
  const root = useRef<HTMLElement>(null)
  const { shut } = useColumn()
  const box = useTall<HTMLDivElement>(part)
  useMeets(root, box, long)
  // Where you go on: at the amount if there's one to type and a keyboard to type it with, else at its title.
  useEffect(() => {
    const el = root.current
    if (!el) return
    const amount = window.matchMedia('(hover: hover) and (pointer: fine)').matches ? el.querySelector<HTMLInputElement>('.amount input:enabled') : null
    ;(amount ?? el.querySelector<HTMLElement>('h2'))?.focus({ preventScroll: true })
  }, [])
  return (
    <section
      className="side step"
      data-step={name}
      aria-labelledby={id}
      ref={root}
      onKeyDown={e => {
        // Enter in the amount goes on to the button; it never sends anything by itself.
        if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement) || !e.target.closest('.amount')) return
        e.preventDefault()
        root.current?.querySelector<HTMLElement>('.main .btn')?.focus({ preventScroll: true })
      }}
    >
      <div className="do order" ref={box}>
        <h2 id={id} tabIndex={-1}>
          {title}
        </h2>
        {children}
        <div className="act">
          {wrong !== undefined && <Wrong>{wrong}</Wrong>}
          <Main>
            {main}
            <X label={leave} onPress={onLeave ?? shut} data-leave="" />
          </Main>
        </div>
      </div>
    </section>
  )
}

/** On a phone it comes in over the picture's last pixels (app/nacvik.css). */
const FADE = 40

/**
 * On a phone it can reach up into the page's own first words (`data-over`), more so over the keyboard. A list begins under
 * them then, and they scroll away together; anything else takes their place.
 */
function useMeets(root: RefObject<HTMLElement | null>, box: RefObject<HTMLElement | null>, long = false) {
  const look = useRef(() => {})
  look.current = () => {
    const el = root.current
    const over = document.querySelector('#page > .page [data-over]')
    if (!el || !box.current || !over || el.dataset.full === 'list') return
    const words = Math.round(over.getBoundingClientRect().bottom - el.getBoundingClientRect().top)
    el.style.setProperty('--over', `${words}px`)
    if (box.current.offsetTop + FADE < words + (long ? 96 : 36)) el.dataset.full = long ? 'list' : 'words'
    else delete el.dataset.full
  }
  useLayoutEffect(() => look.current())
  useEffect(() => {
    const view = window.visualViewport
    // The keyboard comes and goes: the frame makes room for it at the same moment (Frame.tsx).
    const soon = () => void requestAnimationFrame(() => look.current())
    view?.addEventListener('resize', soon)
    return () => view?.removeEventListener('resize', soon)
  }, [])
}

/** How long a shorter part takes to settle. */
const SETTLE = 420

/** It gets taller when its words need it, and never shorter again: what's at its top stays where it is. Only another `part` of it does, and it glides there. */
function useTall<E extends HTMLElement>(part?: string) {
  const ref = useRef<E>(null)
  const settling = useRef(false)
  const was = useRef(part)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || was.current === part) return
    was.current = part
    const s = el.style
    const tall = () => el.getBoundingClientRect().height
    const from = tall()
    s.minHeight = ''
    const to = tall()
    if (to >= from - 1 || !window.matchMedia('(max-width: 759px)').matches || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return void (s.minHeight = `${to}px`)
    settling.current = true
    s.minHeight = `${from}px`
    tall() // it starts from there
    s.transition = `min-height ${SETTLE}ms var(--out)`
    s.minHeight = `${to}px`
    const end = () => {
      settling.current = false
      s.transition = ''
      s.minHeight = `${tall()}px`
    }
    const t = setTimeout(end, SETTLE + 30)
    return () => {
      clearTimeout(t)
      end()
    }
  }, [part])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let wide = window.innerWidth
    const keep = () => void (settling.current || (el.style.minHeight = `${el.getBoundingClientRect().height}px`))
    const again = () => {
      if (window.innerWidth === wide) return
      wide = window.innerWidth
      el.style.minHeight = ''
      keep()
    }
    const seen = new ResizeObserver(keep)
    seen.observe(el)
    window.addEventListener('resize', again)
    return () => {
      seen.disconnect()
      window.removeEventListener('resize', again)
    }
  }, [])
  return ref
}

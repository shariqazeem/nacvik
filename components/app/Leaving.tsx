'use client'

import { createRef, PureComponent, type RefObject } from 'react'

/** How long the old words take to go, and by when the last of the new ones has come (app/nacvik.css, "from page to page"). */
const GONE = 180
const HERE = 1500
/** How a number goes along to what comes next. */
const ALONG = { duration: 900, easing: 'cubic-bezier(.16, 1, .3, 1)' }

type Old = { page: Element; step: Element | null; copy: Element; scrolled: [Element, number, number][]; y: number }

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** A picture of what's about to go. `alone`: of the page itself, because what's beside it stays. */
function pictureOf(main: Element, page: Element, alone = false): Old {
  const copy = main.cloneNode(!alone) as Element
  if (alone) copy.append(page.cloneNode(true))
  copy.removeAttribute('id')
  const all = alone ? [page, ...page.querySelectorAll('*')] : [...main.querySelectorAll('*')]
  const its = [...copy.querySelectorAll<HTMLElement>('*')]
  // Words that were still on their way in go from where they are.
  for (const { effect } of main.getAnimations?.({ subtree: true }) ?? []) {
    const { target, pseudoElement } = effect as KeyframeEffect
    const i = pseudoElement || !target ? -1 : all.indexOf(target)
    if (i < 0) continue
    const { opacity, transform } = getComputedStyle(all[i])
    Object.assign(its[i].style, { opacity, transform })
  }
  const scrolled = all.flatMap((el, i): Old['scrolled'] => (el.scrollTop || el.scrollLeft ? [[its[i], el.scrollTop, el.scrollLeft]] : []))
  return { page, step: main.querySelector(':scope > .step'), copy, scrolled, y: window.scrollY }
}

/** There's one place for the picture, so there's one clock for it. */
let timers: ReturnType<typeof setTimeout>[] = []
const forget = () => timers.forEach(clearTimeout)

/** Puts the picture where the page stood, and lets it fade. False when that page hasn't gone anywhere. */
function fade(old: Old, root: HTMLElement, box: HTMLElement): boolean {
  const main = root.querySelector('#page')
  // The same page at another address (from one trade to the next) hasn't gone anywhere.
  if (!main || main.contains(old.page)) return false
  // And a step that came along is still there.
  if (old.step && main.contains(old.step)) old.copy.querySelector(':scope > .step')?.remove()
  // The new main button stands where the old one stood: there's never a moment with both.
  if (main.querySelector('.page .main')) old.copy.querySelectorAll<HTMLElement>('.main').forEach(b => (b.style.visibility = 'hidden'))
  box.style.cssText = root.style.cssText
  box.replaceChildren(old.copy)
  box.scrollTop = old.y
  for (const [el, top, left] of old.scrolled) el.scrollTo(left, top)
  // The ring is on its way to its corner (passing.ts): it goes over what will stand beside it there.
  root.dataset.turned = root.hasAttribute('data-passing') ? 'far' : ''
  forget()
  timers = [setTimeout(() => box.replaceChildren(), GONE), setTimeout(() => root.removeAttribute('data-turned'), HERE)]
  return true
}

/**
 * From page to page, the words you leave go before the new ones come, so that they never lie over each other. React takes a
 * page away all at once: just before it does, this takes a picture of it, which fades where the page stood. Nothing in it
 * can be pressed, and nobody reads it out.
 */
export class Leaving extends PureComponent<{ path: string; root: RefObject<HTMLElement | null>; onTurn: () => void }, object, Old | null> {
  private box = createRef<HTMLDivElement>()

  getSnapshotBeforeUpdate(was: { path: string }) {
    if (was.path === this.props.path || calm()) return null
    const main = this.props.root.current?.querySelector('#page')
    const page = main?.querySelector(':scope > .page')
    return main && page ? pictureOf(main, page) : null
  }

  componentDidUpdate(_was: unknown, _state: unknown, old?: Old | null) {
    const root = this.props.root.current
    if (old && root && this.box.current && fade(old, root, this.box.current)) this.props.onTurn()
  }

  componentWillUnmount() {
    forget()
  }

  render() {
    return <div className="nv out" ref={this.box} aria-hidden inert />
  }
}

type From = { of: string; x: number; y: number; size: number }
const sizeOf = (el: Element) => parseFloat(getComputedStyle(el).fontSize)

/**
 * The same without another address, for a page whose words give way to others altogether: a trade that has just closed. `is`
 * says which of them stand there. What's beside the page stays. A number marked `data-goes` doesn't leave to come back: it
 * travels to where the one marked `data-comes` stands, if both are about the same thing. It uses the frame's own place for
 * the picture.
 */
export class Turning extends PureComponent<{ is: string }, object, { old: Old; from: From | null } | null> {
  getSnapshotBeforeUpdate(was: { is: string }) {
    if (was.is === this.props.is || calm()) return null
    const main = document.querySelector('#page')
    const page = main?.querySelector(':scope > .page')
    if (!main || !page) return null
    const el = page.querySelector<HTMLElement>('[data-goes]')
    const { left: x = 0, top: y = 0 } = el?.getBoundingClientRect() ?? {}
    return { old: pictureOf(main, page, true), from: el?.getClientRects().length ? { of: el.dataset.goes!, x, y, size: sizeOf(el) } : null }
  }

  componentDidUpdate(_was: unknown, _state: unknown, before?: { old: Old; from: From | null } | null) {
    const root = document.querySelector<HTMLElement>('.nv:not(.out)')
    const box = document.querySelector<HTMLElement>('.nv.out')
    if (!before || !root || !box || !fade(before.old, root, box)) return
    const { from, old } = before
    const el = root.querySelector<HTMLElement>('#page > .page [data-comes]')
    if (!from || !el?.getClientRects().length || el.dataset.comes !== from.of) return
    old.copy.querySelector<HTMLElement>('[data-goes]')!.style.visibility = 'hidden'
    // It doesn't rise into place as other words do. And it's only as wide as it is: a whole line of it would reach past the page
    // on its way, and a phone makes everything that's fixed as wide as that.
    Object.assign(el.style, { animation: 'none', transformOrigin: '0 0', width: 'fit-content' })
    const to = el.getBoundingClientRect()
    el.animate([{ transform: `translate(${from.x - to.left}px, ${from.y - to.top}px) scale(${from.size / sizeOf(el)})` }, { transform: 'none' }], ALONG)
  }

  render() {
    return null
  }
}

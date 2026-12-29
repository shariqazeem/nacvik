import { PHONE, type Free } from './places'
import type { Engine } from './stage'

/** A step fades in over its first pixels: the picture may still show there. */
const STEP_FADE = 40

/**
 * What the page's words leave free, so that nothing on the stage stands behind them. On a phone everything that isn't in
 * a corner is one stack, and the picture ends over it. On a laptop only what stands at the bottom left counts, and what a
 * page marks itself: `data-over` for words above a picture of its own, `data-under` for what's below it.
 *
 * Measured after every render of the page, and when any of it changes size.
 */
export function watchWords(root: HTMLElement, stage: Engine): () => void {
  const watched = new Set<Element>()
  const size = new ResizeObserver(() => again())
  const tree = new MutationObserver(() => again())
  const main = document.getElementById('page')
  if (main) tree.observe(main, { childList: true, subtree: true })

  function again() {
    // While you're pulling a line the words may come and go; the chart stays where it is.
    if (stage.chart.holding) return
    const page = document.querySelector<HTMLElement>('#page > .page')
    if (!page) return stage.leave({ top: null, over: null, under: null, beside: null })
    const phone = root.clientWidth < PHONE
    const from = page.getBoundingClientRect().top
    const box = (el: Element | null) => {
      if (el && !watched.has(el)) {
        watched.add(el)
        size.observe(el)
      }
      const r = el?.getBoundingClientRect()
      return r?.height ? { top: Math.round(r.top - from), bottom: Math.round(r.bottom - from) } : null
    }
    const stack = phone ? [...page.children].flatMap(el => (getComputedStyle(el).display === 'contents' ? [...el.children] : [el])).filter(el => !/absolute|fixed/.test(getComputedStyle(el).position)) : [...page.querySelectorAll('.say')]
    // A step in the column (components/app/Step.tsx) hides the page's own words there and stands over the picture itself.
    const step = phone ? box(document.querySelector('#page > .step > .do')) : null
    // While you type an amount on Trade, the order comes up over the keyboard on its own ground, and the chart stays put.
    if (phone && !step && page.dataset.page === 'trade' && root.closest('[data-kb]')) return
    const tops = step ? [step.top + STEP_FADE] : stack.flatMap(el => box(el)?.top ?? [])
    stage.leave({
      top: tops.length ? Math.min(...tops) : null,
      over: box(page.querySelector('[data-over]'))?.bottom ?? null,
      under: phone ? null : (box(page.querySelector('[data-under]'))?.top ?? null),
      beside: phone ? (box(page.querySelector('.its'))?.bottom ?? null) : null,
    })
    for (const el of watched)
      if (!el.isConnected) {
        watched.delete(el)
        size.unobserve(el)
      }
  }
  stage.words = again
  again()
  return () => {
    stage.words = null
    size.disconnect()
    tree.disconnect()
  }
}

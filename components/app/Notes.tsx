'use client'

import { useLayoutEffect, useRef, type HTMLAttributes } from 'react'
import { usePathname } from 'next/navigation'
import { useEnded } from './ended'
import { useHx } from './state'
import { cx, Its, Whole, You } from '@/components/ui/kit'
import { useSaid } from '@/components/ui/tell'

/**
 * One message at a time, under the bar: what `tell()` said, what became of an order that waited, or that your agent's state
 * has just changed.
 */
export function Notes() {
  const { crossed, example, v } = useHx()
  // Until your account has answered, an order that isn't on it isn't over.
  useEnded(example || (v.real.askedAt == null && !v.preview) ? null : v.real, v.real.wallet ?? null)
  const path = usePathname() ?? '/'
  const t = useSaid()
  // Its own page shows the change itself.
  const state = crossed && !(path.startsWith('/agent') && !path.startsWith('/agents')) ? crossed : null
  return (
    <div className="said" role="status" aria-live="polite">
      {t ? (
        <Said key={t.n} className={cx(t.gone && 'gone')} data-said={t.kind}>
          <Whole>{t.words}</Whole>
        </Said>
      ) : state ? (
        <Said key={state.id} data-said="state">
          {state.to === 'agent' ? <Its /> : <You />}
          <Whole>{state.to === 'you' ? (state.state === 'ready' ? 'Taken back. It’s still ready when you are.' : 'Back to learning. It keeps practising.') : state.state === 'ready' ? 'Your agent says it’s ready.' : 'Unlocked. It trades for you now.'}</Whole>
        </Said>
      ) : null}
    </div>
  )
}

/** Its box is as wide as its longest line. Left alone it keeps all the room there is once the words are on two. */
function Said({ children, ...rest }: HTMLAttributes<HTMLParagraphElement> & { [k: `data-${string}`]: string | undefined }) {
  const at = useRef<HTMLParagraphElement>(null)
  useLayoutEffect(() => {
    const p = at.current
    if (!p) return
    p.style.width = ''
    const line = document.createRange()
    const words = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    let end = 0
    while (words.nextNode()) {
      line.selectNodeContents(words.currentNode)
      for (const r of Array.from(line.getClientRects())) end = Math.max(end, r.right)
    }
    const box = p.getBoundingClientRect()
    const spare = Math.floor(box.right - parseFloat(getComputedStyle(p).paddingRight) - end) - 1
    if (end && spare > 0) p.style.width = `${box.width - spare}px`
  })
  return (
    <p ref={at} {...rest}>
      {children}
    </p>
  )
}

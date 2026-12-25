'use client'

import { useEffect, useRef, useState } from 'react'
import { useStage } from '@/components/stage'

/** What moves a page by hand. */
const OWN = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const

/** What's on the page, for a laptop. The part you're reading is in ink. */
export function Contents({ list }: { list: { id: string; words: string }[] }) {
  useStage({ place: 'corner', ring: null })
  const [at, setAt] = useState(list[0]?.id)
  // One you chose stays the one in ink until you read on by yourself, also when it's too near the end to come to the top.
  const chosen = useRef<string | null>(null)
  useEffect(() => {
    const parts = list.map(x => document.getElementById(x.id)).filter(x => x != null)
    let t = 0
    const look = () => {
      t = 0
      if (chosen.current) return setAt(chosen.current)
      // The last one whose title has passed the upper third of the window; at the very end, the last one there is.
      const line = window.innerHeight / 3
      const end = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2
      const now = end ? parts[parts.length - 1] : (parts.filter(p => p.getBoundingClientRect().top <= line).pop() ?? parts[0])
      if (now) setAt(now.id)
    }
    const on = () => void (t ||= requestAnimationFrame(look))
    const own = () => void (chosen.current = null)
    chosen.current = parts.find(p => `#${p.id}` === window.location.hash)?.id ?? null
    look()
    for (const e of OWN) window.addEventListener(e, own, { passive: true })
    window.addEventListener('scroll', on, { passive: true })
    window.addEventListener('resize', on)
    return () => {
      cancelAnimationFrame(t)
      for (const e of OWN) window.removeEventListener(e, own)
      window.removeEventListener('scroll', on)
      window.removeEventListener('resize', on)
    }
  }, [list])
  return (
    <nav className="contents wide" aria-label="On this page">
      {list.map(x => (
        <a key={x.id} href={`#${x.id}`} aria-current={x.id === at ? 'true' : undefined} onClick={() => setAt((chosen.current = x.id))}>
          {x.words}
        </a>
      ))}
    </nav>
  )
}

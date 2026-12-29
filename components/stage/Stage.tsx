'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { useColumn } from '@/components/app/column'
import { useHx } from '@/components/app/state'
import { cx, Go, Tip, useTo } from '@/components/ui/kit'
import type { Tf } from '@/lib/markets/types'
import { Handles, listen, useAllCandles, type Handle, type Mark, type Said } from './chart'
import { SIZE_MS } from './chart/types'
import { sizeHere } from './sizes'
import { sceneNow, stage, useScene } from './useStage'
import type { At, By, Id } from './types'
import { watchWords } from './words'

/**
 * The stage as it stands in the frame (components/app/Frame.tsx): two canvases, what you can take hold of on them, and
 * where a tap on the ring and the dot goes. Mounted once, under every page. What's on it is the page's to say, with
 * useStage(); how it gets there is the engine's (stage.ts).
 */
export function Stage() {
  const root = useRef<HTMLDivElement>(null)
  const page = useRef<HTMLCanvasElement>(null)
  const ring = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const el = root.current!
    const offs = [stage.mount(el, page.current!, ring.current!), listen(el, stage.chart), watchWords(el, stage)]
    if (process.env.NODE_ENV !== 'production') Object.assign(window, { __stage: stage, __chart: stage.chart })
    return () => offs.reverse().forEach(off => off())
  }, [])

  const { at } = useColumn()
  useLayoutEffect(() => stage.stepping(at != null), [at])

  const market = useScene(s => s?.market?.id ?? null)
  const symbol = useScene(s => s?.market?.symbol ?? '')
  const tf = useScene(s => s?.tf ?? '1h')
  const brought = useScene(s => s?.candles !== undefined)
  const priced = useScene(s => s?.price !== undefined)
  /** The chart is something to work with here, not a picture. */
  const works = useScene(s => !!s?.market && ['trade', 'past', 'setup'].includes(s.place))
  const empty = useScene(s => s?.empty ?? null)

  const say = useCallback((h: Handle): Said => sceneNow()?.say?.(h) ?? { name: h.key, value: '' }, [])
  const remove = useCallback((m: Mark) => sceneNow()?.onRemove?.(m), [])
  const over = useOver(root)
  return (
    <div ref={root} style={{ position: 'absolute', inset: 0 }} {...(works ? { tabIndex: 0, role: 'group', 'aria-label': `${symbol} chart` } : {})} {...over.on}>
      <canvas ref={page} />
      <canvas ref={ring} style={{ pointerEvents: 'none' }} />
      {market && !brought && tf !== '8h' && tf !== '1m' && <Candles market={market} tf={tf} />}
      {market && !priced && <Price market={market} />}
      <Handles chart={stage.chart} follow={stage.follow} say={say} onRemove={remove} />
      <Links />
      {over.tip}
      {empty && (
        <p className="none" role="status">
          {empty}
        </p>
      )}
    </div>
  )
}

/** The market's own candles, and older ones as the chart asks for them. */
function Candles({ market, tf }: { market: string; tf: Tf }) {
  const { candles, older, ask } = useAllCandles(market, tf)
  useLayoutEffect(() => stage.feed({ market, tf, candles, older }), [market, tf, candles, older])
  useEffect(
    () =>
      stage.hear(e => {
        // A picture of one stretch has all it needs. And a chart in candles of another size asks in that size: not for these.
        if (e.what === 'older' && sceneNow()?.since == null && e.to - e.from <= 600 * SIZE_MS[tf]) ask(e.from, e.to)
      }),
    [ask, tf],
  )
  return null
}
function Price({ market }: { market: string }) {
  const { v } = useHx()
  const price = v.prices?.[market]?.price ?? v.perps.find(p => p.id === market)?.price ?? null
  useLayoutEffect(() => stage.price(market, price), [market, price])
  return null
}

/** Writes a place into an element, and only when it has moved. */
function put(el: HTMLElement | null, at: string | null) {
  if (!el) return
  const seen = at ? 'visible' : 'hidden'
  if (el.style.visibility !== seen) el.style.visibility = seen
  if (at && el.style.transform !== at) el.style.transform = at
}
const move = (x: number, y: number) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`

/** The ring and the dot are drawn; these are what you tap. */
function Links() {
  const to = useScene(s => (s?.ring ? s.to : null) ?? null)
  const you = useScene(s => s?.you ?? null)
  const ring = useRef<HTMLDivElement>(null)
  const dot = useRef<HTMLDivElement>(null)
  useLayoutEffect(
    () =>
      stage.follow(({ ring: r, dot: d }) => {
        put(ring.current, r.a > 0.5 && r.out ? move(r.x - r.out - 6, r.y - r.out - 6) : null)
        const side = `${Math.round(r.out + 6) * 2}px`
        if (ring.current && ring.current.style.width !== side) ring.current.style.width = ring.current.style.height = side
        put(dot.current, d.a > 0.5 ? move(d.x - 30, d.y - 30) : null)
      }),
    [to, you],
  )
  return (
    <>
      {to && (
        <div ref={ring} className="toring" style={{ visibility: 'hidden' }}>
          <Go href={to.href} aria-label={to.words} style={{ position: 'absolute', inset: 0, borderRadius: '50%' }}>
            {null}
          </Go>
        </div>
      )}
      {you && (
        <div ref={dot} style={{ position: 'absolute', left: 0, top: 0, visibility: 'hidden' }}>
          <Go className="you tap" href={you.href} aria-label={you.words}>
            {null}
          </Go>
        </div>
      )}
    </>
  )
}

/** Every strand of the ring and every step of the climb is a trade: which one is under your finger, in words. */
function useOver(root: React.RefObject<HTMLDivElement | null>) {
  const [on, setOn] = useState<{ id: Id; by: By; x: number; y: number; words: string; href?: string } | null>(null)
  const router = useRouter()
  const to = useTo()
  const find = (e: PointerEvent | MouseEvent) => {
    const { tell } = sceneNow() ?? {}
    if (!tell || !root.current) return null
    const box = root.current.getBoundingClientRect()
    const hit = stage.point(e.clientX - box.left, e.clientY - box.top)
    const said = hit && tell(hit.id, hit.by)
    return hit && said ? { ...hit, ...said } : null
  }
  /** A trade you can open looks like it. */
  const hand = (yes: boolean) => {
    const cursor = yes ? 'pointer' : ''
    if (root.current && root.current.style.cursor !== cursor) root.current.style.cursor = cursor
  }
  const away = () => {
    stage.point(null)
    hand(false)
    setOn(null)
  }
  // Another page, another ring: nothing of it is pointed at any more.
  const place = useScene(s => s?.place ?? null)
  useEffect(() => away, [place])
  return {
    on: {
      onPointerMove: (e: PointerEvent) => {
        if (e.pointerType === 'touch') return
        const hit = find(e)
        hand(hit?.href != null)
        setOn(was => (hit?.id === was?.id && hit?.by === was?.by && (!hit || (hit.x === was?.x && hit.y === was?.y)) ? was : hit))
      },
      onPointerLeave: away,
      // Before the ring's own link hears it.
      onClickCapture: (e: MouseEvent) => {
        const hit = find(e)
        if (!hit?.href) return
        e.preventDefault()
        e.stopPropagation()
        away()
        router.push(to(hit.href))
      },
    },
    tip: on && (
      <Tip x={on.x} y={on.y} w={stage.at.W}>
        {on.words}
      </Tip>
    ),
  }
}

type Spot = 'you' | 'hint' | 'ring' | 'start' | 'yours' | 'its'

/** Where words stand that belong to something on the stage: over, under or beside it. */
const here = { yours: sizeHere(), its: sizeHere(), ring: sizeHere() }
function spot(at: Spot, s: At): string | null {
  const { dot, ring, climb, phone, E, W, colX } = s
  const by = (x: number, y: number, dx = 0, dy = 0) => `translate(${dx}%, ${dy}%) ${move(x, y)}`
  switch (at) {
    case 'you':
      return dot.a > 0.01 ? by(dot.x - dot.r, dot.y + dot.r + (phone ? 7 : 11)) : null
    case 'hint': {
      // Under the dot when a line runs just over it.
      const under = stage.scene?.levels?.some(l => dot.price - s.y(l.price) > 1 && dot.price - s.y(l.price) < 26)
      return dot.a > 0.01 ? by(dot.x + dot.r + 14, dot.price + (under ? 5 : -5), 0, under ? 0 : -100) : null
    }
    case 'ring':
      if (ring.a < 0.01) return null
      if (phone) return by(W - E, ring.y + ring.out + 8, -100)
      return s.place === 'first' || s.place === 'after' || s.place === 'answer' || s.place === 'rise' ? by(colX, ring.y + ring.out + 20) : by(ring.x, ring.y + ring.out + 18, -50)
    case 'start':
      return climb && by(climb.start.x - dot.r, climb.start.y - dot.r - 10, 0, -100)
    case 'yours':
      return climb?.yours.length ? by(climb.yours[0].x - climb.r, climb.foot + (phone ? 12 : 18)) : null
    case 'its': {
      if (!climb?.its.length) return null
      // Where its practice begins, or past the words under yours when there are few of those.
      const past = climb.yours.length && here.yours.now.w ? climb.yours[0].x - climb.r + here.yours.now.w + (phone ? 16 : 28) : 0
      if (!phone) return by(Math.max(climb.its[0].x - climb.r, past), climb.foot + 18)
      // On a low phone the ring's name can hang as low as these words. They end before it, and give way where there's no room for both.
      const name = ring.y + ring.out + 8
      const { w, h } = here.ring.now
      const most = w && name < climb.foot + 31 && name + h > climb.foot + 12 ? W - E - w - 8 : Infinity
      const least = past + here.its.now.w
      return least - 8 > most ? null : by(Math.min(Math.max(climb.last.x + climb.r, least), most), climb.foot + 12, -100)
    }
  }
}

/** Words of the page that stand by something on the stage, and go along with it. */
export function Beside({ at, className, children, ...rest }: { at: Spot; children: ReactNode } & Omit<HTMLAttributes<HTMLDivElement>, 'style'>) {
  const el = useRef<HTMLDivElement>(null)
  // The words under the climb and the ring's name stand side by side, and need to know how wide the others are.
  useLayoutEffect(() => {
    const e = el.current
    if (!e || (at !== 'yours' && at !== 'its' && at !== 'ring')) return
    const seen = new ResizeObserver(() => {
      here[at].is(e, { w: e.offsetWidth, h: e.offsetHeight })
      stage.wake()
    })
    seen.observe(e)
    return () => {
      seen.disconnect()
      here[at].is(e, null)
    }
  }, [at])
  useLayoutEffect(
    () =>
      stage.follow(s => {
        put(el.current, spot(at, s))
        // What the story is about to say, and what you're leaving behind, isn't said meanwhile; the ring's name comes with it.
        const quiet = at === 'hint' ? s.running : at === 'start' ? s.going : at === 'ring' ? s.ring.a < 0.3 : false
        const a = quiet ? '0' : ''
        if (el.current && el.current.style.opacity !== a) el.current.style.opacity = a
      }),
    [at],
  )
  return (
    <div ref={el} className={cx('name', className)} data-at={at} style={{ visibility: 'hidden' }} {...rest}>
      {children}
    </div>
  )
}

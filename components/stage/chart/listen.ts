import type { Chart, Hit, Press } from './types'

/** From the browser's pointers, wheels and keys to the chart. The only file here, with Handles.tsx, that knows them. */

/** A pointer in the chart's own pixels, counted from the corner of the box it's painted in. */
export function pressOf(e: PointerEvent, box: { left: number; top: number }, on?: string): Press {
  return { id: e.pointerId, x: e.clientX - box.left, y: e.clientY - box.top, kind: e.pointerType === 'touch' || e.pointerType === 'pen' ? e.pointerType : 'mouse', t: e.timeStamp, on, shift: e.shiftKey }
}

const CURSOR: Record<Hit['on'], string> = { dot: 'grab', line: 'ns-resize', mark: 'pointer', level: 'crosshair', candle: 'crosshair', study: 'pointer', prices: 'ns-resize', times: 'ew-resize' }

/** Safari on a Mac tells a trackpad's pinch in its own way. */
type Gesture = Event & { scale: number; clientX: number; clientY: number }

/**
 * Gives the chart the hands and keys of an element: the box it's painted in. Sideways is the chart's and up and down
 * is the page's, until the chart really holds the finger. Returns what stops it.
 */
export function listen(el: HTMLElement, chart: Chart): () => void {
  const off = new AbortController()
  const on = <K extends keyof HTMLElementEventMap>(name: K, fn: (e: HTMLElementEventMap[K]) => void, passive = true) => el.addEventListener(name, fn, { signal: off.signal, passive })
  const press = (e: PointerEvent, on?: string) => pressOf(e, el.getBoundingClientRect(), on)
  const fingers = new Set<number>()
  /** The handle that's pressed: this box hears it before the handle itself does. A second finger joins the first one, wherever it lands. */
  const handle = (e: PointerEvent) => (fingers.size ? undefined : (e.target as Element).closest<HTMLElement>('.pins > [data-key]')?.dataset.key)

  const looks = () => {
    if (el.style.touchAction !== chart.touch) el.style.touchAction = chart.touch
  }
  Object.assign(el.style, { userSelect: 'none', webkitUserSelect: 'none', webkitTouchCallout: 'none' })
  looks()
  const stop = chart.on(e => e.what === 'wake' && looks())

  const point = (e: PointerEvent) => {
    const { x, y } = press(e)
    const hit = chart.hit(x, y)
    const cursor = e.buttons && chart.holding ? 'grabbing' : hit ? CURSOR[hit.on] : ''
    if (el.style.cursor !== cursor) el.style.cursor = cursor
  }
  on('pointerdown', e => {
    if (e.button > 0 || !chart.down(press(e, handle(e)))) return
    if (e.pointerType !== 'mouse') fingers.add(e.pointerId)
    el.setPointerCapture(e.pointerId)
  })
  on('pointermove', e => {
    chart.move(press(e))
    if (e.pointerType === 'mouse') point(e)
  })
  const up = (lost: boolean) => (e: PointerEvent) => {
    fingers.delete(e.pointerId)
    chart.up({ ...press(e), lost })
    if (e.pointerType === 'mouse') point(e)
  }
  on('pointerup', up(false))
  on('pointercancel', up(true))
  // After a pointer that's up already this says nothing new; before one, something took it away.
  on('lostpointercapture', up(true))
  on('pointerleave', () => chart.leave())

  // Once the chart has a finger the page stays where it is. The browser asks at the first move after it was put down.
  const hold = (e: TouchEvent) => {
    if (chart.holding && e.cancelable) e.preventDefault()
  }
  on('touchstart', hold, false)
  on('touchmove', hold, false)
  // A long press reads the candles: no menu over them.
  on('contextmenu', e => fingers.size > 0 && e.preventDefault(), false)

  on(
    'wheel',
    e => {
      const box = el.getBoundingClientRect()
      const unit = e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? box.height : 1
      if (chart.wheel({ x: e.clientX - box.left, y: e.clientY - box.top, dx: e.deltaX * unit, dy: e.deltaY * unit, pinch: e.ctrlKey, t: e.timeStamp })) e.preventDefault()
    },
    false,
  )
  let scale = 1
  const gesture = (e: Event) => {
    const g = e as Gesture
    e.preventDefault()
    // On a phone the fingers themselves have told the chart already.
    if (fingers.size || !g.scale) return
    const was = e.type === 'gesturestart' ? g.scale : scale
    scale = g.scale
    const box = el.getBoundingClientRect()
    if (scale !== was) chart.wheel({ x: g.clientX - box.left, y: g.clientY - box.top, dx: 0, dy: -Math.log(scale / was) / 0.011, pinch: true, t: e.timeStamp })
  }
  for (const name of ['gesturestart', 'gesturechange', 'gestureend']) el.addEventListener(name, gesture, { signal: off.signal, passive: false })

  on('keydown', e => {
    if (!e.metaKey && !e.ctrlKey && !e.altKey && chart.key(e)) e.preventDefault()
  })
  return () => {
    stop()
    off.abort()
  }
}

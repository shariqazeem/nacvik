import type { Chart } from '@/components/stage/chart'

/** For the pictures: hands that take hold of something on the chart and don't let go until they're told, as `window.__lab`. */
export function handsOf(chart: Chart, times: number[] = []) {
  let t = 0
  const press = (x: number, y: number, kind: 'mouse' | 'touch', on?: string, id = 90) => ({ id, x, y, kind, on, t: (t += 16) + performance.now() })
  const lab = {
    chart,
    /** Takes hold of a handle, or of a place, and moves it by so much. It stays held. */
    hold: (key: string | [number, number], dx = 0, dy = 0, kind: 'mouse' | 'touch' = 'mouse') => {
      const h = typeof key === 'string' ? chart.handles().find(k => k.key === key) : null
      const [x, y] = typeof key === 'string' ? [h?.x ?? 0, h?.y ?? 0] : key
      chart.down(press(x, y, kind, typeof key === 'string' ? key : undefined))
      for (let i = 1; i <= 12; i++) chart.move(press(x + (dx * i) / 12, y + (dy * i) / 12, kind))
      lab.at = [x + dx, y + dy]
    },
    at: [0, 0] as [number, number],
    drop: (kind: 'mouse' | 'touch' = 'mouse') => chart.up(press(...lab.at, kind)),
    tap: (key: string, kind: 'mouse' | 'touch' = 'mouse') => {
      const h = chart.handles().find(k => k.key === key)
      if (!h) return
      chart.down(press(h.x, h.y, kind, key))
      chart.up(press(h.x, h.y, kind, key))
    },
    hover: (x: number, y: number) => chart.move(press(x, y, 'mouse')),
    pinch: (x: number, y: number, from: number, to: number) => {
      chart.down(press(x - from / 2, y, 'touch', undefined, 91))
      chart.down(press(x + from / 2, y, 'touch', undefined, 92))
      for (let i = 1; i <= 12; i++) {
        const w = from + ((to - from) * i) / 12
        chart.move(press(x - w / 2, y, 'touch', undefined, 91))
        chart.move(press(x + w / 2, y, 'touch', undefined, 92))
      }
    },
    cost: () => ({ frames: times.length, ms: times.reduce((a, b) => a + b, 0) / (times.length || 1), worst: Math.max(...times) }),
  }
  ;(window as unknown as { __lab?: unknown }).__lab = lab
  return lab
}

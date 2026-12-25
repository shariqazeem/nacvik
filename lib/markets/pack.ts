import { TF_MS, type Candle, type Tf } from './types'

/**
 * Candles as they travel inside a page: when the first one began, then each as how many candles after it, open, high,
 * low, close. About a third of what the same list weighs as objects. What was traded in them stays behind: the chart
 * asks for the whole list as soon as it's here.
 */
export type Packed = { from: number; tf: Tf; rows: [number, number, number, number, number][] }

export function pack(list: Candle[], tf: Tf): Packed | null {
  if (!list.length) return null
  const from = list[0].ts
  return { from, tf, rows: list.map(c => [Math.round((c.ts - from) / TF_MS[tf]), c.o, c.h, c.l, c.c]) }
}

export const unpack = ({ from, tf, rows }: Packed): Candle[] => rows.map(([i, o, h, l, c]) => ({ ts: from + i * TF_MS[tf], o, h, l, c, v: 0 }))

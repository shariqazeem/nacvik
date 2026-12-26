import type { Candle } from '@/lib/markets/types'
import type { OwnOf } from './own'
import { AT } from './ownread'

/** The first candle that isn't the same in both lists: the longer one's next when one only goes on from the other. */
function changedAt(a: readonly Candle[], b: readonly Candle[]): number {
  if (a[0]?.ts !== b[0]?.ts) return 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const [x, y] = [a[i], b[i]]
    if (x !== y && (x.ts !== y.ts || x.c !== y.c || x.h !== y.h || x.l !== y.l || x.o !== y.o || x.v !== y.v)) return i
  }
  return n
}

/** A value at the i-th candle. null: nobody could know it yet. */
export type Row = (i: number) => number | null

/**
 * The lines a chart draws over and under its candles, each point worked out when it's asked for and then kept. They are the
 * sums your agent reads your own conditions with (./ownread.ts): the line you see is the line it trades. Every value looks
 * only at the candles up to its own, so when the price moves only the newest one is worked out again. Pure.
 */
export class OwnLine {
  cs: Candle[] = []
  private readonly rows = new Map<string, { kept: (number | null | undefined)[]; at: Row }>()

  take(cs: Candle[]) {
    if (cs === this.cs) return
    const from = changedAt(this.cs, cs)
    for (const { kept } of this.rows.values()) if (kept.length > from) kept.length = from
    this.cs = cs
  }
  /** `of` with its length and its factor, on every candle. The same one for as long as this lives. */
  row(of: OwnOf, n = 0, k = 0): Row {
    const key = `${of} ${n} ${k}`
    const has = this.rows.get(key)
    if (has) return has.at
    const kept: (number | null | undefined)[] = []
    const at: Row = i => {
      if (i < 0 || i >= this.cs.length) return null
      const had = kept[i]
      if (had !== undefined) return had
      const x = AT[of](this.cs, i, n, k, (o, j) => this.row(o, n, k)(j))
      return (kept[i] = x == null || !Number.isFinite(x) ? null : x)
    }
    this.rows.set(key, { kept, at })
    return at
  }
}

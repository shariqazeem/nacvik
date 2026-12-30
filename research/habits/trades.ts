/**
 * Every whole trade in the histories collect.py read, the way the app reads yours: put together from the fills
 * (lib/live/roundtrips.ts), with the trend, the level and the hour before it at the entry (lib/agent/market-read.ts), and
 * how far it went while it was open. One JSON object a line; an account is a number.
 *
 *   npx tsx research/habits/trades.ts <histories dir> <candles dir> <out.jsonl>
 */
import fs from 'node:fs'
import path from 'node:path'
import { readCandles, tradeContext } from '../../lib/agent/market-read'
import { fillFromPacifica, tripsFrom, type Fill } from '../../lib/live/roundtrips'
import type { Candle } from '../../lib/markets/types'

const [HISTORIES, CANDLES, OUT] = process.argv.slice(2)
const Q = 900_000
const H = 3_600_000
/** How far a trade went for or against its trader, in parts of the entry: run.py asks when each was first reached. */
const GRID = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30].map(x => x / 100)

type Bars = { q: Candle[]; h: Candle[]; at: Map<number, number>; hourAt: Map<number, number> }
const kept = new Map<string, Bars | null>()
function barsOf(symbol: string): Bars | null {
  if (kept.has(symbol)) return kept.get(symbol)!
  const file = path.join(CANDLES, `${symbol}.json`)
  if (!fs.existsSync(file)) {
    kept.set(symbol, null)
    return null
  }
  const q = (JSON.parse(fs.readFileSync(file, 'utf8')) as number[][]).map(([ts, o, h, l, c]) => ({ ts, o, h, l, c, v: 0 }))
  const h: Candle[] = []
  for (const c of q) {
    const ts = Math.floor(c.ts / H) * H
    const last = h.at(-1)
    if (last?.ts === ts) Object.assign(last, { h: Math.max(last.h, c.h), l: Math.min(last.l, c.l), c: c.c })
    else h.push({ ...c, ts })
  }
  const bars = { q, h, at: new Map(q.map((c, i) => [c.ts, i])), hourAt: new Map(h.map((c, i) => [c.ts, i])) }
  kept.set(symbol, bars)
  return bars
}

const lines: string[] = []
let read = 0
for (const f of fs.readdirSync(HISTORIES).filter(x => x.endsWith('.json')).sort()) {
  const { n, fills } = JSON.parse(fs.readFileSync(path.join(HISTORIES, f), 'utf8')) as { n: number; fills: Parameters<typeof fillFromPacifica>[0][] }
  // Perps only: a name with a dash in it is a spot market.
  const trades = tripsFrom(fills.map(x => fillFromPacifica(x)).filter((x): x is Fill => x != null && !x.symbol.includes('-')))
    .filter(t => t.closedAt != null && !t.truncated && t.exit != null)
    .sort((a, b) => a.openedAt - b.openedAt)
  let before: { closedAt: number; pnl: number; margin: number } | null = null
  for (const t of trades) {
    const way = t.side === 'long' ? 1 : -1
    const row: Record<string, unknown> = {
      a: n, s: t.symbol, d: way, at: t.openedAt, end: t.closedAt, usd: +t.notional.toFixed(2), r: +(t.pnl / t.notional).toFixed(6), pnl: +t.pnl.toFixed(4),
      fee: +(t.fees / t.notional).toFixed(6), adds: t.adds, parts: t.partials, liq: t.liquidated ? 1 : 0, move: +(((t.exit! - t.entry) / t.entry) * way).toFixed(6),
    }
    const bars = barsOf(t.symbol)
    const q0 = Math.floor(t.openedAt / Q) * Q
    const i = bars?.at.get(q0)
    if (bars && i != null && i >= 200) {
      // Only what had closed when it opened: the candle still forming holds the entry and nothing after it.
      const open = bars.q[i].o
      const m15 = [...bars.q.slice(i - 199, i), { ts: q0, o: open, h: Math.max(open, t.entry), l: Math.min(open, t.entry), c: t.entry, v: 0 }]
      const h0 = Math.floor(q0 / H) * H
      const j = bars.hourAt.get(h0)
      const part = m15.filter(c => c.ts >= h0)
      const h1 = j == null ? [] : [...bars.h.slice(Math.max(0, j - 199), j), { ts: h0, o: part[0].o, h: Math.max(...part.map(c => c.h)), l: Math.min(...part.map(c => c.l)), c: t.entry, v: 0 }]
      const sec = Math.floor(t.openedAt / 1000)
      const ctx = tradeContext(readCandles(m15, h1, t.entry, 15), { side: t.side, leverage: 1, margin: t.notional, equity: 0, entry: t.entry, stop: null, target: null }, before && before.closedAt <= sec ? before : null, sec)
      Object.assign(row, { trend: ctx.withTrend === true ? 1 : ctx.withTrend === false ? -1 : 0, level: ctx.atLevel ? 1 : 0, m1: ctx.move1h != null ? +(ctx.move1h * way).toFixed(5) : null })
      // How it went, by the candles wholly inside it.
      const [up, dn] = [GRID.map((): number | null => null), GRID.map((): number | null => null)]
      let [best, worst, k] = [0, 0, 0]
      for (let c = i + 1; c < bars.q.length && bars.q[c].ts + Q <= t.closedAt!; c++) {
        k++
        const [high, low] = [(bars.q[c].h - t.entry) / t.entry, (bars.q[c].l - t.entry) / t.entry]
        best = Math.max(best, way > 0 ? high : -low)
        worst = Math.max(worst, way > 0 ? -low : high)
        GRID.forEach((x, g) => {
          if (up[g] == null && best >= x) up[g] = k
          if (dn[g] == null && worst >= x) dn[g] = k
        })
      }
      Object.assign(row, { k, best: +best.toFixed(5), worst: +worst.toFixed(5), up, dn })
      read++
    }
    lines.push(JSON.stringify(row))
    before = { closedAt: Math.floor(t.closedAt! / 1000), pnl: t.pnl, margin: t.notional }
  }
}
fs.writeFileSync(OUT, lines.join('\n') + '\n')
console.log(`${lines.length} trades, ${read} of them with their chart`)

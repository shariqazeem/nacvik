/**
 * How often does a position get liquidated, by leverage? A long and a short are opened at 00:00 UTC every day of
 * the year at that candle's mark price, with no stop, and held. Each is checked on every 15-minute candle of the
 * same UTC day (and, separately, of the next 30 days) against the liquidation price from the app's own maths
 * (`liquidationPrice` in lib/practice/math.ts: maintenance is half the margin of the market's maximum leverage).
 * So that midnight isn't special, it also opens one at every 15-minute mark of the year and holds it 24 hours.
 *
 * Pure: the year of Pacifica mark prices in ../ready-rule/data, no database, no network.
 *
 *   npx tsx research/liquidation/run.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { hitLiquidation, liquidationPrice, maintenanceRate, type Side } from '../../lib/practice/math'
import { DAY, loadPrices, M15 } from '../ready-rule/sim'

const HERE = path.dirname(new URL(import.meta.url).pathname)
const PER_DAY = DAY / M15
const HOLD = 30
const LEVERAGES = [2, 3, 5, 10, 20, 25, 50]

const iso = (t: number) => new Date(t).toISOString().slice(0, 10)

/** The first candle index at or after `from` where the position is liquidated, before `to`; -1 if never. NaN candles are skipped. */
function firstHit(low: Float64Array, high: Float64Array, side: Side, liq: number, from: number, to: number): number {
  for (let g = from; g < to; g++) {
    const p = side === 'long' ? low[g] : high[g]
    if (!Number.isNaN(p) && hitLiquidation(side, liq, p)) return g
  }
  return -1
}

const prices = loadPrices(path.join(HERE, '..', 'ready-rule', 'data'))
const days = Math.floor(prices.n / PER_DAY)
mkdirSync(path.join(HERE, 'results'), { recursive: true })

for (const m of prices.markets) {
  const rows = []
  for (const leverage of LEVERAGES.filter(l => l <= m.maxLeverage)) {
    for (const side of ['long', 'short'] as Side[]) {
      const sameDay: string[] = []
      let opened = 0
      let held = 0
      let heldLiquidated = 0
      for (let d = 0; d < days; d++) {
        const g0 = d * PER_DAY
        const entry = m.o[g0]
        if (Number.isNaN(entry)) continue
        opened++
        const liq = liquidationPrice(entry, side, leverage, m.maxLeverage)
        if (firstHit(m.l, m.h, side, liq, g0, g0 + PER_DAY) >= 0) sameDay.push(iso(prices.t0 + d * DAY))
        if (d + HOLD <= days) {
          held++
          if (firstHit(m.l, m.h, side, liq, g0, g0 + HOLD * PER_DAY) >= 0) heldLiquidated++
        }
      }
      // Every 15-minute start with a full 24 hours after it, so no one hour of the day decides the answer.
      let starts = 0
      let startsLiquidated = 0
      for (let g = 0; g + PER_DAY <= prices.n; g++) {
        const entry = m.o[g]
        if (Number.isNaN(entry)) continue
        starts++
        if (firstHit(m.l, m.h, side, liquidationPrice(entry, side, leverage, m.maxLeverage), g, g + PER_DAY) >= 0) startsLiquidated++
      }
      rows.push({ leverage, side, liquidationMove: +(1 / leverage - maintenanceRate(m.maxLeverage)).toFixed(4), opened, sameDay: sameDay.length, sameDayDates: sameDay, held, [`within${HOLD}Days`]: heldLiquidated, anyStart: starts, anyStartWithin24h: startsLiquidated })
    }
  }
  const noPrice = Array.from({ length: days }, (_, d) => d).filter(d => Number.isNaN(m.o[d * PER_DAY])).map(d => iso(prices.t0 + d * DAY))
  const out = {
    meta: {
      market: m.symbol,
      maxLeverage: m.maxLeverage,
      maintenance: maintenanceRate(m.maxLeverage),
      from: iso(prices.t0),
      to: iso(prices.t0 + (days - 1) * DAY),
      days,
      noPriceAtMidnight: noPrice,
      opens: '00:00 UTC, at the mark price of that 15-minute candle',
      checked: "every 15-minute candle's low (long) or high (short), against the app's liquidation price",
    },
    rows,
  }
  writeFileSync(path.join(HERE, 'results', `${m.symbol}.json`), JSON.stringify(out, null, 1) + '\n')
  console.log(`\n${m.symbol} (max ${m.maxLeverage}×, maintenance ${(maintenanceRate(m.maxLeverage) * 100).toFixed(1)}%), ${out.meta.from} to ${out.meta.to}`)
  for (const r of rows) console.log(`  ${String(r.leverage).padStart(2)}× ${r.side.padEnd(5)}  same day ${String(r.sameDay).padStart(3)} of ${r.opened}   within ${HOLD} days ${String(r[`within${HOLD}Days`]).padStart(3)} of ${r.held}   any start, 24 h ${((r.anyStartWithin24h / r.anyStart) * 100).toFixed(1).padStart(5)}%`)
}

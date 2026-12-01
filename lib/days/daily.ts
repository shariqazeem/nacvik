import { db, now } from '@/lib/db'
import type { Candle } from '@/lib/markets/types'
import { hourly, topMovers } from './coingecko'

/**
 * Today's Hard Day: yesterday's biggest mover among the top 1,000 coins on CoinGecko, played blind by
 * everyone. Just after 00:00 UTC it takes the coin that moved most in 24 hours, the 48 hours up to
 * midnight with ten days before them, and keeps it as a day in the catalogue (so the catalogue grows
 * by one real day every day). If no mover has clean hourly history, today's day comes from the catalogue.
 */

const WARMUP = 240
const HOURS = 48
const CONTEXT = 24

export const dailyIdFor = (date = new Date()) => `daily-${date.toISOString().slice(0, 10)}`

export async function ensureDaily(date = new Date()): Promise<string | null> {
  const id = dailyIdFor(date)
  if (db().prepare('SELECT 1 FROM days WHERE id = ?').get(id)) return id
  // Give CoinGecko's 24-hour window a few minutes past midnight to close.
  const midnight = Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 1000)
  if (now() - midnight < 300) return null
  const movers = await topMovers()
  for (const c of movers.slice(0, 8)) {
    try {
      const candles = (await hourly(c.id, midnight - (WARMUP + HOURS + 12) * 3600, midnight)).filter(k => k.ts <= midnight * 1000)
      if (candles.length < WARMUP + HOURS) continue
      const slice = candles.slice(-(WARMUP + HOURS))
      // No missing hours in what's shown (the day and the hours before it).
      const shown = slice.slice(WARMUP - CONTEXT)
      if (shown.some((k, i) => i > 0 && k.ts - shown[i - 1].ts !== 3_600_000)) continue
      const day = slice.slice(WARMUP)
      const open = slice[WARMUP - 1].c
      if (!(open > 0)) continue
      const fall = (Math.min(...day.map(k => k.l)) - open) / open
      const rise = (Math.max(...day.map(k => k.h)) - open) / open
      const kind = Math.max(Math.abs(fall), rise) < 0.05 ? 'quiet' : Math.abs(fall) > rise ? 'crash' : 'pump'
      const move = kind === 'crash' ? fall : kind === 'pump' ? rise : (day[day.length - 1].c - open) / open
      db()
        .prepare("INSERT OR IGNORE INTO days (id, coin, symbol, name, kind, start_ts, end_ts, hours_per_candle, max_leverage, warmup, candles, source, move, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 10, ?, ?, 'CoinGecko', ?, ?)")
        .run(id, c.id, c.symbol.toUpperCase(), c.name, kind, day[0].ts, day[day.length - 1].ts, WARMUP, JSON.stringify(slice satisfies Candle[]), move, now())
      return id
    } catch {
      // Next mover.
    }
  }
  return null
}

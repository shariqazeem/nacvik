/**
 * Builds the Hard Days catalogue from CoinGecko's hourly history: the biggest crashes, pumps and the
 * quietest stretches per coin, each with ten days of candles before it for the agent's read.
 *
 *   npx tsx scripts/find-days.ts           fetch (or reuse the cache in var/cg-cache) and write `days`
 *
 * Needs COINGECKO_API_KEY in the environment (.env.local). Raw history is cached so a re-run is cheap.
 */
import fs from 'node:fs'
import path from 'node:path'
import { db, now } from '../lib/db'
import { hourly } from '../lib/days/coingecko'
import { findDays } from '../lib/days/finder'
import type { Candle } from '../lib/markets/types'

for (const line of fs.existsSync('.env.local') ? fs.readFileSync('.env.local', 'utf8').split('\n') : []) {
  const m = line.match(/^([A-Z_]+)=(.*)$/)
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2]
}

type Coin = { id: string; symbol: string; name: string; maxLev: number; since: string; meme?: boolean }
const COINS: Coin[] = [
  { id: 'solana', symbol: 'SOL', name: 'Solana', maxLev: 25, since: '2020-09-01' },
  { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', maxLev: 40, since: '2018-03-01' },
  { id: 'ethereum', symbol: 'ETH', name: 'Ethereum', maxLev: 25, since: '2018-03-01' },
  { id: 'bonk', symbol: 'BONK', name: 'Bonk', maxLev: 10, since: '2023-01-10', meme: true },
  { id: 'dogwifcoin', symbol: 'WIF', name: 'dogwifhat', maxLev: 10, since: '2024-01-05', meme: true },
  { id: 'jupiter-exchange-solana', symbol: 'JUP', name: 'Jupiter', maxLev: 10, since: '2024-02-05', meme: true },
]
const WINDOW = 48
const WARMUP = 240
const CACHE = path.join(process.cwd(), 'var', 'cg-cache')

async function history(c: Coin): Promise<Candle[]> {
  fs.mkdirSync(CACHE, { recursive: true })
  const file = path.join(CACHE, `${c.id}.json`)
  const to = Math.floor(Date.now() / 1000)
  if (fs.existsSync(file)) {
    const cached = JSON.parse(fs.readFileSync(file, 'utf8')) as { to: number; candles: Candle[] }
    if (to - cached.to < 6 * 3600) return cached.candles
  }
  const from = Math.floor(new Date(`${c.since}T00:00:00Z`).getTime() / 1000)
  const candles = await hourly(c.id, from, to)
  fs.writeFileSync(file, JSON.stringify({ to, candles }))
  return candles
}

async function main() {
  const d = db()
  const put = d.prepare(`INSERT INTO days (id, coin, symbol, name, kind, start_ts, end_ts, hours_per_candle, max_leverage, warmup, candles, source, move, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'CoinGecko', ?, ?)
    ON CONFLICT(id) DO UPDATE SET candles = excluded.candles, move = excluded.move, max_leverage = excluded.max_leverage`)
  let total = 0
  for (const c of COINS) {
    const candles = await history(c)
    const found = findDays(candles, {
      window: WINDOW,
      warmup: WARMUP,
      context: 24,
      crash: c.meme ? 0.3 : 0.15,
      pump: c.meme ? 0.4 : 0.15,
      quiet: c.meme ? 0.06 : 0.025,
      take: { crash: 6, pump: 3, quiet: 3 },
    })
    const ids: string[] = []
    for (const f of found) {
      const slice = candles.slice(f.start - WARMUP, f.end)
      const start = candles[f.start].ts
      const id = `${c.symbol.toLowerCase()}-${new Date(start).toISOString().slice(0, 10)}-${f.kind}`
      put.run(id, c.id, c.symbol, c.name, f.kind, start, candles[f.end - 1].ts, c.maxLev, WARMUP, JSON.stringify(slice), f.move, now())
      ids.push(id)
      total++
    }
    // Days the finder no longer picks go, unless someone has already played them.
    const stale = (d.prepare('SELECT id FROM days WHERE coin = ?').all(c.id) as { id: string }[]).filter(r => !ids.includes(r.id))
    for (const r of stale) d.prepare('DELETE FROM days WHERE id = ? AND NOT EXISTS (SELECT 1 FROM day_runs WHERE day_id = ?)').run(r.id, r.id)
    console.log(`${c.symbol}: ${candles.length} hourly candles, ${found.length} days (${found.map(f => `${f.kind} ${(f.move * 100).toFixed(0)}%`).join(', ')})`)
  }
  console.log(`catalogue: ${total} days written`)
}

main().catch(e => {
  console.error(String(e?.message ?? e).slice(0, 300))
  process.exit(1)
})

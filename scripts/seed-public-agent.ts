/**
 * LAYOUT STILLS ONLY. This must never reach production, and nothing it writes is a real record.
 *
 * Makes one public agent, /r/example-agent, in this checkout's LOCAL database, so the screens can take
 * stills of a filled public page: a wallet-signed account (a fixed test key, never a real wallet), 12
 * practice trades of yours and 9 of the agent's at prices like today's, a strategy headline, three Playbook
 * rules (one from a correction), its steps, two real orders with stops (one closed by its stop) and one $25
 * deposit. Every number is made up for the layout.
 *
 *   npx tsx scripts/seed-public-agent.ts
 *
 * It refuses to run with NODE_ENV=production, against any database but this checkout's var/parallaxpay.db,
 * in the VM's checkout, or when the site address isn't a local one. Running it again replaces the example
 * agent's records. It asks nothing of the network: no Pacifica, no Claude, no CoinGecko. The agent can't
 * trade (its strategy allows no trades a day), so a local engine leaves it alone.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import bs58 from 'bs58'
import nacl from 'tweetnacl'
import type { Side } from '../lib/practice/math'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LOCAL_DB = path.join(REPO, 'var', 'parallaxpay.db')
const NAME = 'example-agent'

function refuse(why: string): never {
  console.error(`seed-public-agent refused: ${why} It's for layout stills on a local database only.`)
  process.exit(1)
}

/** NEXT_PUBLIC_SITE_URL from the environment or .env.local (only that line is read). */
function siteUrl(): string | null {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL
  try {
    const line = fs
      .readFileSync(path.join(REPO, '.env.local'), 'utf8')
      .split('\n')
      .find(l => l.startsWith('NEXT_PUBLIC_SITE_URL='))
    return line ? line.slice('NEXT_PUBLIC_SITE_URL='.length).trim().replace(/^["']|["']$/g, '') : null
  } catch {
    return null
  }
}

if (process.env.NODE_ENV === 'production') refuse('NODE_ENV is production.')
process.env.DB_FILE ??= LOCAL_DB
if (path.resolve(process.env.DB_FILE) !== LOCAL_DB) refuse(`DB_FILE is ${process.env.DB_FILE}, not this checkout's var/parallaxpay.db.`)
if (REPO.startsWith('/home/ubuntu/')) refuse('This is the VM’s checkout.')
const site = siteUrl()
if (site && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(site)) refuse(`The site address is ${site}.`)
if (site) process.env.NEXT_PUBLIC_SITE_URL = site

// Only now does anything open the database.
const { db, now } = await import('../lib/db')
const { ensureUser } = await import('../lib/practice/book')
const { liquidationPrice, START_BALANCE, TAKER_FEE } = await import('../lib/practice/math')
const { newChallenge, verifyChallenge } = await import('../lib/session')
const { learn } = await import('../lib/agent/learn')
const { positionsOf } = await import('../lib/practice/book')
const { tradeContext } = await import('../lib/agent/read')
const { correct, rulesFor } = await import('../lib/agent/coach')
const { ensureSteps, fillSteps, step } = await import('../lib/agent/steps')
const { ensure: ensureLive } = await import('../lib/live/store')
const { setPublic, publicAgent } = await import('../lib/agent/public')
const { mindOf } = await import('../lib/agent/mind')

// A fixed test key, so a second run replaces the same example account.
const kp = nacl.sign.keyPair.fromSeed(crypto.createHash('sha256').update('nacvik example agent: layout stills only').digest())
const wallet = bs58.encode(kp.publicKey)
const d = db()
const t = now()
const DAY = 86_400
const r2 = (n: number) => Math.round(n * 100) / 100

// ---- the account: signed in with its own wallet signature, like anyone's ----
ensureUser(wallet)
{
  const { nonce, message } = newChallenge(wallet, 'localhost:3100')
  verifyChallenge(wallet, nonce, bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey)))
}

// ---- a clean slate for the example account (and its name) ----
// (Each of these makes its table if this database doesn't have it yet.)
ensureSteps()
ensureLive()
mindOf(wallet)
publicAgent(NAME)
rulesFor(wallet, null, 0)
const tables = new Set((d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(r => r.name))
for (const table of ['positions', 'agent_steps', 'agent_steps_filled', 'coach_rules', 'agent_minds', 'live_orders', 'live_activity', 'live_proposals', 'agent_proposals', 'agent_public', 'events']) {
  if (tables.has(table)) d.prepare(`DELETE FROM ${table} WHERE wallet = ?`).run(wallet)
}
d.prepare('DELETE FROM agent_public WHERE slug = ?').run(NAME)

// ---- practice trades: 12 of yours, 9 of the agent's ----
type Plan = {
  daysAgo: number
  hours: number
  symbol: 'SOL' | 'ETH' | 'BTC'
  side: Side
  leverage: number
  margin: number
  entry: number
  /** Where it closed, as a move from the entry; the stop and take profit sit 2% and 3% away. */
  how: 'stop' | 'target' | number
  trend: 'up' | 'down' | 'flat'
  because?: 'trend' | 'level' | 'dip' | 'pump' | 'hunch'
  why?: string
}
const MAX_LEV = { SOL: 20, ETH: 50, BTC: 50 }
const STOP = 0.02
const TARGET = 0.03

const yours: Plan[] = [
  { daysAgo: 10.2, hours: 3, symbol: 'SOL', side: 'long', leverage: 3, margin: 40, entry: 66.1, how: 'target', trend: 'up', because: 'level' },
  { daysAgo: 9.8, hours: 2, symbol: 'SOL', side: 'long', leverage: 5, margin: 50, entry: 67.4, how: 'stop', trend: 'up', because: 'dip' },
  { daysAgo: 9.1, hours: 5, symbol: 'ETH', side: 'short', leverage: 3, margin: 30, entry: 1688, how: 'target', trend: 'up', because: 'level' },
  { daysAgo: 8.4, hours: 4, symbol: 'SOL', side: 'long', leverage: 4, margin: 40, entry: 65.2, how: 0.0169, trend: 'up', because: 'trend' },
  { daysAgo: 7.9, hours: 6, symbol: 'BTC', side: 'long', leverage: 3, margin: 50, entry: 55_420, how: 'stop', trend: 'flat', because: 'hunch' },
  { daysAgo: 7.2, hours: 3, symbol: 'SOL', side: 'short', leverage: 3, margin: 30, entry: 70.85, how: 'target', trend: 'up', because: 'level' },
  { daysAgo: 6.5, hours: 2, symbol: 'SOL', side: 'long', leverage: 5, margin: 60, entry: 71.3, how: 'stop', trend: 'up', because: 'pump' },
  { daysAgo: 5.6, hours: 5, symbol: 'ETH', side: 'long', leverage: 3, margin: 30, entry: 1612.5, how: 'target', trend: 'up', because: 'level' },
  { daysAgo: 4.7, hours: 4, symbol: 'SOL', side: 'long', leverage: 3, margin: 40, entry: 68.1, how: 'target', trend: 'up', because: 'level' },
  { daysAgo: 3.3, hours: 7, symbol: 'BTC', side: 'short', leverage: 3, margin: 40, entry: 54_980, how: 'stop', trend: 'up', because: 'hunch' },
  { daysAgo: 2.1, hours: 3, symbol: 'SOL', side: 'long', leverage: 3, margin: 40, entry: 67.6, how: 'target', trend: 'up', because: 'dip' },
  { daysAgo: 0.9, hours: 2, symbol: 'ETH', side: 'long', leverage: 3, margin: 30, entry: 1645, how: -0.0041, trend: 'up', because: 'trend' },
]
const agents: Plan[] = [
  { daysAgo: 8.8, hours: 4, symbol: 'SOL', side: 'long', leverage: 3, margin: 25, entry: 66.4, how: 'target', trend: 'up', why: 'Price dipped to $66.20, a level it bounced off before, and closed back above it, with the 1-hour trend up.' },
  { daysAgo: 8.1, hours: 6, symbol: 'ETH', side: 'long', leverage: 3, margin: 25, entry: 1601, how: 'target', trend: 'up', why: 'The 1-hour trend is up, and price dipped to its recent average and held.' },
  { daysAgo: 7.4, hours: 3, symbol: 'SOL', side: 'long', leverage: 3, margin: 25, entry: 69.9, how: 'stop', trend: 'up', why: 'Price dipped to $69.70, a level it bounced off before, and closed back above it, with the 1-hour trend up.' },
  { daysAgo: 6.8, hours: 5, symbol: 'SOL', side: 'short', leverage: 2, margin: 25, entry: 71.6, how: 'target', trend: 'down', why: 'Price rose to $71.80, a level it turned down from before, and closed back below it, with the 1-hour trend down.' },
  { daysAgo: 5.9, hours: 4, symbol: 'ETH', side: 'long', leverage: 3, margin: 25, entry: 1618, how: 'target', trend: 'up', why: 'The 1-hour trend is up, and price dipped to its recent average and held.' },
  { daysAgo: 4.9, hours: 6, symbol: 'BTC', side: 'long', leverage: 2, margin: 30, entry: 53_900, how: 'stop', trend: 'up', why: 'The 1-hour trend is up, and price dipped to its recent average and held.' },
  { daysAgo: 3.8, hours: 3, symbol: 'SOL', side: 'long', leverage: 3, margin: 25, entry: 67.9, how: 'target', trend: 'up', why: 'Price dipped to $67.70, a level it bounced off before, and closed back above it, with the 1-hour trend up.' },
  { daysAgo: 2.6, hours: 5, symbol: 'SOL', side: 'long', leverage: 3, margin: 25, entry: 68.3, how: 'target', trend: 'up', why: 'The 1-hour trend is up, and price dipped to its recent average and held.' },
  { daysAgo: 1.4, hours: 4, symbol: 'ETH', side: 'short', leverage: 3, margin: 25, entry: 1662, how: 'stop', trend: 'down', why: 'Price rose to $1,668.00, a level it turned down from before, and closed back below it, with the 1-hour trend down.' },
]

const insertPosition = d.prepare(
  `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo, context)
   VALUES (?, ?, ?, ?, 'perp', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'closed', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
)
function trade(who: 'you' | 'agent', p: Plan, prev: { closedAt: number; pnl: number; margin: number } | null) {
  const dir = p.side === 'long' ? 1 : -1
  const openedAt = Math.round(t - p.daysAgo * DAY)
  const closedAt = openedAt + p.hours * 3_600
  const stop = p.entry * (1 - dir * STOP)
  const target = p.entry * (1 + dir * TARGET)
  const exit = p.how === 'stop' ? stop : p.how === 'target' ? target : p.entry * (1 + p.how)
  const size = p.margin * p.leverage
  const qty = size / p.entry
  const feeOpen = size * TAKER_FEE
  const feeClose = qty * exit * TAKER_FEE
  const pnl = (exit - p.entry) * qty * dir - feeOpen - feeClose
  const read = {
    price: p.entry,
    trend: p.trend,
    move1h: dir * 0.004,
    move24h: dir * 0.012,
    rsi15m: p.side === 'long' ? 41 : 59,
    rsi1h: p.side === 'long' ? 48 : 54,
    support: p.entry * 0.994,
    resistance: p.entry * 1.006,
    atr1h: 0.009,
  }
  const ctx = {
    ...tradeContext(read, { side: p.side, leverage: p.leverage, margin: p.margin, equity: START_BALANCE, entry: p.entry, stop, target }, prev, openedAt),
    ...(p.because ? { because: p.because } : {}),
    ...(p.why ? { why: p.why, by: 'claude' } : {}),
  }
  insertPosition.run(
    wallet,
    who,
    `pac-${p.symbol}`,
    p.symbol,
    p.side,
    p.leverage,
    MAX_LEV[p.symbol],
    p.margin,
    size,
    qty,
    p.entry,
    liquidationPrice(p.entry, p.side, p.leverage, MAX_LEV[p.symbol]),
    stop,
    target,
    feeOpen,
    openedAt,
    openedAt,
    closedAt,
    exit,
    feeClose,
    pnl,
    typeof p.how === 'number' ? 'manual' : p.how,
    Math.max(p.entry, exit) * 1.002,
    Math.min(p.entry, exit) * 0.998,
    JSON.stringify(ctx),
  )
  return { closedAt, pnl, margin: p.margin }
}
const totals = { you: 0, agent: 0 }
for (const [who, plans] of [['you', yours], ['agent', agents]] as const) {
  let prev: { closedAt: number; pnl: number; margin: number } | null = null
  for (const p of plans) {
    prev = trade(who, p, prev)
    totals[who] += prev.pnl
  }
}
for (const who of ['you', 'agent'] as const) d.prepare('UPDATE accounts SET balance = ? WHERE wallet = ? AND who = ?').run(r2(START_BALANCE + totals[who]), wallet, who)

// ---- the strategy from your trades, its headline, and your correction ----
const learned = learn(positionsOf(wallet, 'you', 'closed', 500))
if (!learned.strategy) throw new Error('The example trades made no strategy; check the plans above.')
// No trades a day: the example agent can't act, so a local engine never asks Claude about it.
const strategy = { ...learned.strategy, maxPerDay: 0 }
const startedAt = Math.round(t - 9 * DAY)
const writtenAt = Math.round(t - 2 * DAY)
d.prepare("UPDATE agents SET status = 'trading', learned = ?, trained_on = ?, version = 3, started_at = ?, updated_at = ? WHERE wallet = ?").run(JSON.stringify({ ...learned, strategy }), learned.trades, startedAt, writtenAt, wallet)
d.prepare('INSERT INTO agent_minds (wallet, strategy, trades, written_at) VALUES (?, ?, ?, ?) ON CONFLICT(wallet) DO UPDATE SET strategy = excluded.strategy, trades = excluded.trades, written_at = excluded.written_at').run(
  wallet,
  JSON.stringify({
    ...strategy,
    by: 'claude',
    headline: 'You trade SOL and ETH both ways at levels price respected before, with a stop about 2% away. Your best trades came at those levels; your losses came from chasing a move and from trades on a hunch.',
  }),
  learned.trades,
  writtenAt,
)
const correctedAt = Math.round(t - 4 * DAY)
correct(wallet, 'leverage', 3, 'practice')
d.prepare("UPDATE coach_rules SET at = ? WHERE wallet = ? AND key = 'leverage' AND source = 'correction'").run(correctedAt, wallet)

// ---- real money: two of its orders with stops (one closed by its stop), and one $25 deposit ----
const insertOrder = d.prepare(
  "INSERT INTO live_orders (wallet, who, symbol, side, amount, notional, leverage, stop, target, why, by, order_id, reduce_only, state, fill, at, closed_at, exit, pnl, close_reason) VALUES (?, 'agent', ?, ?, ?, ?, ?, ?, ?, ?, 'claude', ?, 0, 'sent', ?, ?, ?, ?, ?, ?)",
)
const solAt = Math.round(t - 3 * DAY)
const solQty = 0.65
const solFill = 69.2
const solStop = 67.82
const solLoss = r2((solStop - solFill) * solQty - (solFill + solStop) * solQty * 0.0004)
const solRow = Number(
  insertOrder.run(wallet, 'SOL', 'long', String(solQty), r2(solQty * solFill), 3, String(solStop), '71.28', 'Price dipped to $69.00, a level it bounced off before, and closed back above it, with the 1-hour trend up.', 980_001, solFill, solAt, solAt + 5 * 3_600, solStop, solLoss, 'stop')
    .lastInsertRowid,
)
const ethAt = Math.round(t - 6 * 3_600)
insertOrder.run(wallet, 'ETH', 'long', '0.027', r2(0.027 * 1631.5), 3, '1598.9', '1680.4', 'The 1-hour trend is up, and price dipped to its recent average and held.', 980_002, 1631.5, ethAt, null, null, null, null)
const depositAt = Math.round(t - 3.2 * DAY)
d.prepare("INSERT INTO live_activity (wallet, kind, amount, tx, status, at, updated_at) VALUES (?, 'deposit', 25, ?, 'done', ?, ?)").run(
  wallet,
  bs58.encode(crypto.createHash('sha512').update('example deposit, layout stills only').digest()),
  depositAt,
  depositAt,
)

// ---- its steps: the trades' own come from the records above; three more in its words ----
step(wallet, 'practice', 'learn', 'I have a strategy from your trades.', { key: 'seed:ready', at: startedAt - 3_600 })
step(wallet, 'practice', 'learn', 'You said too much leverage, so I took it to 3× and I’ll keep the next ones there.', { key: 'seed:correction', at: correctedAt })
step(wallet, 'real', 'read', 'SOL $69.20 on Pacifica, $69.17 on CoinGecko.', { key: `pc:${solRow}`, at: solAt - 5, ref: { orderId: solRow, symbol: 'SOL' } })
fillSteps(wallet, true)

// ---- public, under its name; no wallet shown ----
const setting = setPublic(wallet, { on: true, name: NAME, showWallet: false })
const page = publicAgent(NAME)
if (!page) throw new Error('The example agent isn’t public; nothing to show.')
console.log(
  `${setting.url}  (layout stills only: ${page.practice.you.trades} trades of yours, ${page.practice.agent.trades} of the agent’s, ${page.playbook.length} Playbook rules, ${page.steps.length} steps, ${page.orders.length} real orders, ${page.deposits.length} deposit)`,
)

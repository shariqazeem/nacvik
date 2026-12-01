import { db, event, now } from '@/lib/db'
import { agentOf } from '@/lib/agent/trader'
import { decide } from '@/lib/agent/decide'
import { readMarket } from '@/lib/agent/read'
import { pacMarkets, pacPrices } from '@/lib/markets/pacifica'
import { messageFor, PACIFICA_EXPIRY_MS } from './sign'
import { newAgentKey, open } from './keys'
import { bindAgent, marketOrder, pacAccount, pacPositions, toStep, updateLeverage } from './pacifica'

/**
 * Going live: your agent trades your own Pacifica account, with the limits you set, using a key you
 * bound with one wallet signature. You keep custody: deposits and withdrawals are yours, from your
 * wallet. Every order goes out with its stop loss and take profit attached on the exchange.
 */

export type LiveStatus = 'off' | 'on' | 'paused'
export type Limits = { maxLeverage: number; maxPositionUsd: number; dailyLossUsd: number }
export const DEFAULT_LIMITS: Limits = { maxLeverage: 3, maxPositionUsd: 30, dailyLossUsd: 10 }

type Row = {
  wallet: string
  agent_wallet: string
  agent_sealed: string
  bound_at: number | null
  status: LiveStatus
  limits: string
  day: number | null
  day_start_equity: number | null
  created_at: number
  updated_at: number
}

function ensure() {
  db().exec(`
    CREATE TABLE IF NOT EXISTS live_accounts (
      wallet TEXT PRIMARY KEY,
      agent_wallet TEXT NOT NULL,
      agent_sealed TEXT NOT NULL,
      bound_at INTEGER,
      status TEXT NOT NULL DEFAULT 'off',
      limits TEXT NOT NULL,
      day INTEGER,
      day_start_equity REAL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS live_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      symbol TEXT NOT NULL,
      side TEXT NOT NULL,
      amount TEXT NOT NULL,
      notional REAL NOT NULL,
      leverage INTEGER NOT NULL,
      stop TEXT,
      target TEXT,
      why TEXT,
      order_id INTEGER,
      error TEXT,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS live_orders_by_wallet ON live_orders (wallet, at);
  `)
}

function row(wallet: string): Row | undefined {
  ensure()
  return db().prepare('SELECT * FROM live_accounts WHERE wallet = ?').get(wallet) as Row | undefined
}

const limitsOf = (r: Row | undefined): Limits => {
  try {
    return { ...DEFAULT_LIMITS, ...(r ? (JSON.parse(r.limits) as Partial<Limits>) : {}) }
  } catch {
    return DEFAULT_LIMITS
  }
}

/** Everything the "Go live" panel shows: the Pacifica account, the agent key, the limits, recent orders. */
export async function liveView(wallet: string) {
  const r = row(wallet)
  const [account, positions] = await Promise.all([pacAccount(wallet).catch(() => null), pacPositions(wallet).catch(() => [])])
  const orders = db().prepare('SELECT * FROM live_orders WHERE wallet = ? ORDER BY id DESC LIMIT 20').all(wallet)
  return {
    pacifica: account ? { equity: Number(account.account_equity), balance: Number(account.balance), available: Number(account.available_to_spend), takerFee: Number(account.taker_fee) } : null,
    positions,
    agentWallet: r?.agent_wallet ?? null,
    bound: Boolean(r?.bound_at),
    status: (r?.status ?? 'off') as LiveStatus,
    limits: limitsOf(r),
    orders,
  }
}

/** Makes (or reuses) the agent key and returns the exact message the wallet signs to bind it. */
export function prepareBind(wallet: string): { agentWallet: string; timestamp: number; expiryWindow: number; message: string } {
  ensure()
  let r = row(wallet)
  if (!r) {
    const k = newAgentKey()
    const t = now()
    db()
      .prepare('INSERT INTO live_accounts (wallet, agent_wallet, agent_sealed, status, limits, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(wallet, k.address, k.sealed, 'off', JSON.stringify(DEFAULT_LIMITS), t, t)
    r = row(wallet)!
  }
  const timestamp = Date.now()
  const expiryWindow = PACIFICA_EXPIRY_MS * 6
  return { agentWallet: r.agent_wallet, timestamp, expiryWindow, message: messageFor('bind_agent_wallet', { agent_wallet: r.agent_wallet }, timestamp, expiryWindow) }
}

/** Sends the wallet's signature to Pacifica, binding the agent key to the account. */
export async function completeBind(wallet: string, signature: string, timestamp: number, expiryWindow: number) {
  const r = row(wallet)
  if (!r) throw new Error('Start again: no agent key yet.')
  await bindAgent({ account: wallet, agentWallet: r.agent_wallet, signature, timestamp, expiryWindow })
  db().prepare('UPDATE live_accounts SET bound_at = ?, updated_at = ? WHERE wallet = ?').run(now(), now(), wallet)
  event(wallet, 'live_bound', 'Your agent is connected to your Pacifica account.')
}

export function setLimits(wallet: string, l: Partial<Limits>) {
  const r = row(wallet)
  if (!r) throw new Error('Connect your agent first.')
  const next = { ...limitsOf(r), ...l }
  if (!(next.maxLeverage >= 1 && next.maxLeverage <= 50)) throw new Error('Leverage between 1x and 50x.')
  if (!(next.maxPositionUsd >= 10)) throw new Error('Pacifica’s smallest order is $10.')
  if (!(next.dailyLossUsd > 0)) throw new Error('Set a daily loss limit above $0.')
  db().prepare('UPDATE live_accounts SET limits = ?, updated_at = ? WHERE wallet = ?').run(JSON.stringify(next), now(), wallet)
}

export function setLive(wallet: string, status: 'on' | 'paused') {
  const r = row(wallet)
  if (!r?.bound_at) throw new Error('Connect your agent to your Pacifica account first.')
  if (status === 'on' && !agentOf(wallet)?.learned?.strategy) throw new Error('Your agent needs a strategy from your trades first.')
  db().prepare('UPDATE live_accounts SET status = ?, updated_at = ? WHERE wallet = ?').run(status, now(), wallet)
  event(wallet, status === 'on' ? 'live_on' : 'live_paused', status === 'on' ? 'Your agent is trading live on Pacifica, inside your limits.' : 'You paused live trading.')
}

const leverageSet = new Map<string, number>()

/** One live look for every account that's on: inside the limits, one position per market. */
export async function liveTick(): Promise<number> {
  ensure()
  const rows = db().prepare("SELECT * FROM live_accounts WHERE status = 'on' AND bound_at IS NOT NULL").all() as Row[]
  if (!rows.length) return 0
  const [markets, prices] = await Promise.all([pacMarkets(), pacPrices(3_000)])
  let placed = 0
  for (const r of rows) {
    try {
      const s = agentOf(r.wallet)?.learned?.strategy
      if (!s) continue
      const limits = limitsOf(r)
      const acct = await pacAccount(r.wallet)
      if (!acct) continue
      const equity = Number(acct.account_equity)
      // The daily loss limit: equity measured against where it started today.
      const today = Math.floor(now() / 86_400)
      if (r.day !== today) {
        db().prepare('UPDATE live_accounts SET day = ?, day_start_equity = ? WHERE wallet = ?').run(today, equity, r.wallet)
        r.day = today
        r.day_start_equity = equity
      }
      if (r.day_start_equity != null && r.day_start_equity - equity >= limits.dailyLossUsd) {
        setLive(r.wallet, 'paused')
        event(r.wallet, 'live_stopped', `Your agent stopped for today: down $${(r.day_start_equity - equity).toFixed(2)}, your daily limit is $${limits.dailyLossUsd}.`)
        continue
      }
      const open = await pacPositions(r.wallet)
      const signer = { account: r.wallet, agentWallet: r.agent_wallet, secretKey: open_(r) }
      for (const m of s.markets.filter(x => x.id.startsWith('pac-'))) {
        const symbol = m.id.slice(4)
        if (open.some(p => p.symbol === symbol)) continue
        const info = markets.find(x => x.symbol === symbol)
        const mark = prices.get(symbol)?.mark
        if (!info || !mark) continue
        const read = await readMarket(m.id, mark)
        if (!read) continue
        const call = decide(s, read)
        if (!call) continue
        const leverage = Math.max(1, Math.min(s.leverage, limits.maxLeverage, info.maxLeverage))
        const notional = Math.min(limits.maxPositionUsd, equity * s.marginPct * leverage)
        if (notional < Math.max(10, info.minOrder)) continue
        const amount = toStep(notional / mark, info.lot)
        if (!(Number(amount) > 0)) continue
        const stop = toStep(call.side === 'long' ? mark * (1 - s.stopPct) : mark * (1 + s.stopPct), info.tick)
        const target = toStep(call.side === 'long' ? mark * (1 + s.targetPct) : mark * (1 - s.targetPct), info.tick)
        const levKey = `${r.wallet}:${symbol}`
        try {
          if (leverageSet.get(levKey) !== leverage) {
            await updateLeverage(signer, symbol, leverage)
            leverageSet.set(levKey, leverage)
          }
          const res = await marketOrder(signer, { symbol, side: call.side === 'long' ? 'bid' : 'ask', amount, slippagePct: '0.5', stopLoss: stop, takeProfit: target })
          db().prepare('INSERT INTO live_orders (wallet, symbol, side, amount, notional, leverage, stop, target, why, order_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(r.wallet, symbol, call.side, amount, notional, leverage, stop, target, call.why, res?.order_id ?? null, now())
          event(r.wallet, 'live_order', `Your agent went ${call.side} ${symbol} live: $${notional.toFixed(2)} at ${leverage}x, stop ${stop}, target ${target}.`)
          placed++
        } catch (e) {
          db().prepare('INSERT INTO live_orders (wallet, symbol, side, amount, notional, leverage, stop, target, why, error, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(r.wallet, symbol, call.side, amount, notional, leverage, stop, target, call.why, String(e instanceof Error ? e.message : e).slice(0, 300), now())
        }
      }
    } catch {
      // One account's trouble never stops the others.
    }
  }
  return placed
}

const open_ = (r: Row) => open(r.agent_sealed)

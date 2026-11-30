import crypto from 'node:crypto'
import { signedRequest } from './sign'

/**
 * Pacifica's private API for live trading: account and positions (public reads by address), binding an
 * agent key (signed by the user's wallet), and orders and leverage (signed by the agent key). Every
 * order carries its stop loss and take profit, so they live on the exchange even if this app stops.
 */

const API = process.env.PACIFICA_API ?? 'https://api.pacifica.fi/api/v1'

type Envelope<T> = { success?: boolean; data?: T; error?: string | null; code?: number | null }

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${API}${path}`, { ...init, signal: AbortSignal.timeout(12_000), cache: 'no-store', headers: { 'content-type': 'application/json', accept: 'application/json', ...(init?.headers ?? {}) } })
  const text = await r.text()
  let body: Envelope<T> | null = null
  try {
    body = JSON.parse(text) as Envelope<T>
  } catch {
    // Some endpoints answer with plain text on errors.
  }
  if (!r.ok || body?.success === false) throw new Error(`Pacifica: ${body?.error ?? (text.slice(0, 160) || r.status)}`)
  return (body?.data ?? (body as unknown)) as T
}

export type PacAccount = {
  balance: string
  account_equity: string
  available_to_spend: string
  available_to_withdraw: string
  taker_fee: string
  positions_count: number
}

/** The account's balance and equity, or null if the address has never deposited. */
export async function pacAccount(account: string): Promise<PacAccount | null> {
  try {
    return await call<PacAccount>(`/account?account=${encodeURIComponent(account)}`)
  } catch (e) {
    if (/not found|does not exist|no account/i.test(String(e))) return null
    throw e
  }
}

export type PacPosition = { symbol: string; side: 'bid' | 'ask'; amount: string; entry_price: string; margin: string; funding: string; isolated: boolean; liquidation_price: string | null; created_at: number }

export async function pacPositions(account: string): Promise<PacPosition[]> {
  return (await call<PacPosition[]>(`/positions?account=${encodeURIComponent(account)}`)) ?? []
}

/** Forwards the user's own signature binding an agent key to their account. */
export async function bindAgent(o: { account: string; agentWallet: string; signature: string; timestamp: number; expiryWindow: number }) {
  return call<unknown>('/agent/bind', { method: 'POST', body: JSON.stringify({ account: o.account, signature: o.signature, timestamp: o.timestamp, expiry_window: o.expiryWindow, agent_wallet: o.agentWallet }) })
}

type Signer = { account: string; agentWallet: string; secretKey: Uint8Array }

export async function updateLeverage(s: Signer, symbol: string, leverage: number) {
  const body = signedRequest({ type: 'update_leverage', data: { symbol, leverage }, account: s.account, agentWallet: s.agentWallet, secretKey: s.secretKey })
  return call<unknown>('/account/leverage', { method: 'POST', body: JSON.stringify(body) })
}

/** A market order with its stop loss and take profit attached. `amount` is in the market's base units. */
export async function marketOrder(s: Signer, o: { symbol: string; side: 'bid' | 'ask'; amount: string; slippagePct: string; reduceOnly?: boolean; stopLoss?: string | null; takeProfit?: string | null }) {
  const data: Record<string, unknown> = {
    symbol: o.symbol,
    amount: o.amount,
    side: o.side,
    slippage_percent: o.slippagePct,
    reduce_only: Boolean(o.reduceOnly),
    client_order_id: crypto.randomUUID(),
  }
  if (o.stopLoss) data.stop_loss = { stop_price: o.stopLoss, client_order_id: crypto.randomUUID() }
  if (o.takeProfit) data.take_profit = { stop_price: o.takeProfit, client_order_id: crypto.randomUUID() }
  const body = signedRequest({ type: 'create_market_order', data, account: s.account, agentWallet: s.agentWallet, secretKey: s.secretKey })
  return call<{ order_id: number }>('/orders/create_market', { method: 'POST', body: JSON.stringify(body) })
}

/** Rounds down to the market's step (lot size for amounts, tick size for prices) and writes it plainly. */
export function toStep(value: number, step: number): string {
  if (!(step > 0)) return String(value)
  const decimals = Math.max(0, Math.ceil(-Math.log10(step) - 1e-9))
  const n = Math.floor(value / step + 1e-9) * step
  return n.toFixed(decimals)
}

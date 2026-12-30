import crypto from 'node:crypto'
import { deadline } from '@/lib/deadline'
import { BusyError, costOf, countCall, mayCall, noteRate, priorityNow, refreshIn, waitTurn } from '@/lib/markets/pacbudget'
import { backoffMs } from '@/lib/markets/pacifica'
import { noteOpened, streamAccount } from '@/lib/markets/pacstream'
import { justLooking, LOOKING } from '@/lib/open'
import { atPriceByOrder, isAll } from './atprice'
import { signedRequest } from './sign'

/**
 * Pacifica's private API for real money: the account, positions, open orders, settings and history
 * (public reads by address), binding an agent key and withdrawals (signed by the user's own wallet), and
 * orders and leverage (signed by the agent key). Every opening order carries its stop loss and take
 * profit, so they live on the exchange even if this app stops.
 */

const API = process.env.PACIFICA_API ?? 'https://api.pacifica.fi/api/v1'

type Envelope<T> = { success?: boolean; data?: T; error?: string | null; code?: number | null; next_cursor?: string | number | null; has_more?: boolean }

/** Pacifica said no; `reason` is its own words. */
export class PacificaError extends Error {
  constructor(
    readonly reason: string,
    readonly status: number,
  ) {
    super(`Pacifica: ${reason}`)
  }
}

async function call<T>(path: string, init?: RequestInit, still?: Still): Promise<T> {
  const body = await envelope<T>(path, init, still)
  return (body?.data ?? (body as unknown)) as T
}

/** A list the exchange answered with. An answer with none in it is a read that failed, never "nothing is open". */
async function list<T>(path: string): Promise<T[]> {
  const rows = await call<T[]>(path)
  if (!Array.isArray(rows)) throw new PacificaError('an answer with no list in it', 502)
  return rows
}

/** One page of a history list, newest first, with Pacifica's cursor for the next, older page. */
export type Page<T> = { rows: T[]; next: string | null; more: boolean }

async function page<T>(path: string): Promise<Page<T>> {
  const body = await envelope<T[]>(path)
  return { rows: body?.data ?? [], next: body?.next_cursor == null ? null : String(body.next_cursor), more: Boolean(body?.has_more) }
}

/** When a signed body stops being valid: Pacifica refuses it after its timestamp plus its expiry window. */
function validUntil(init?: RequestInit): number {
  try {
    const b = JSON.parse(String(init?.body ?? '')) as { timestamp?: number; expiry_window?: number }
    return Number(b.timestamp) + Number(b.expiry_window)
  } catch {
    return 0
  }
}

// The same config key as the market reads (lib/markets/pacifica.ts): Pacifica counts a read against the key's
// larger limit instead of this server's IP. Only on reads; a signed request carries its own signature.
const CONFIG_KEY = process.env.PACIFICA_API_KEY?.trim() || null

/** Whether a signed request turned away by a rate limit may go once more: asked right before it does, or never (false). */
type Still = false | (() => boolean)

async function envelope<T>(path: string, init?: RequestInit, still?: Still): Promise<Envelope<T> | null> {
  const read = (init?.method ?? 'GET').toUpperCase() === 'GET'
  if (!read && justLooking()) throw new PacificaError(LOOKING, 403)
  // Reads take their turn in Pacifica's window: your history waits for room, a screen skips when it's nearly
  // spent (and shows its last good answer). What you do, and every signed request, always goes.
  const kind = read ? (priorityNow() ?? 'view') : 'user'
  if (kind === 'background' && !(await waitTurn('background', 25_000, costOf(path)))) throw new BusyError()
  if (kind === 'view' && !mayCall('view', costOf(path))) throw new BusyError()
  let r: Response, text: string
  for (let attempt = 0; ; attempt++) {
    ;({ r, text } = await deadline(12_000, async signal => {
      const r = await fetch(`${API}${path}`, { ...init, signal, cache: 'no-store', headers: { 'content-type': 'application/json', accept: 'application/json', ...(read && CONFIG_KEY ? { 'PF-API-KEY': CONFIG_KEY } : {}), ...(init?.headers ?? {}) } })
      noteRate(r.headers, r.status)
      countCall(kind, path, r.status)
      return { r, text: await r.text() }
    }))
    if (r.status === 429 && attempt < 2) {
      // A read waits and tries again. A signed request that hit the limit was turned away before Pacifica
      // looked at it, so the same signed body goes once more, but only while its signature is still valid:
      // approving trading (30 s) gets its retry; an order (5 s) only when the window clears in time.
      const wait = read ? backoffMs(r.headers.get('retry-after'), attempt) : Math.max(400, Math.min(refreshIn(), 8_000))
      if (!read && (attempt > 0 || still === false || Date.now() + wait > validUntil(init) - 1_500)) break
      await new Promise(res => setTimeout(res, wait))
      if (still && !still()) break
      continue
    }
    break
  }
  let body: Envelope<T> | null = null
  try {
    body = JSON.parse(text) as Envelope<T>
  } catch {
    // Some endpoints answer with plain text on errors.
  }
  if (!r.ok || body?.success === false) throw new PacificaError(String(body?.error ?? (text.slice(0, 160) || r.status)), r.status)
  return body
}

export type PacAccount = {
  balance: string
  account_equity: string
  available_to_spend: string
  available_to_withdraw: string
  pending_balance?: string
  taker_fee: string
  positions_count: number
  /** Its open orders, and apart from them its stops and take profits. (Counted the same as the list on public accounts, 30 Dec.) */
  orders_count?: number
  stop_orders_count?: number
}

/** The account's balance and equity, or null if the address has never deposited. */
const fees = new Map<string, { fee: string; at: number }>()

/**
 * The account's balance and equity, or null if the address has never deposited. From the live stream when
 * it follows the account (its taker fee from the last read, kept an hour); `fresh` asks the API.
 */
export async function pacAccount(account: string, o: { fresh?: boolean } = {}): Promise<PacAccount | null> {
  const live = o.fresh ? null : streamAccount(account)
  const fee = fees.get(account)
  if (live?.info && fee && Date.now() - fee.at < 3_600_000) return { ...live.info, taker_fee: fee.fee }
  try {
    const a = await call<PacAccount>(`/account?account=${encodeURIComponent(account)}`)
    if (a?.taker_fee != null) fees.set(account, { fee: String(a.taker_fee), at: Date.now() })
    return a
  } catch (e) {
    if (/not found|does not exist|no account/i.test(String(e))) return null
    // The stream's balance beats no balance.
    if (live?.info) return { ...live.info, taker_fee: fee?.fee ?? '0' }
    throw e
  }
}

/** An open position. `amount` is in the market's base units; times are milliseconds; `margin` is 0 for cross. */
export type PacPosition = { symbol: string; side: 'bid' | 'ask'; amount: string; entry_price: string; margin: string; funding: string; isolated: boolean; liquidation_price: string | null; created_at: number }

/**
 * The account's open positions: the live stream's latest snapshot when it follows the account, else a read.
 * `fresh` asks the API (falling back to the stream if the API doesn't answer); `strict` asks the API and never
 * falls back, for the read just before an order.
 */
export async function pacPositions(account: string, o: { fresh?: boolean; strict?: boolean } = {}): Promise<PacPosition[]> {
  const live = streamAccount(account)
  if (live && !o.fresh && !o.strict) return live.positions
  try {
    const rows = await list<PacPosition>(`/positions?account=${encodeURIComponent(account)}`)
    noteOpened(account, rows)
    return rows
  } catch (e) {
    if (live && !o.strict) return live.positions
    throw e
  }
}

/** An open order. A position's stop loss and take profit show here as reduce-only stop orders. */
export type PacOrder = {
  order_id: number
  symbol: string
  side: 'bid' | 'ask'
  price: string
  initial_amount: string
  stop_price: string | null
  order_type: string
  reduce_only: boolean
  created_at: number
  stop_parent_order_id?: number | null
  /** The id it was sent with, and how much of it has filled so far: of one that waits at a price. */
  client_order_id?: string | null
  filled_amount?: string
}

/**
 * The account's open orders. A stop attached to an order that is still waiting to fill is listed from the start (3 of
 * 97 open stops, 22 Dec), though it does nothing until then. It's left out, so nothing takes it for the stop of an
 * open position, or for one left behind by a position that's gone.
 */
export const pacOpenOrders = async (account: string): Promise<PacOrder[]> => (await pacBook(account)).orders

/**
 * The same, and apart from them what an order at a price of yours (./atprice.ts) left behind: cancelled with only part of it
 * filled, its stop and its take profit never come to work, and an exchange that goes on listing them still has them name it.
 * Taken for a working stop, one would hide that a later trade there has none, or stand in the way of moving the one it has.
 * `listed`: how many the exchange's list holds in all.
 */
export async function pacBook(account: string): Promise<{ orders: PacOrder[]; idle: PacOrder[]; listed: number }> {
  const rows = await list<PacOrder>(`/orders?account=${encodeURIComponent(account)}`)
  const open = new Set(rows.map(o => o.order_id))
  const orders: PacOrder[] = []
  const idle: PacOrder[] = []
  for (const o of rows) {
    if (o.stop_parent_order_id != null && open.has(o.stop_parent_order_id)) continue
    const its = o.stop_parent_order_id == null ? undefined : atPriceByOrder(account, o.stop_parent_order_id)
    ;(its && !isAll(its) ? idle : orders).push(o)
  }
  return { orders, idle, listed: rows.length }
}

/** Per-market leverage and margin mode, for markets whose settings were ever changed. */
export async function pacLeverages(account: string): Promise<Map<string, { leverage: number; isolated: boolean }>> {
  const s = await call<{ margin_settings?: { symbol: string; leverage: number; isolated: boolean }[] }>(`/account/settings?account=${encodeURIComponent(account)}`)
  return new Map((s?.margin_settings ?? []).map(x => [x.symbol, { leverage: Number(x.leverage), isolated: Boolean(x.isolated) }]))
}

/** Equity history: a point every 15 minutes, each with the PnL since the account opened. */
export async function pacEquityHistory(account: string, startMs: number): Promise<{ equity: number; pnl: number; at: number }[]> {
  const rows = await call<{ account_equity: string; pnl: string; timestamp: number }[]>(`/portfolio?account=${encodeURIComponent(account)}&time_range=1d&start_time=${Math.floor(startMs)}&limit=100`)
  return (rows ?? []).map(r => ({ equity: Number(r.account_equity), pnl: Number(r.pnl), at: Number(r.timestamp) }))
}

/** The account's equity over a range, about 100 points: every 1.7 hours over a week, 7 over a month. */
export async function pacEquityRange(account: string, range: '7d' | '30d' | 'all'): Promise<{ equity: number; at: number }[]> {
  const rows = await call<{ account_equity: string; timestamp: number }[]>(`/portfolio?account=${encodeURIComponent(account)}&time_range=${range}`)
  return (rows ?? []).map(r => ({ equity: Number(r.account_equity), at: Number(r.timestamp) }))
}

/** Deposits, withdrawals and transfers, newest first. Withdrawals are negative. */
export type PacBalanceEvent = { amount: number; balance: number; event: string; at: number }

export async function pacBalanceHistory(account: string, limit = 20): Promise<PacBalanceEvent[]> {
  const rows = await call<{ amount: string; balance: string; event_type: string; created_at: number }[]>(`/account/balance/history?account=${encodeURIComponent(account)}&limit=${limit}`)
  return (rows ?? []).map(r => ({ amount: Number(r.amount), balance: Number(r.balance), event: String(r.event_type), at: Number(r.created_at) })).sort((a, b) => b.at - a.at)
}

/**
 * One fill on the account, oldest first. `price` is the fill's price and `entry` the position's entry. `pnl`
 * is net of this fill's fee: minus the fee on an opening fill, the move less the fee on a closing one, so a
 * round trip's PnL with fees is the sum over its fills (checked against Pacifica's own numbers, 3 Dec).
 * `cause`: normal, market_liquidation, backstop_liquidation or settlement (auto-deleveraging). `clientId`: the id its
 * order was sent with, on every fill of it (checked against our own orders, 22 Dec).
 */
export type PacTrade = { /** Its number in the exchange's history. */ id?: number; orderId: number; clientId?: string | null; symbol: string; side: 'open_long' | 'open_short' | 'close_long' | 'close_short'; amount: number; price: number; entry: number; fee: number; pnl: number; cause: string; at: number }

/** Its fills between two moments, the newest `limit` of them (1,000 at most). The end itself is left out. */
export async function pacTrades(account: string, o: { symbol?: string; startMs?: number; endMs?: number; limit?: number } = {}): Promise<PacTrade[]> {
  const q = new URLSearchParams({ account, limit: String(o.limit ?? 100) })
  if (o.symbol) q.set('symbol', o.symbol)
  if (o.startMs != null) q.set('start_time', String(Math.floor(o.startMs)))
  if (o.endMs != null) q.set('end_time', String(Math.floor(o.endMs)))
  const rows = await list<{ history_id?: number; order_id: number; client_order_id?: string | null; symbol: string; side: string; amount: string; price: string; entry_price: string; fee: string; pnl: string; cause: string; created_at: number }>(`/trades/history?${q}`)
  return rows
    .map(r => ({
      id: r.history_id == null ? undefined : Number(r.history_id),
      orderId: Number(r.order_id),
      clientId: r.client_order_id ?? null,
      symbol: String(r.symbol),
      side: r.side as PacTrade['side'],
      amount: Number(r.amount),
      price: Number(r.price),
      entry: Number(r.entry_price),
      fee: Number(r.fee),
      pnl: Number(r.pnl),
      cause: String(r.cause ?? 'normal'),
      at: Number(r.created_at),
    }))
    .sort((a, b) => a.at - b.at)
}

/** Forwards the user's own signature binding an agent key to their account. */
/** A fill as Pacifica lists it in an account's trade history. */
export type PacFillRow = { history_id: number; order_id: number | null; symbol: string; side: string; amount: string; price: string; entry_price: string; fee: string; pnl: string; cause: string; created_at: number }

/** Pacifica's leaderboard: each account on it, and whether its trader turned on Pacifica's privacy mode. */
export async function pacLeaderboard(): Promise<{ address: string; private: boolean }[]> {
  const rows = await call<{ address: string; privacy_mode?: boolean }[]>('/leaderboard')
  return (rows ?? []).map(r => ({ address: String(r.address), private: Boolean(r.privacy_mode) }))
}

/** One page of an account's fills, newest first. Public by address: no signature. */
export function pacFillsPage(account: string, cursor: string | null = null, limit = 100): Promise<Page<PacFillRow>> {
  const q = new URLSearchParams({ account, limit: String(limit) })
  if (cursor) q.set('cursor', cursor)
  return page<PacFillRow>(`/trades/history?${q}`)
}

/** An order as Pacifica lists it in an account's order history, stops and take profits included. */
export type PacOrderRow = { order_id: number; client_order_id?: string | null; symbol: string; side: string; initial_price: string | null; average_filled_price: string | null; amount: string; filled_amount: string; order_status: string; order_type: string; stop_price: string | null; stop_parent_order_id: number | null; reduce_only: boolean; created_at: number; updated_at: number }

/** One page of an account's orders, newest first. Public by address: no signature. */
export function pacOrdersPage(account: string, cursor: string | null = null, limit = 100): Promise<Page<PacOrderRow>> {
  const q = new URLSearchParams({ account, limit: String(limit) })
  if (cursor) q.set('cursor', cursor)
  return page<PacOrderRow>(`/orders/history?${q}`)
}

/** One thing that happened to an order: it was put there, some or all of it filled, it was cancelled by you or by the exchange, or ran out. `filled` is all that had filled by then. */
export type PacOrderEvent = { id: number; type: string; status: string; filled: number; at: number }

/**
 * Everything that happened to one order, oldest first. Public by its number: no signature. Unlike the lists of open orders
 * and of fills, it also says how one ended that isn't there any more. It costs as much as a page of history (26 Dec).
 */
export async function pacOrderEvents(orderId: number): Promise<PacOrderEvent[]> {
  const rows = await list<{ history_id: number; event_type: string; order_status: string; filled_amount: string; created_at: number }>(`/orders/history_by_id?order_id=${encodeURIComponent(String(orderId))}`)
  return rows.map(r => ({ id: Number(r.history_id), type: String(r.event_type), status: String(r.order_status), filled: Number(r.filled_amount), at: Number(r.created_at) })).sort((a, b) => a.id - b.id)
}

export async function bindAgent(o: { account: string; agentWallet: string; signature: string; timestamp: number; expiryWindow: number }) {
  return call<unknown>('/agent/bind', { method: 'POST', body: JSON.stringify({ account: o.account, signature: o.signature, timestamp: o.timestamp, expiry_window: o.expiryWindow, agent_wallet: o.agentWallet }) })
}

/**
 * The body of a withdrawal the user's own wallet signed. No destination field exists: Pacifica sends it
 * to the account's own wallet. Exported so the tests can check it without sending anything.
 */
export function withdrawBody(o: { account: string; amount: string; signature: string; timestamp: number; expiryWindow: number }) {
  return { account: o.account, agent_wallet: null, signature: o.signature, timestamp: o.timestamp, expiry_window: o.expiryWindow, amount: o.amount }
}

/**
 * The body of a builder-code approval the user's own wallet signed: the code and the most it may charge.
 * Exported so the tests can check it without sending anything.
 */
export function approveBuilderBody(o: { account: string; signature: string; timestamp: number; expiryWindow: number; builderCode: string; maxFeeRate: string }) {
  return { account: o.account, agent_wallet: null, signature: o.signature, timestamp: o.timestamp, expiry_window: o.expiryWindow, builder_code: o.builderCode, max_fee_rate: o.maxFeeRate }
}

/** Forwards the user's own signed approval of Nacvik's builder code. */
export async function approveBuilderCode(o: Parameters<typeof approveBuilderBody>[0]) {
  return call<unknown>('/account/builder_codes/approve', { method: 'POST', body: JSON.stringify(approveBuilderBody(o)) })
}

/** Forwards the user's own signed withdrawal request. */
export async function requestWithdrawal(o: { account: string; amount: string; signature: string; timestamp: number; expiryWindow: number }) {
  return call<{ batch_nonce?: number; requested_amount?: string; fee_amount?: string }>('/account/withdraw', { method: 'POST', body: JSON.stringify(withdrawBody(o)) })
}

export type Signer = { account: string; agentWallet: string; secretKey: Uint8Array }

export async function updateLeverage(s: Signer, symbol: string, leverage: number) {
  const body = signedRequest({ type: 'update_leverage', data: { symbol, leverage }, account: s.account, agentWallet: s.agentWallet, secretKey: s.secretKey })
  return call<unknown>('/account/leverage', { method: 'POST', body: JSON.stringify(body) })
}

export type MarketOrder = { symbol: string; side: 'bid' | 'ask'; amount: string; slippagePct: string; clientId?: string; reduceOnly?: boolean; stopLoss?: string | null; takeProfit?: string | null; builderCode?: string | null }

/** The fields of a market order, as signed. Stops and take profits trigger on the mark price. */
export function marketOrderData(o: MarketOrder, id: () => string = crypto.randomUUID): Record<string, unknown> {
  const data: Record<string, unknown> = {
    symbol: o.symbol,
    amount: o.amount,
    side: o.side,
    slippage_percent: o.slippagePct,
    reduce_only: Boolean(o.reduceOnly),
    client_order_id: o.clientId ?? id(),
  }
  if (o.stopLoss) data.stop_loss = { stop_price: o.stopLoss, client_order_id: id(), trigger_price_type: 'mark_price' }
  if (o.takeProfit) data.take_profit = { stop_price: o.takeProfit, client_order_id: id(), trigger_price_type: 'mark_price' }
  // Nacvik's builder code, when the account approved it: signed with the order, at its top level.
  if (o.builderCode) data.builder_code = o.builderCode
  return data
}

/**
 * A market order with its stop loss and take profit attached. `amount` is in the market's base units. `still`: whether
 * it's still wanted, asked again before the one retry a rate limit gets; false gives it none.
 */
export async function marketOrder(s: Signer, o: MarketOrder, still?: Still) {
  const body = signedRequest({ type: 'create_market_order', data: marketOrderData(o), account: s.account, agentWallet: s.agentWallet, secretKey: s.secretKey })
  return call<{ order_id: number }>('/orders/create_market', { method: 'POST', body: JSON.stringify(body) }, still)
}

/** An order that waits at a price: it fills there or better, until `expiresMs` (30 days from now at most). */
export type PriceOrder = { symbol: string; side: 'bid' | 'ask'; price: string; amount: string; clientId: string; expiresMs: number; stopLoss: string; takeProfit?: string | null; builderCode?: string | null }

/** The fields of an order that waits at a price, as signed. Its stop and take profit trigger on the mark price, like a market order's. */
export function priceOrderData(o: PriceOrder, id: () => string = crypto.randomUUID): Record<string, unknown> {
  const data: Record<string, unknown> = {
    symbol: o.symbol,
    price: o.price,
    amount: o.amount,
    side: o.side,
    tif: 'GTC',
    reduce_only: false,
    client_order_id: o.clientId,
    order_expiry: o.expiresMs,
    stop_loss: { stop_price: o.stopLoss, client_order_id: id(), trigger_price_type: 'mark_price' },
  }
  if (o.takeProfit) data.take_profit = { stop_price: o.takeProfit, client_order_id: id(), trigger_price_type: 'mark_price' }
  if (o.builderCode) data.builder_code = o.builderCode
  return data
}

/**
 * Puts an order on the exchange that waits at a price, its stop loss and take profit attached. On public accounts (26 Dec)
 * those are listed from the first moment and only work once ALL of it has filled: whoever sends one sees to the stop of
 * what has filled before that (./atpricewatch.ts).
 */
export async function priceOrder(s: Signer, o: PriceOrder, still?: Still) {
  const body = signedRequest({ type: 'create_order', data: priceOrderData(o), account: s.account, agentWallet: s.agentWallet, secretKey: s.secretKey })
  return call<{ order_id: number }>('/orders/create', { method: 'POST', body: JSON.stringify(body) }, still)
}

/** Cancels an order that waits at a price, and what's attached to it. "Order not found" once it isn't waiting any more: then its events say why. */
export async function cancelOrder(s: Signer, symbol: string, orderId: number) {
  const body = signedRequest({ type: 'cancel_order', data: { symbol, order_id: orderId }, account: s.account, agentWallet: s.agentWallet, secretKey: s.secretKey })
  return call<unknown>('/orders/cancel', { method: 'POST', body: JSON.stringify(body) })
}

/**
 * Cancels one stop order (a stop loss or a take profit) by its order id. Used on a market with no position, for one
 * left behind by a position that's gone, before a new position opens there; and on an open position only for one that
 * a new one, already standing, has replaced.
 */
export async function cancelStopOrder(s: Signer, symbol: string, orderId: number) {
  const body = signedRequest({ type: 'cancel_stop_order', data: { symbol, order_id: orderId }, account: s.account, agentWallet: s.agentWallet, secretKey: s.secretKey })
  return call<unknown>('/orders/stop/cancel', { method: 'POST', body: JSON.stringify(body) })
}

export type PositionLines = { symbol: string; side: 'bid' | 'ask'; stopLoss?: string | null; takeProfit?: string | null; builderCode?: string | null }

/**
 * The fields of a position's new stop loss and take profit, as signed: each for the whole position, whatever its size
 * becomes, and triggered by the mark price like the ones an order carries. `side` is the side that closes it: in the
 * exchange's own example a long's is an ask (its docs show the other one, see ./real.ts, moveLine).
 */
export function positionLinesData(o: PositionLines, id: () => string = crypto.randomUUID): Record<string, unknown> {
  const data: Record<string, unknown> = { symbol: o.symbol, side: o.side }
  if (o.stopLoss) data.stop_loss = { stop_price: o.stopLoss, client_order_id: id(), trigger_price_type: 'mark_price' }
  if (o.takeProfit) data.take_profit = { stop_price: o.takeProfit, client_order_id: id(), trigger_price_type: 'mark_price' }
  if (o.builderCode) data.builder_code = o.builderCode
  return data
}

/**
 * Sets the stop loss and take profit of an open position. On public accounts (23 Dec) the new one takes the old one's
 * place in the same instant, and one that isn't given stays; two can also stand side by side for a moment. Nothing here
 * counts on either: who calls it reads the open orders afterwards.
 */
export async function setPositionLines(s: Signer, o: PositionLines, still?: Still) {
  const body = signedRequest({ type: 'set_position_tpsl', data: positionLinesData(o), account: s.account, agentWallet: s.agentWallet, secretKey: s.secretKey })
  return call<unknown>('/positions/tpsl', { method: 'POST', body: JSON.stringify(body) }, still)
}

export { toStep } from './limits'

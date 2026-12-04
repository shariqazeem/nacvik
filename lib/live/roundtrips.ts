/**
 * Your Pacifica fills, made into trades. Pacifica keeps one position per market, and reports every fill:
 * opening fills grow it, closing fills shrink it, and a trade is everything from flat back to flat. Adds and
 * partial closes stay inside one trade. A fill's own PnL already has its fee taken off (an opening fill's PnL
 * is minus its fee), so a trade's PnL is the sum of its fills' and needs nothing else. Pure arithmetic, so it
 * runs the same in the engine, the web app and the tests.
 */

export type FillSide = 'open_long' | 'open_short' | 'close_long' | 'close_short'

export type Fill = {
  /** Pacifica's history id: unique, and grows with time. */
  id: number
  orderId: number | null
  symbol: string
  side: FillSide
  amount: number
  /** The price of this fill. */
  price: number
  /** The position's average entry when this fill happened. */
  entry: number
  fee: number
  pnl: number
  cause: string
  at: number
}

export type Trip = {
  /** Stable across syncs: the market and the first fill. */
  key: string
  symbol: string
  side: 'long' | 'short'
  openedAt: number
  /** Null while the position is still open. */
  closedAt: number | null
  /** The largest the position got, in the market's units. */
  qty: number
  /** Average price of the opening fills. */
  entry: number
  /** Average price of the closing fills; null while open. */
  exit: number | null
  /** Entry times the largest size: what was at stake, before leverage. */
  notional: number
  /** After every fee. */
  pnl: number
  fees: number
  fillIds: number[]
  openOrders: number[]
  closeOrders: number[]
  /** Orders that added to the position after it opened. */
  adds: number
  /** Orders that closed part of it before the last one. */
  partials: number
  liquidated: boolean
  /** Its opening fills fell outside the history we have, so when and how it opened isn't known. */
  truncated: boolean
}

type Open = {
  trip: Trip
  pos: number
  openQty: number
  openCost: number
  closeQty: number
  closeValue: number
  orders: Set<number>
}

const isLong = (s: FillSide) => s === 'open_long' || s === 'close_long'
const opens = (s: FillSide) => s === 'open_long' || s === 'open_short'

function begin(f: Fill, truncated: boolean): Open {
  return {
    trip: {
      key: `${f.symbol}:${f.id}`,
      symbol: f.symbol,
      side: isLong(f.side) ? 'long' : 'short',
      openedAt: f.at,
      closedAt: null,
      qty: 0,
      entry: f.entry || f.price,
      exit: null,
      notional: 0,
      pnl: 0,
      fees: 0,
      fillIds: [],
      openOrders: [],
      closeOrders: [],
      adds: 0,
      partials: 0,
      liquidated: false,
      truncated,
    },
    pos: 0,
    openQty: 0,
    openCost: 0,
    closeQty: 0,
    closeValue: 0,
    orders: new Set(),
  }
}

function finish(o: Open, at: number): Trip {
  const t = o.trip
  t.closedAt = at
  t.entry = o.openQty > 0 ? o.openCost / o.openQty : t.entry
  t.exit = o.closeQty > 0 ? o.closeValue / o.closeQty : null
  t.notional = t.entry * t.qty
  // An order that closed part of the position is a partial unless it was the last one.
  t.partials = Math.max(0, new Set(t.closeOrders).size - 1)
  t.adds = Math.max(0, new Set(t.openOrders).size - 1)
  return t
}

/**
 * Every trade in these fills, oldest first. Open positions come last with `closedAt` null. A position whose
 * opening fills are older than the history is kept but marked `truncated`, and so is a fill that doesn't
 * fit the position before it (it starts a new trade rather than bending the numbers of the last one).
 */
export function tripsFrom(fills: Fill[]): Trip[] {
  const sorted = [...fills].sort((a, b) => a.at - b.at || a.id - b.id)
  const live = new Map<string, Open>()
  const done: Trip[] = []

  for (const f of sorted) {
    if (!(f.amount > 0)) continue
    let o = live.get(f.symbol)
    const long = isLong(f.side)

    if (opens(f.side)) {
      // An opening fill on the other side of an open position can't happen with one position per market,
      // unless fills are missing. Close the old trade where it stands and start fresh.
      if (o && (o.trip.side === 'long') !== long) {
        o.trip.truncated = true
        done.push(finish(o, f.at))
        live.delete(f.symbol)
        o = undefined
      }
      if (!o) {
        o = begin(f, false)
        live.set(f.symbol, o)
      }
      o.pos += f.amount
      o.openQty += f.amount
      o.openCost += f.amount * f.price
      o.trip.qty = Math.max(o.trip.qty, o.pos)
      if (f.orderId != null) o.trip.openOrders.push(f.orderId)
    } else {
      // A closing fill with nothing open, or on the other side: its opening is older than our history.
      if (!o || (o.trip.side === 'long') !== long) {
        if (o) {
          o.trip.truncated = true
          done.push(finish(o, f.at))
        }
        o = begin(f, true)
        o.pos = f.amount
        o.openQty = f.amount
        o.openCost = f.amount * (f.entry || f.price)
        o.trip.qty = f.amount
        live.set(f.symbol, o)
      }
      const take = Math.min(f.amount, o.pos)
      o.pos -= take
      o.closeQty += take
      o.closeValue += take * f.price
      if (f.orderId != null) o.trip.closeOrders.push(f.orderId)
    }

    o.trip.pnl += f.pnl
    o.trip.fees += f.fee
    o.trip.fillIds.push(f.id)
    if (/liquidation/i.test(f.cause)) o.trip.liquidated = true

    // Flat again (within rounding of the market's step): the trade is over.
    if (o.pos <= Math.max(1e-12, o.trip.qty * 1e-7)) {
      done.push(finish(o, f.at))
      live.delete(f.symbol)
    }
  }

  const still = [...live.values()].map(o => {
    const t = o.trip
    t.entry = o.openQty > 0 ? o.openCost / o.openQty : t.entry
    t.notional = t.entry * t.qty
    t.adds = Math.max(0, new Set(t.openOrders).size - 1)
    return t
  })
  return [...done.sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0) || a.openedAt - b.openedAt), ...still]
}

/** Pacifica's own rows, as a fill. */
export function fillFromPacifica(r: { history_id: number; order_id: number | null; symbol: string; side: string; amount: string; price: string; entry_price: string; fee: string; pnl: string; cause: string; created_at: number }): Fill | null {
  const side = r.side as FillSide
  if (!['open_long', 'open_short', 'close_long', 'close_short'].includes(side)) return null
  return {
    id: Number(r.history_id),
    orderId: r.order_id == null ? null : Number(r.order_id),
    symbol: r.symbol,
    side,
    amount: Number(r.amount),
    price: Number(r.price),
    entry: Number(r.entry_price),
    fee: Number(r.fee),
    pnl: Number(r.pnl),
    cause: r.cause ?? 'normal',
    at: Number(r.created_at),
  }
}

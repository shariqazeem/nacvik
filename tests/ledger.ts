/**
 * A market of one account, kept the way Pacifica keeps it, so a made-up exchange says what the real one would: beside each
 * fill the position's average price after it. An opening fill moves that, a closing one doesn't, and it's the entry price of
 * the position itself, to the digit (read on public accounts, 25 Dec: 2,256 closing fills and 46 open positions).
 */
type Fill = { side: string; amount: number | string; price: number | string }

const six = (x: number) => Math.round(x * 1e6) / 1e6

/** The average price after each fill, oldest first. */
export function averages(fills: Fill[]): number[] {
  let [open, entry] = [0, 0]
  return fills.map(f => {
    const amount = Number(f.amount)
    if (f.side.startsWith('open')) {
      entry = six((open * entry + amount * Number(f.price)) / (open + amount))
      open += amount
    } else open = Math.max(0, open - amount)
    return entry
  })
}

/** The same fills, oldest first, each with that average as its entry price: as the API writes them, or as the app reads them. */
export function kept<T extends Fill>(fills: T[]): T[] {
  const after = averages(fills)
  return fills.map((f, i) => ('entry_price' in f ? { ...f, entry_price: String(after[i]) } : { ...f, entry: after[i] }))
}

/** What those fills leave open: the size and the entry price of the position. */
export function leaves(fills: Fill[]): { amount: string; entry_price: string } {
  const open = fills.reduce((s, f) => s + (f.side.startsWith('open') ? 1 : -1) * Number(f.amount), 0)
  return { amount: String(Math.max(0, six(open))), entry_price: String(averages(fills).at(-1) ?? 0) }
}

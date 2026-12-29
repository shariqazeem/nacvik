/** Why a zone can't be drawn from one price to the other, if it can't: the same on an account's chart as in a browser without one, whose lines go along to an account later. */
export function zoneWrong(price: number, price2: number): string | null {
  const by = Math.max(price, price2) / Math.min(price, price2) - 1
  if (by < 0.0005) return 'A zone needs two different prices. For one price, mark a level.'
  return by > 0.25 ? 'A zone that wide is most of the chart. Draw it narrower.' : null
}

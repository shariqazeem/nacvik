import { px } from '@/lib/client/format'
import { COINGECKO_ID, spotPrice } from '@/lib/coingecko'

/**
 * The price check before every real order (the founder's call, 3 Dec): Pacifica's mark against CoinGecko's
 * price, at most a minute old. More than 1% apart and the order isn't placed, yours or your agent's. Your
 * agent's orders also need CoinGecko to answer: without a second price it waits. Yours go without the
 * check when CoinGecko can't say, and the log says so. Every check is a line in the log.
 */

export const MAX_GAP = 0.01

export type PriceCheck = {
  symbol: string
  pacifica: number
  coingecko: number | null
  /** How far apart, as a fraction of CoinGecko's price; null without a CoinGecko price. */
  gap: number | null
  /** ok: within 1%. apart: more than 1% apart. none: CoinGecko has no price for this market. down: CoinGecko didn't answer. */
  result: 'ok' | 'apart' | 'none' | 'down'
}

export async function checkPrice(symbol: string, pacifica: number): Promise<PriceCheck> {
  const coingecko = await spotPrice(symbol)
  if (coingecko == null) return { symbol, pacifica, coingecko: null, gap: null, result: COINGECKO_ID[symbol] ? 'down' : 'none' }
  const gap = Math.abs(pacifica - coingecko) / coingecko
  return { symbol, pacifica, coingecko, gap, result: gap > MAX_GAP ? 'apart' : 'ok' }
}

/** Yours go unless the two prices really disagree; your agent's only on a passing check. */
export const passes = (c: PriceCheck, who: 'you' | 'agent') => c.result === 'ok' || (who === 'you' && c.result !== 'apart')

/** The gap as people read it: one decimal, or two when one decimal would show the 1% line itself. */
export function gapText(gap: number): string {
  const p = gap * 100
  return `${p < 1.05 ? p.toFixed(2) : p.toFixed(1)}%`
}

/** Why it wasn't placed, said where the order was asked for. */
export function refusal(c: PriceCheck): string {
  if (c.result === 'apart' && c.gap != null) return `Pacifica’s price and CoinGecko’s disagree by ${gapText(c.gap)} right now, so this isn’t placed. Try again in a minute.`
  if (c.result === 'none') return `CoinGecko has no price for ${c.symbol}, and your agent places real orders only when Pacifica’s price matches CoinGecko’s.`
  return 'CoinGecko didn’t answer, and your agent places real orders only when Pacifica’s price matches CoinGecko’s. Try again in a minute.'
}

/** The check's line in the log. Your agent's refusals are its place step for that order. */
export function checkStep(c: PriceCheck, who: 'you' | 'agent', side: string): { text: string; skipped: boolean } {
  const pac = `${c.symbol} ${px(c.pacifica)} on Pacifica`
  const cg = c.coingecko == null ? '' : `${px(c.coingecko)} on CoinGecko`
  if (c.result === 'ok') return { text: `${pac}, ${cg}.`, skipped: false }
  if (c.result === 'apart' && c.gap != null) {
    return who === 'agent'
      ? { text: `I didn’t place my ${c.symbol} ${side}: ${pac}, ${cg}, ${gapText(c.gap)} apart.`, skipped: true }
      : { text: `${pac}, ${cg}: ${gapText(c.gap)} apart, so your order wasn’t placed.`, skipped: true }
  }
  const why = c.result === 'none' ? `CoinGecko has no price for ${c.symbol}` : 'CoinGecko didn’t answer'
  return who === 'agent'
    ? { text: `I didn’t place my ${c.symbol} ${side}: ${why}, and I place real orders only when the two prices agree.`, skipped: true }
    : { text: `${pac}. ${why}, so your order went without the check.`, skipped: false }
}

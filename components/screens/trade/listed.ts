import { priceWords } from '@/components/stage/chart'
import { chartBy, chartParts, type ChartKey } from '@/lib/agent/chartsetup'
import { alertUrl, sameMarket, studyUrl, typedTf, wordsUrl, type PriceAlert, type TypedKey } from '@/lib/alertplace'
import { isTyped, type Standing } from '@/lib/client/alerts'
import { pct } from '@/lib/client/format'
import { lineAt } from '@/lib/client/marks'
import { agoWords } from './line'

/** One thing you wait for, as a line in the list of them. `right`: when it last came up, or how far price still has to go. */
export type Listed = { id: string; symbol: string; words: string; right: string | null; href: string } & ({ setup: ChartKey | TypedKey } | { price: PriceAlert })

const NAME: Record<PriceAlert['kind'], string> = { level: 'Level', zone: 'Zone', trend: 'Line' }
const SIZE = (tf: string) => (tf === '1d' ? '1D' : tf)
/** The start of a sentence, whole words of it: enough to know it by, and two lines at most. */
const start = (s: string, most = 32) => (s.length <= most ? s.replace(/\.$/, '') : `${s.slice(0, most + 1).replace(/[\s,;:.]*\s\S*$/, '')}…`)

/** All of it: the market you're at first, then the others as you came to them; on each the indicators, then the prices from high to low. */
export function listed({ alerts, setups }: Standing, here: string, priceOf: (symbol: string) => number | null, now: number): Listed[] {
  const rows: (Listed & { at: number })[] = []
  for (const a of setups) {
    if (isTyped(a)) {
      rows.push({ id: a.key, symbol: a.pairs.length > 1 ? `${a.pairs.length} pairs` : a.pairs[0], words: a.says ? start(a.says) : `Your words, ${SIZE(typedTf(a.key))}`, right: a.told == null ? null : agoWords(a.told, now), href: wordsUrl(a.key), setup: a.key, at: Infinity })
      continue
    }
    const s = chartBy(a.key)
    if (s) rows.push({ id: a.key, symbol: s.on, words: `${chartParts(s).name}, ${s.tf === '1d' ? '1D' : s.tf}`, right: a.told == null ? null : agoWords(a.told, now), href: studyUrl(s.on, a.key), setup: a.key, at: Infinity })
  }
  for (const a of alerts) {
    const at = a.kind === 'trend' ? lineAt(a, now) : a.price
    const price = priceOf(a.symbol)
    rows.push({ id: `p${a.id}`, symbol: a.symbol, words: `${NAME[a.kind]}${at == null ? '' : ` at ${priceWords(at)}`}`, right: at == null || !price ? null : pct(at / price - 1, { sign: true }), href: alertUrl(a.symbol, at ?? a.price), price: a, at: at ?? 0 })
  }
  const markets: string[] = [here]
  for (const { symbol } of rows) if (!markets.some(m => sameMarket(m, symbol))) markets.push(symbol)
  const place = (symbol: string) => markets.findIndex(m => sameMarket(m, symbol))
  return rows.sort((a, b) => place(a.symbol) - place(b.symbol) || (a.at === b.at ? 0 : b.at - a.at)).map(({ at: _, ...row }) => row) // eslint-disable-line @typescript-eslint/no-unused-vars
}

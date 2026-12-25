/** A piece of an answer: words, or a trade of yours it named. */
export type Piece = { words: string; trade?: number }

/** "you trade 3 pairs" counts pairs; "trade 3 is the clearest" is one of yours. */
const COUNTS = /^(?:[×%x]|\.\d|\s*(?:of\b|times|pairs?|markets?|coins?|hours?|days?|minutes?|months?|weeks?)\b)/i

/**
 * What it wrote, with the trades it named apart. It numbers your closed trades from the newest, 1, and answers from at
 * most sixty (lib/agent/mind.ts, recordOf); a number past what there is stays words.
 */
export function named(text: string, trades: number): Piece[] {
  const out: Piece[] = []
  let at = 0
  const add = (words: string, trade?: number) => words && out.push(trade == null ? { words } : { words, trade })
  // "trade 9", or "trades 3, 7 and 9": "of your 14 trades 5 were long" names none.
  for (const m of text.matchAll(/\b(?:trade \d{1,2}|trades \d{1,2}(?:(?:, and |, | and )\d{1,2})+)\b/gi)) {
    const end = m.index + m[0].length
    if (COUNTS.test(text.slice(end))) continue
    const first = m[0].search(/\d/)
    for (const n of m[0].matchAll(/\d{1,2}/g)) {
      const k = Number(n[0])
      if (k < 1 || k > trades) continue
      // The first number takes its word with it.
      const from = m.index + (n.index === first ? 0 : n.index)
      add(text.slice(at, from))
      add(text.slice(from, m.index + n.index + n[0].length), k)
      at = m.index + n.index + n[0].length
    }
  }
  add(text.slice(at))
  return out
}

/**
 * What an agent may say of a strategy its trader typed: its rules can be public, the words never are. Pure.
 */

/**
 * The rules that carry a switch of their own (lib/agent/coach.ts, rulesFor), by the line of a strategy given in words
 * each one stands for (lib/agent/taught.ts): a list of its rules shows the switch and leaves that line out. Pure.
 */
export const SWITCHED: Record<string, string> = { 'said-trend': 'trend', 'said-leverage': 'leverage', 'said-wait': 'wait-after-loss', 'said-stop': 'stop' }

const tokens = (t: string): string[] => t.toLowerCase().match(/@?[\p{L}\p{N}]+(?:[.,]\d+)?%?/gu) ?? []
const RUN = 4

/** Words that read as names: an @handle, or one with a capital (RSI and SOL aren't). `inside`: only those that don't start their sentence. */
function namesIn(text: string, inside: boolean): Set<string> {
  const out = new Set<string>()
  for (const sentence of text.split(/[.!?:\n]+\s*/)) {
    const ws = sentence.match(/@?[\p{L}\p{N}][\p{L}\p{N}_]*/gu) ?? []
    ws.forEach((w, i) => {
      if (w.startsWith('@') || (/^\p{Lu}\p{Ll}+$/u.test(w) && (i > 0 || !inside))) out.add(w.toLowerCase())
    })
  }
  return out
}

/**
 * Whether a sentence repeats what someone typed: four of their words in a row, or a name in them. `own` is what its
 * rules already say, which anyone may read.
 */
export function repeats(sentence: string, typed: string, own: string[]): boolean {
  const said = tokens(sentence)
  const mine = tokens(typed)
  const line = ` ${said.join(' ')} `
  const known = own.map(l => ` ${tokens(l).join(' ')} `)
  for (let i = 0; i + RUN <= mine.length; i++) {
    const run = ` ${mine.slice(i, i + RUN).join(' ')} `
    if (line.includes(run) && !known.some(k => k.includes(run))) return true
  }
  // A name is one by its capital mid-sentence, in what was typed or in what is said: "Bob showed me" starts with one.
  const open = new Set(own.flatMap(tokens))
  const named = [...namesIn(typed, true)].filter(n => said.includes(n))
  const both = [...namesIn(typed, false)].filter(n => namesIn(sentence, true).has(n))
  const handles = (typed.match(/@[\p{L}\p{N}_]{2,}/gu) ?? []).map(h => h.slice(1).toLowerCase())
  return [...named, ...both].some(n => !open.has(n)) || handles.some(h => sentence.toLowerCase().includes(h))
}

import type { Finding } from '@/lib/agent/learn'

/** What pays and what costs in someone's trades, most first. What made or lost nothing isn't worth a line. */
export function foundIn(l: { best: Finding[]; mistakes: Finding[] } | null | undefined): [pays: Finding[], costs: Finding[]] {
  if (!l) return [[], []]
  return [l.best.filter(f => f.impact > 0.005).sort((a, b) => b.impact - a.impact), l.mistakes.filter(f => f.impact < -0.005).sort((a, b) => a.impact - b.impact)]
}

/** After the number of trades it's about. The learner's own titles speak to one person ("Your longs lost"); these are about anyone's trades. */
const ABOUT: Record<string, string | ((f: Finding) => string)> = {
  side: f => (/longs/i.test(f.title) ? 'longs' : 'shorts'),
  market: f => `on ${f.title.split(' ')[0]}`,
  'leverage-band': f => `at ${f.title.split(' paid')[0]}`,
  leverage: 'at high leverage',
  'backed-off': 'at lower leverage',
  liquidated: 'liquidated',
  'no-stop': 'lost without a stop',
  planned: 'with a stop and a target',
  targets: 'that hit the target',
  'gave-back': 'that were up, then lost',
  chasing: f => (/buying/i.test(f.title) ? 'bought after a big pump' : 'shorted after a big dump'),
  revenge: 'straight after a loss',
  'against-trend': 'against the trend',
  'with-trend': 'with the trend',
  'at-level': 'at a level that held',
  'own-levels': 'at your own marks',
  overtrading: 'opened inside one hour',
  widened: 'with the stop moved away',
  tightened: 'with the stop moved closer',
  breakeven: 'with the stop at the entry',
  'by-hand': 'closed by hand',
  'kept-advice': 'your agent warned about',
}

/** One finding in a few words: "7 straight after a loss". */
export function saysOf(f: Finding): string {
  if (f.key === 'small-wins') return 'Losses bigger than wins'
  const about = ABOUT[f.key]
  if (about) return `${f.trades.length} ${typeof about === 'string' ? about : about(f)}`
  const why = f.key.startsWith('because-') ? /“(.+)”/.exec(f.title)?.[1] : null
  return why ? `${f.trades.length} for “${why}”` : f.title
}

/** What the learner tells one trader about their own trades, told about someone else's. */
export const theirs = (detail: string) =>
  detail
    .replace(/\b(against|cost|costs|gave|for|to|with) you\b/g, '$1 them')
    .replace(/\bYour\b/g, 'Their')
    .replace(/\byour\b/g, 'their')
    .replace(/\bYou\b/g, 'They')
    .replace(/\byou\b/g, 'they')

import { positionsOf } from '@/lib/practice/book'
import { withInherited } from './inherit'
import { lessonsOf } from '@/lib/live/realtrades'
import { learn, type Finding } from './learn'
import { overlay } from './mind'
import { signed } from './steps'

/**
 * Ask's answer when Claude can't be asked because today's Claude limit for questions is reached: one plain
 * sentence that says so, then what your record says about what you asked, matched on a few plain words
 * (your strategy, what works, what costs you, the agent's own trades) or else your totals. Only findings
 * and numbers already in the record, in the same plain sentences the rest of the app uses.
 */

export const NO_CLAUDE = 'Today’s Claude limit for questions is reached, so until 00:00 UTC I’m answering from your record alone.'

const sentence = (s: string) => (/[.?!…]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`)
const finding = (lead: string, f: Finding) => `${lead}: ${f.title}. ${sentence(f.detail)}`
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function recordAnswer(wallet: string, question: string): string {
  const q = question.toLowerCase()
  const closed = lessonsOf(wallet).slice(0, 60)
  const learned = withInherited(overlay(learn(closed), wallet), wallet)
  const worst = learned.mistakes[0]
  const best = learned.best[0]
  const totals = learned.trades
    ? `You’ve closed ${plural(learned.trades, 'trade')}, ${learned.wins} up, ${signed(learned.pnl)} in all.`
    : 'You haven’t closed a trade yet, so your record has nothing to answer from.'

  let body: string
  if (/strateg|rule|plan|setup/.test(q)) {
    const s = learned.strategy
    if (!s) body = `I don’t have a strategy yet: I need ${plural(learned.needed, 'more closed trade')} of yours.`
    else {
      const rules = (s.lines?.length ? s.lines.map(l => l.text) : s.rules).slice(0, 4).map(sentence)
      body = `${s.headline ? `My strategy: ${sentence(s.headline)} ` : ''}${rules.join(' ')}`
    }
  } else if (/\b(you|your|agent)\b.*\b(trades?|did|made|doing|record)\b|\bdid you\b/.test(q) && !/\bmy\b/.test(q)) {
    const mine = positionsOf(wallet, 'agent', 'closed', 500)
    const pnl = mine.reduce((s, p) => s + (p.pnl ?? 0), 0)
    body = mine.length ? `I’ve closed ${plural(mine.length, 'call')}, ${mine.filter(p => (p.pnl ?? 0) > 0).length} up, ${signed(pnl)} in all. Calls carry no money.` : 'I haven’t closed a call yet.'
  } else if (/worst|mistake|wrong|cost|los[se]|bad|habit|improve|better|fix|stop doing/.test(q)) {
    body = worst ? finding('What costs you most', worst) : `${totals} Nothing in it stands out as costing you yet.`
  } else if (/best|good|well|work|strength|right|edge/.test(q)) {
    body = best ? finding('What works best for you', best) : `${totals} Nothing in it stands out as working best yet.`
  } else {
    body = [totals, worst ? finding('What costs you most', worst) : best ? finding('What works best for you', best) : ''].filter(Boolean).join(' ')
  }
  return `${NO_CLAUDE}\n\n${body}`
}

import type { Strategy } from '@/lib/agent/learn'
import { LUCK_ODDS } from '@/lib/agent/readiness'
import { usd } from '@/lib/client/format'
import type { Me } from '@/lib/client/hooks'
import { each } from '../agent/now'
import { forHow } from '../past/play'
import { sumOf, type Trade } from '../past/trades'
import { count, ended } from '../past/words'
import { rulesOf, type Said } from '../rules/rules'

/** What there is to start from while nothing's been asked. */
export const START = {
  mistake: 'What’s my biggest mistake?',
  unready: 'Why aren’t you ready yet?',
  differs: 'What do you do that I don’t?',
  last: 'How did my last trade go?',
  // With no trades of yours yet there's nothing in them to ask about, but it knows how it learns and what it lacks.
  needs: 'What do you need from me?',
  learns: 'How do you learn from me?',
} as const
/** The ones an example answers. */
export const ANSWERED: readonly string[] = [START.mistake, START.unready, START.differs, START.last]

/** One of its rules, as it would say it itself: "It only goes short." is "I only go short." */
const asI = (said: Said) =>
  said
    .join('')
    .replace(/^Its /, 'My ')
    .replace(/\b[Ii]t\b/, 'I')
    .replace(/\b(goes|uses|waits|takes|puts|skips)\b/, v => (v === 'goes' ? 'go' : v.slice(0, -1)))
const within = (s: string) => (/^I\b/.test(s) ? s : s[0].toLowerCase() + s.slice(1))
const same = (a: number[], b: number[]) => a.length === b.length && a.every(x => b.includes(x))
/** "7 trades against the trend lost $8.37." is about you: "Your 7 trades …", and "3 of yours were up, …". */
const yours = (why: string) => (/^\d+ trades? w(as|ere) /.test(why) ? why.replace(/^(\d+) trades? /, '$1 of yours ') : `Your ${why.replace(/, (?=\d)/, ', your ')}`)

/**
 * What an example answers to the questions it starts with, so a visitor sees what an answer is like before there's an
 * agent of theirs to ask. Nothing is sent and Claude isn't asked: it's put together from the example's own record, the
 * same numbers its other pages show. null: that's a question for your own agent.
 */
export function answerOf(q: string, o: { me: Me; you: Trade[]; practice: Trade[]; pot: number }): string | null {
  const { learned } = o.me.agent
  const s: Strategy | null = learned?.strategy ?? null
  if (!learned || !s) return null
  const { settings } = rulesOf(s, 'trades', learned, o.me.you.closed)
  const closed = o.you.filter(t => !t.open)
  const soI = (ids: number[]) => {
    const rule = settings.find(x => x.trades.length > 0 && same(x.trades, ids))
    return rule ? ` That’s why ${within(asI(rule.said))}` : ''
  }

  if (q === START.mistake) {
    const [m, next] = learned.mistakes
    if (!m) return null
    const worst = closed.filter(t => m.trades.includes(t.view!.id)).sort((a, b) => a.pnl - b.pnl)[0]
    // "Your 6 longs lost $9.22. The worst was trade 2: −$1.94. Your 8 shorts made $6.80."
    const [, one, rest] = m.detail.match(/^(.*?\.)(?: (.*))?$/) ?? [null, m.detail, '']
    return [
      [one, worst && `The worst was trade ${closed.indexOf(worst) + 1}: ${usd(worst.pnl, { sign: true })}.`, rest].filter(Boolean).join(' ') + soI(m.trades),
      next && `And ${within(next.detail)}${soI(next.trades)}`,
    ]
      .filter(Boolean)
      .join('\n\n')
  }
  if (q === START.differs) {
    const l = settings.filter(x => x.why && learned.mistakes.some(m => same(m.trades, x.trades)))
    return l.length ? l.map(x => `${asI(x.said)} ${yours(x.why!)}`).join('\n\n') : null
  }
  if (q === START.unready) {
    const sum = sumOf(o.practice)
    if (!sum.n) return `I haven’t closed a practice trade yet. I’m ready once luck would do as well at most 1 time in ${LUCK_ODDS}.`
    const won = each(sum)
    return [
      o.pot >= 2 ? `Luck would do as well 1 time in ${Math.floor(o.pot)}. I’m ready when that’s 1 in ${LUCK_ODDS}.` : `Luck still does as well as I do. I’m ready when it would only 1 time in ${LUCK_ODDS}.`,
      `So far I’ve closed ${count(sum.n, 'practice trade')}: ${won ? `${won}, ` : ''}${usd(sum.pnl, { sign: true })} in practice money. Each one I win takes me closer, and each one I lose takes me back.`,
    ].join('\n\n')
  }
  if (q === START.last) {
    const t = closed[0]
    const p = t?.view
    if (!p) return null
    const trend = p.context?.trend
    const against = learned.mistakes.find(m => m.key === 'against-trend' && m.trades.includes(p.id))
    return [
      `Trade 1 was a ${t.side} on ${t.symbol}. ${ended(t)} after ${forHow((t.closedAt! - t.at) * 1000)} and ${t.pnl < 0 ? 'cost' : 'made'} you ${usd(Math.abs(t.pnl))}, after fees.`,
      against && against.trades.length > 1
        ? `It went against the 1-hour trend, like ${count(against.trades.length - 1, 'other')} of yours, and together they lost ${usd(Math.abs(against.impact))}.${s.withTrendOnly ? ' I only go with the trend.' : ''}`
        : trend === (t.side === 'long' ? 'up' : 'down') && 'It went with the 1-hour trend.',
    ]
      .filter(Boolean)
      .join('\n\n')
  }
  return null
}

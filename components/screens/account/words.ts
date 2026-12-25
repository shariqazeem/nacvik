import { cash } from '@/components/ui/Numbers'
import type { RealActivity, RealView } from '@/lib/client/real'
import type { AgentState } from '@/lib/agent/ready'
import { TEST_TRADES } from '@/lib/live/livetest'
import { dayOf } from '../past/words'

/** The few lines Account says that depend on more than one number. */

/** How long until 00:00 UTC, when a stopped day opens again: "5 h 12 min", "5 h", "12 min". */
export function until0(now: number) {
  const min = Math.ceil((86_400_000 - (now % 86_400_000)) / 60_000)
  return [min >= 60 && `${Math.floor(min / 60)} h`, min % 60 > 0 && `${min % 60} min`].filter(Boolean).join(' ')
}

/** With its ring: a name and a line. `more` is the end of it, left out where there's no room. */
export type ItsWords = { name: string; words: string; more?: string }

/** What your agent may do with this money. `before`: it has traded with it once already. */
export function itsWords(r: Pick<RealView, 'size' | 'limits' | 'today' | 'test'>, state: AgentState, asks: boolean, before = false): ItsWords {
  const say = (name: string, words: string, more?: string): ItsWords => ({ name, words, more })
  const most = r.size.perTradeUsd == null ? 'Your size' : `$${r.size.perTradeUsd}`
  if (r.test && r.test.endedAt == null) return say('Your agent', 'Live test', `, ${r.test.trades} of ${TEST_TRADES} trades`)
  if (state === 'learning') return say('Your agent', before ? 'It can’t use this now' : 'It can’t use this yet')
  if (state === 'ready') return say('Your agent', `${most} a trade`, ', once you unlock it')
  if (r.today.stopped) return r.today.mineStopped ? say('Trading', 'It waits too', ', until 00:00 UTC') : say('Trading', 'Done for today', `, at −$${r.today.agentStopUsd}`)
  if (asks) return say('Trading', 'It asks you', '\u00a0before each trade')
  return say('Trading', `${most} a trade`, `, ${r.limits.maxLeverage}× at most`)
}

/** How many trades a number is made of. */
export const tradesWords = (n: number) => `${n} ${n === 1 ? 'trade' : 'trades'}`

/** A day, inside a sentence: "since yesterday". */
export const low = (day: string) => (day === 'Today' || day === 'Yesterday' ? day.toLowerCase() : day)

/**
 * Money in and out, in a few words: what's on its way, or the last of it, and the end of that, left out where there's no
 * room. With money in it and none here, it came through Pacifica's own app.
 */
export function lastMove(list: RealActivity[], empty: boolean): [words: string, more?: string] {
  const a = list.find(x => x.status === 'pending') ?? list[0]
  if (!a) return [empty ? 'None yet' : 'None here yet']
  const [sum, way] = [cash(a.amount), a.kind === 'deposit' ? 'in' : 'out']
  if (a.status === 'pending') return a.unsure ? [`${sum} not confirmed`, '\u00a0yet'] : [`${sum} on its way`, `\u00a0${way}`]
  return a.status === 'failed' ? [`${sum} didn’t go through`] : [`${sum} ${way}`, `, ${low(dayOf(a.at))}`]
}

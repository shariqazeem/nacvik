import { orList } from '@/lib/client/format'

/**
 * What's said beside an alert on a setup. How often it comes up, before you turn it on: one on eight pairs at once can come
 * up fifty times a day, and one alone twice a month. Counted in ./backtest.ts (timesUp). And where it waits. Pure: the page
 * uses it too.
 */

/** On how many candles of so many days it came up. */
export type Times = { n: number; days: number }

/** "on SOL, BTC or ETH". Any pair is what your agent does with a strategy; an alert is on the pairs its 30 days were tried on. */
export const onPairs = (pairs: string[]): string => (pairs.length > 5 ? `on any of its ${pairs.length} pairs` : `on ${orList(pairs)}`)

const so = (n: number, per: string) => (n === 1 ? `once ${per}` : n === 2 ? `twice ${per}` : `${n} times ${per}`)
/** The end of a sentence: "about 20 times a day", "about twice a week", "3 times in the last 30 days". `brief`: "3 times in 30 days", under a button's words. Null when it didn't. */
export function oftenWords({ n, days }: Times, brief = false): string | null {
  if (!n || days <= 0) return null
  const aDay = n / days
  if (aDay >= 0.8) return `about ${so(aDay >= 20 ? Math.round(aDay / 5) * 5 : Math.round(aDay), 'a day')}`
  const aWeek = aDay * 7
  return aWeek >= 1.5 ? `about ${so(Math.round(aWeek), 'a week')}` : `${so(n, 'in')} ${brief ? '' : 'the last '}${days} days`
}

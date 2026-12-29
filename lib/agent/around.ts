import { clock, OWN_TF, type OwnHours, type OwnTf } from './own'

/**
 * What stands around your words when you type them: the candles your chart is on, and how many minutes your clock is ahead
 * of UTC. They only ever say what your words leave open: "9 EMA over the 21" is on the chart you have open, and "only in
 * the evening" is your evening. Pure, for the page too.
 */
export type Around = { chart?: OwnTf; ahead?: number }

/** What a browser sends of it, as far as it can be so. Candles your agent doesn't trade by (a minute, a week) aren't in it. */
export function aroundOf(x: { chart?: unknown; ahead?: unknown } | null | undefined): Around {
  const chart = OWN_TF.find(t => t === x?.chart)
  const ahead = typeof x?.ahead === 'number' && Number.isInteger(x.ahead) && x.ahead % 15 === 0 && x.ahead >= -720 && x.ahead <= 840 ? x.ahead : undefined
  return { ...(chart ? { chart } : {}), ...(ahead != null ? { ahead } : {}) }
}

/** "UTC+5", "UTC−3:30", "UTC". */
export function zoneName(ahead: number): string {
  const [h, m] = [Math.floor(Math.abs(ahead) / 60), Math.abs(ahead) % 60]
  return ahead ? `UTC${ahead < 0 ? '−' : '+'}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}` : 'UTC'
}

/** Hours of UTC as your clock has them: "18:00 to 23:00". Null when your clock is UTC's, or nobody knows it. */
export function onYourClock(hours: OwnHours[] | undefined, ahead: number | undefined): string | null {
  if (!hours?.length || !ahead) return null
  const at = (h: number) => clock((((h * 60 + ahead) % 1440) + 1440) % 1440 / 60)
  return hours.map(([from, to]) => `${at(from)} to ${at(to)}`).join(' and ')
}

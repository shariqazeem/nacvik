import type { StepName } from './column'

/**
 * What stands in the column when a step is asked for. `signed`: it's the way in, kept there while what comes next loads.
 *
 * "Reading your trades" waits until it's known whether there are any, though not for long (`late`): someone who has none,
 * or who has been through all of it, never sees it. Whoever has just signed keeps the way in until then. On a page that
 * opened signed in (back from the wallet's own app, or from the Home Screen for the first time) it's the page that stays.
 */
export function standsIn(now: { asked: StepName | null; was: StepName | null; stranger: boolean; steps: boolean; unsure: boolean; late: boolean }): { at: StepName | null; signed: boolean } {
  const { asked, was, stranger, steps, unsure, late } = now
  const none = { at: null, signed: false }
  if (stranger || asked == null) return none
  // Once it stands there it stays, whatever is asked again meanwhile.
  if (asked === 'read' && was !== 'read' && (!steps || (unsure && !late))) return was === 'connect' ? { at: 'connect', signed: true } : none
  return asked === 'connect' || steps ? { at: asked, signed: false } : none
}

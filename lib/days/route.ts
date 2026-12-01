import { fail, json } from '@/lib/api'
import { DayError } from './days'

/** Runs a Hard Days call: plain errors go back as they are, anything else as a short apology. */
export function answer(run: () => unknown) {
  try {
    return json(run())
  } catch (e) {
    if (e instanceof DayError) return fail(e.message, 400)
    console.error('days', e)
    return fail('Something went wrong on our side. Try again.', 500)
  }
}

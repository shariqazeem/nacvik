'use client'

import { useMatched } from '@/lib/client/matched'
import { dayIn, dayOf, timeOf, type Zone } from './words'

const inZone = (zone?: Zone) => ({ zone, dayOf: (sec: number) => dayOf(sec, undefined, zone), dayIn: (sec: number) => dayIn(sec, zone), timeOf: (sec: number) => timeOf(sec, zone) })
const SENT = inZone('UTC')
const YOURS = inZone()

/**
 * Days and times on a page that arrives filled, a public agent's or a link's. The server doesn't know where you are, so
 * it writes them in UTC, and so does the first draw here: another day or another hour wouldn't be the page it sent, and
 * all of it would be built again. Yours follow right after.
 */
export const useDays = () => (useMatched() ? YOURS : SENT)

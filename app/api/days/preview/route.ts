import { fail, json } from '@/lib/api'
import { preview } from '@/lib/days/days'

export const dynamic = 'force-dynamic'

/** The hours before a newcomer's first Hard Day, blind. No session needed and nothing is saved. */
export async function GET() {
  const p = preview()
  return p ? json(p) : fail('There are no Hard Days yet.', 404)
}

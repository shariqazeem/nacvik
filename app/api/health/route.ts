import { json } from '@/lib/api'
import { db } from '@/lib/db'

export const dynamic = 'force-dynamic'

export async function GET() {
  const open = (db().prepare("SELECT COUNT(*) AS n FROM positions WHERE status = 'open'").get() as { n: number }).n
  return json({ ok: true, open })
}

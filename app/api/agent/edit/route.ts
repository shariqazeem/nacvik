import type { NextRequest } from 'next/server'
import { fail, json, perHour, signedIn } from '@/lib/api'
import { changeWords } from '@/lib/agent/adapt'
import { cleanEdit } from '@/lib/agent/edit'
import { takenOf } from '@/lib/agent/change'
import { keepEdit, stayWithEdit, tryEdit } from '@/lib/agent/past'

export const dynamic = 'force-dynamic'

const tries = perHour(600)

/**
 * Your edit to its rules (lib/agent/edit.ts). POST { change }: tested on the last 30 days of its markets the way its
 * rules are, kept nowhere: what it made after fees, its trades and its curve. POST { change, keep: true }: laid over
 * its strategy as yours, practice and real, and tested again.
 */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet || wallet.startsWith('guest_')) return fail('Connect a wallet first.', 401)
  if (!tries(wallet)) return fail('That’s a lot of edits for one hour. Try again in a while.', 429)
  const body = (await req.json().catch(() => null)) as { change?: unknown; keep?: unknown; stay?: unknown } | null
  // Keep my edit, after it told you what your trades changed under it.
  if (body?.stay === true) {
    try {
      return json({ ok: true, said: stayWithEdit(wallet), taken: takenOf(wallet) })
    } catch (e) {
      return fail(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 409)
    }
  }
  const c = cleanEdit(body?.change)
  if (!c) return fail('Pick which way, how it goes in, a stop and a take profit.', 400)
  try {
    if (body?.keep === true) {
      const said = await keepEdit(wallet, c)
      return json({ ok: true, said, taken: takenOf(wallet) })
    }
    const run = await tryEdit(wallet, c)
    if (!run) return json({ run: null })
    const { trades, wins, pnl, days, markets, from, to, worstDay, curve } = run
    return json({ run: { trades, wins, pnl, days, markets, from, to, worstDay, curve }, words: changeWords(c, markets) })
  } catch (e) {
    if (body?.keep === true) return fail(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 409)
    console.error('edit', e instanceof Error ? e.message : e)
    return fail('It couldn’t test your edit just now. Try again.', 500)
  }
}

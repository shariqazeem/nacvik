import type { NextRequest } from 'next/server'
import { fail, json, perHour, signedIn } from '@/lib/api'
import { changeWords } from '@/lib/agent/adapt'
import { cleanEdit } from '@/lib/agent/edit'
import { takenOf } from '@/lib/agent/change'
import type { Change } from '@/lib/agent/adapt'
import type { PastRun } from '@/lib/agent/backtest'
import { keepEdit, stayWithEdit, tryEdits, tradedNow } from '@/lib/agent/past'

export const dynamic = 'force-dynamic'

const tries = perHour(600)
/** Edits in one call: a rule's other values, side by side. */
const AT_ONCE = 8

const short = ({ trades, wins, pnl, days, markets, from, to, worstDay, curve, list }: PastRun) => ({ trades, wins, pnl, days, markets, from, to, worstDay, curve, list: list.slice(0, 200) })

/**
 * Your edit to its rules (lib/agent/edit.ts).
 * - { change }: tested on the last 30 days of its markets the way its rules are, kept nowhere: what it made after fees,
 *   its curve, and its trades, newest first, each as it went.
 * - { action: 'try', changes: [...] }: up to eight of them at once, answered in the same order as `runs`.
 * - { change, keep: true }: laid over its strategy as yours, practice and real, and tested again.
 */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet || wallet.startsWith('guest_')) return fail('Connect a wallet first.', 401)
  const body = (await req.json().catch(() => null)) as { change?: unknown; changes?: unknown; action?: unknown; keep?: unknown; stay?: unknown } | null
  const several = body?.action === 'try' && Array.isArray(body.changes) ? body.changes.slice(0, AT_ONCE) : null
  if (!(several ?? [0]).every(() => tries(wallet))) return fail('That’s a lot of edits for one hour. Try again in a while.', 429)
  // Keep my edit, after it told you what your trades changed under it.
  if (body?.stay === true) {
    try {
      return json({ ok: true, said: stayWithEdit(wallet), taken: takenOf(wallet) })
    } catch (e) {
      return fail(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 409)
    }
  }
  const now = tradedNow(wallet)
  const cs = (several ?? [body?.change]).map(x => cleanEdit(x, now?.own, now ?? undefined))
  if (!cs.length || cs.some(x => !x)) return fail('Pick which way, how it goes in, a stop and a take profit.', 400)
  const c = cs[0] as Change
  try {
    if (body?.keep === true) {
      const { said, count } = await keepEdit(wallet, c)
      return json({ ok: true, said, count, taken: takenOf(wallet) })
    }
    const runs = (await tryEdits(wallet, cs as Change[])).map((run, i) => (run ? { run: short(run), words: changeWords(cs[i] as Change, run.markets, now ?? {}) } : { run: null }))
    return json(several ? { runs } : runs[0])
  } catch (e) {
    if (body?.keep === true) return fail(e instanceof Error ? e.message : 'That didn’t go through. Try again.', 409)
    console.error('edit', e instanceof Error ? e.message : e)
    return fail('It couldn’t test your edit just now. Try again.', 500)
  }
}

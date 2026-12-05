import { db } from '@/lib/db'
import { approvalKey, BUILDER, type Builder } from './builder'
import { ensure as liveTables } from './store'

/**
 * Nacvik's fee on this account: the builder code and rate when the account's own wallet approved exactly
 * them, else null (its orders go without the code, and pay only Pacifica's fee).
 */
export function builderOf(wallet: string, row?: { builder_ok?: string | null } | null): Builder | null {
  if (!BUILDER) return null
  let ok = row?.builder_ok
  if (row === undefined) {
    liveTables()
    ok = (db().prepare('SELECT builder_ok FROM live_accounts WHERE wallet = ?').get(wallet) as { builder_ok: string | null } | undefined)?.builder_ok ?? null
  }
  return ok === approvalKey(BUILDER) ? BUILDER : null
}

/** Pacifica refused the code on an order: forget the approval, so the screens ask for it again. */
export function forgetBuilder(wallet: string) {
  liveTables()
  db().prepare('UPDATE live_accounts SET builder_ok = NULL WHERE wallet = ?').run(wallet)
}

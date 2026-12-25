#!/usr/bin/env node
/**
 * How many people use Nacvik each week, and how many come back. Read only, counts only: it never prints a wallet, and it
 * reads what the app already keeps (trades, chart marks, what you asked of your agent), so nothing about anyone is recorded for it.
 *   node scripts/weekly.cjs [path to the database] [weeks]
 */
const Database = require('better-sqlite3')
const [, , file = 'var/parallaxpay.db', weeks = '6'] = process.argv
const d = new Database(file, { readonly: true, fileMustExist: true })
const DAY = 86_400
const WEEK = 7 * DAY
const has = table => d.prepare(`PRAGMA table_info(${table})`).all().length > 0

// What a person does themselves; what their agent does on its own isn't using it.
const OWN = ['live_order_you', 'live_close', 'live_deposit', 'live_withdraw', 'live_bound', 'live_skip', 'live_builder', 'live_key_back', 'limits', 'live_test', 'agent_taught', 'agent_edit', 'agent_change_back', 'agent_inherit']
const DID = [
  ['traded real money', "SELECT wallet, at FROM live_orders WHERE order_id IS NOT NULL AND who = 'you'"],
  ['traded practice money', "SELECT wallet, opened_at AS at FROM positions WHERE who = 'you'"],
  ['marked a chart', has('chart_marks') && 'SELECT wallet, at FROM chart_marks'],
  ['worked with their agent or account', `SELECT wallet, at FROM events WHERE kind IN (${OWN.map(k => `'${k}'`).join(', ')})`],
].filter(([, sql]) => sql)

// Monday 00:00 UTC of this week (1 January 1970 was a Thursday).
const monday = t => Math.floor((t - 4 * DAY) / WEEK) * WEEK + 4 * DAY
const first = monday(Math.floor(Date.now() / 1000)) - (Number(weeks) - 1) * WEEK
const by = new Map() // week → what → wallets
const ever = new Map() // wallet → its first week
for (const [what, sql] of DID)
  for (const { wallet, at } of d.prepare(sql).iterate()) {
    if (wallet.startsWith('guest_') || !at) continue
    const w = monday(at > 1e12 ? Math.floor(at / 1000) : at)
    ever.set(wallet, Math.min(ever.get(wallet) ?? Infinity, w))
    const row = by.get(w) ?? by.set(w, new Map()).get(w)
    for (const k of ['any', what]) (row.get(k) ?? row.set(k, new Set()).get(k)).add(wallet)
  }
for (let w = first; w <= Date.now() / 1000; w += WEEK) {
  const row = by.get(w)
  const any = [...(row?.get('any') ?? [])]
  const parts = DID.map(([what]) => [what, row?.get(what)?.size ?? 0]).filter(([, n]) => n)
  const back = any.filter(x => ever.get(x) < w).length
  console.log(`Week of ${new Date(w * 1000).toISOString().slice(0, 10)}: ${any.length} used it, ${back} of them had used it in an earlier week${parts.length ? ` (${parts.map(([what, n]) => `${n} ${what}`).join(', ')})` : ''}`)
}
d.close()

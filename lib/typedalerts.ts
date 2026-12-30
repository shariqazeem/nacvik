import crypto from 'node:crypto'
import { coached } from '@/lib/agent/coach'
import type { Strategy } from '@/lib/agent/learn'
import { oneChart, type LeftOut, type TaughtRule } from '@/lib/agent/taught'
import { db, keeps, now } from '@/lib/db'
import type { TypedKey } from './alertplace'

/**
 * Alerts on a strategy you typed (lib/agent/taught.ts reads it): your devices tell you every time its rules would go in, on
 * the pairs its last 30 days were tried on. They stand among the ones on your indicators and are watched with them
 * (./setupalerts.ts). What's here is what only these need kept: the strategy itself, with your words, for as long as
 * somebody waits for it and not a moment longer.
 */

/** What was read in your words, as the page shows it. */
export type ReadWords = { strategy: Strategy; rules: TaughtRule[]; leftOut: LeftOut[] }
/** `strategy`: what's waited for. With an account your own rules are laid over what was read. */
export type Typed = { words: string; read: ReadWords; strategy: Strategy }
/** What you typed with your account's own rules over it: as its 30 days are tried, and as your agent would trade it. */
export const byYourRules = (wallet: string, words: string, read: ReadWords): Typed => ({ words, read, strategy: coached(wallet, read.strategy, 'practice', { taken: false }).strategy })

let ready = false
export function typedTable() {
  if (ready) return
  db().exec('CREATE TABLE IF NOT EXISTS typed_setups (key TEXT PRIMARY KEY, words TEXT NOT NULL, read TEXT NOT NULL, strategy TEXT NOT NULL, at INTEGER NOT NULL)')
  ready = keeps()
}

/** Its pairs in one order: the busiest change places all day long. */
const on = (s: Strategy) => s.markets.map(m => m.id).sort()
/** What decides when a strategy goes in, and its lines. */
const whenOf = (s: Strategy) => (({ sides, withTrendOnly, entry, rsi, rangeH, own, maxMove1h, stopPct, targetPct }) => ({ on: on(s), sides, withTrendOnly, entry, rsi, rangeH, own, maxMove1h, stopPct, targetPct }))(s)
/** All that was read in your words, but when that was. */
const readIn = ({ strategy: { at: _, markets, ...s }, rules, leftOut }: ReadWords) => ({ ...s, on: markets.map(m => m.id).sort(), rules, leftOut }) // eslint-disable-line @typescript-eslint/no-unused-vars
/** The same in one order, however it was put together. */
const sorted = (x: unknown): unknown =>
  Array.isArray(x) ? x.map(sorted) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)])) : x
const print = (x: unknown) => crypto.createHash('sha256').update(JSON.stringify(sorted(x))).digest('base64url').slice(0, 8)
/**
 * What it goes by. First your words by themselves, so an alert on them is found again however they're read next time
 * (./alertplace.ts, sameWords). Then all that was read in them and what's waited for: two people share one only when they'd be
 * shown the very same, down to the notes about their chart and their clock.
 */
export const printOf = ({ words, read, strategy }: Typed): TypedKey => `typed.${oneChart(strategy.own) ?? '1h'}.${print(words.toLowerCase())}${print([words, readIn(read), whenOf(strategy)])}`

export function keepTyped(x: Typed, t = now()): TypedKey {
  typedTable()
  const key = printOf(x)
  db().prepare('INSERT OR IGNORE INTO typed_setups (key, words, read, strategy, at) VALUES (?, ?, ?, ?, ?)').run(key, x.words, JSON.stringify(x.read), JSON.stringify(x.strategy), t)
  return key
}
export function typedOf(key: string): Typed | null {
  typedTable()
  const r = db().prepare('SELECT words, read, strategy FROM typed_setups WHERE key = ?').get(key) as { words: string; read: string; strategy: string } | undefined
  return r ? { words: r.words, read: JSON.parse(r.read) as ReadWords, strategy: JSON.parse(r.strategy) as Strategy } : null
}
/** Nobody waits for them any more: your words go with your last alert on them. */
export function forgetTyped() {
  typedTable()
  db().prepare('DELETE FROM typed_setups WHERE NOT EXISTS (SELECT 1 FROM setup_alerts a WHERE a.key = typed_setups.key AND a.done IS NULL)').run()
}

/** The pairs it waits on, as the exchange writes them. */
export const pairsIn = (s: Pick<Strategy, 'markets'>): string[] => s.markets.filter(m => m.id.startsWith('pac-')).map(m => m.id.slice(4))

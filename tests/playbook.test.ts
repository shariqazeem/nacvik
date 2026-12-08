import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * The playbook on the server: one tap on a debrief writes that trade's lesson as a rule ("from trade 1"),
 * the server works the rule out again from the trade itself, later trades keep or break it once each in the
 * evidence table, waiting at the ticket counts as keeping it, and your agent trades inside it.
 * The database is thrown away; nothing leaves this process.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-playbook-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { keepFills } = await import('../lib/live/history')
const { makeRule, rulesFor, setRule, coached, waitsFor, correctionsSince } = await import('../lib/agent/coach')
const { evidenceOf, record } = await import('../lib/course/evidence')
type Row = Parameters<typeof keepFills>[1][number]

const W = 'So1anaPlaybookTestWa11et1111111111111111111'
let hid = 0
const nowMs = Date.now()
/** One whole trade: an open and a close a few minutes later, `minsAgo` before now (negative is later). */
function trip(minsAgo: number, side: 'long' | 'short', entry: number, exit: number, amount = 0.5): Row[] {
  const at = nowMs - minsAgo * 60_000
  const pnl = (side === 'long' ? exit - entry : entry - exit) * amount
  return [
    { history_id: ++hid, order_id: hid * 10, symbol: 'SOL', side: `open_${side}`, amount: String(amount), price: String(entry), entry_price: String(entry), fee: '0.02', pnl: '0', cause: 'normal', created_at: at },
    { history_id: ++hid, order_id: hid * 10, symbol: 'SOL', side: `close_${side}`, amount: String(amount), price: String(exit), entry_price: String(entry), fee: '0.02', pnl: String(pnl), cause: 'normal', created_at: at + 5 * 60_000 },
  ]
}

test('make it a rule: the trade’s own lesson, from trade 1, written once, with its record', () => {
  keepFills(W, [...trip(600, 'long', 100, 99), ...trip(400, 'long', 100, 101)])
  const first = rulesFor(W, null, 0)
  assert.equal(first.length, 0)
  const tradeId = 1 // the first fill's id is the trade's id
  const r = makeRule(W, tradeId, null, 0)
  assert.equal(r.source, 'lesson')
  assert.equal(r.fromTrade, 1)
  assert.equal(r.tradeId, 1)
  assert.equal(r.active, true)
  assert.match(r.why, /^From trade 1, today\.$/)
  // Asking twice writes nothing new.
  const again = makeRule(W, tradeId, null, 0)
  assert.equal(again.at, r.at)
  const made = evidenceOf(W, ['rule_made'])
  assert.equal(made.length, 1)
  assert.equal(made[0].skill, r.key)
  assert.equal(made[0].ref, '1')
  assert.throws(() => makeRule(W, 999_999, null, 0), /isn’t in your record/)
})

test('later trades keep or break it once each; waiting at the ticket counts as keeping it', () => {
  const [r] = rulesFor(W, null, 0)
  // Two trades after the rule: neither has a stop, so a stop rule is broken; a later read changes nothing.
  keepFills(W, [...trip(-10, 'long', 100, 99.5), ...trip(-30, 'short', 100, 100.4)])
  const rules = rulesFor(W, null, 0)
  rulesFor(W, null, 0)
  const mine = rules.find(x => x.key === r.key)!
  assert.ok(mine.kept, 'counted')
  const broken = evidenceOf(W, ['rule_broken'])
  const kept = evidenceOf(W, ['rule_kept'])
  assert.equal(broken.length + kept.length, mine.kept!.of)
  // Waiting at the ticket because of it: one more kept.
  record(W, 'hint_waited', { skill: r.key })
  const after = rulesFor(W, null, 0).find(x => x.key === r.key)!
  assert.equal(after.kept!.of, mine.kept!.of + 1)
  assert.equal(after.kept!.kept, mine.kept!.kept + 1)
  assert.equal(waitsFor(W, rules)[r.key], 1)
  // A rule made and a wait count toward your agent rewriting its strategy.
  assert.ok(correctionsSince(W, 0) >= 2)
})

test('your agent trades inside the rules you made, and a rule switched off stops counting', () => {
  const s = { markets: [], sides: ['long', 'short'], withTrendOnly: false, entry: 'trend', maxMove1h: 0.05, leverage: 4, marginPct: 0.1, stopPct: 0.04, targetPct: 0.06, cooldownMin: 30, maxPerDay: 4, rules: [] } as unknown as Parameters<typeof coached>[1]
  const [r] = rulesFor(W, null, 0)
  const c = coached(W, s, 'real')
  assert.ok(c.rules.includes(r.text))
  if (r.key === 'stop-max') assert.ok(c.strategy.stopPct <= (r.value ?? 1))
  setRule(W, r.key, false)
  const off = coached(W, s, 'real')
  assert.ok(!off.rules.includes(r.text))
  assert.equal(rulesFor(W, null, 0).find(x => x.key === r.key)!.active, false)
  setRule(W, r.key, true)
  assert.equal(rulesFor(W, null, 0).find(x => x.key === r.key)!.active, true)
})

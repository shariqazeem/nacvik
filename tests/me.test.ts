import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import bs58 from 'bs58'
import { NextRequest } from 'next/server'
import nacl from 'tweetnacl'

/** What your account answers about you and your agent (app/api/me), beside what each list has room for. */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-me-'))
process.env.DB_FILE = path.join(dir, 'test.db')
process.env.SESSION_SECRET = 'test-secret'
after(() => fs.rmSync(dir, { recursive: true, force: true }))
delete process.env.ANTHROPIC_API_KEY
// Nobody is asked for anything here.
globalThis.fetch = (async () => {
  throw new Error('offline')
}) as typeof fetch

const { db } = await import('../lib/db')
const { COOKIE, newChallenge, verifyChallenge } = await import('../lib/session')
const { ensureUser } = await import('../lib/practice/book')
const me = await import('../app/api/me/route')

test('a list shows the newest hundred, and what they came to is about all of them', async () => {
  const kp = nacl.sign.keyPair()
  const wallet = bs58.encode(kp.publicKey)
  const { nonce, message } = newChallenge(wallet, 'nacvik.test')
  const token = verifyChallenge(wallet, nonce, bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), kp.secretKey)))
  ensureUser(wallet)
  const now = Math.floor(Date.now() / 1000)
  const put = db().prepare(
    `INSERT INTO positions (wallet, who, market_id, symbol, kind, side, leverage, max_leverage, margin, size, qty, entry, liq, stop, target, fee_open, funding, funded_at, status, opened_at, closed_at, exit, fee_close, pnl, reason, hi, lo, context)
     VALUES (?, ?, 'pac-SOL', 'SOL', 'perp', 'long', 3, 20, 50, 150, 2, 70, 49, 69, NULL, 0.06, 0, ?, 'closed', ?, ?, 71, 0.06, ?, 'manual', 71, 69, NULL)`,
  )
  // 60 that won a dollar, then 43 that lost half of one.
  for (let i = 0; i < 103; i++) put.run(wallet, 'agent', now - 9000 + i, now - 9000 + i, now - 8000 + i, i < 60 ? 1 : -0.5)
  // Someone else's, and one that's still open: neither is in it.
  put.run('somebody-else', 'agent', now - 500, now - 500, now - 400, 9)
  db().prepare("UPDATE positions SET status = 'open', closed_at = NULL, pnl = NULL WHERE id = (SELECT MAX(id) FROM positions WHERE wallet = ?)").run(wallet)
  const read = async () => (await (await me.GET(new NextRequest('http://localhost/api/me', { headers: { cookie: `${COOKIE}=${token}` } }))).json()) as { you: { stats: object }; agent: { closed: unknown[]; stats: object } }
  const a = await read()
  assert.equal(a.agent.closed.length, 100)
  assert.deepEqual(a.agent.stats, { trades: 102, wins: 60, pnl: 39 })
  // With nothing closed there's nothing to add up, and that's a number too.
  assert.deepEqual(a.you.stats, { trades: 0, wins: 0, pnl: 0 })
})

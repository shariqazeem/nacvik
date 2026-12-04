import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Practice without a wallet is gone: no new guest sessions, and no passes to carry one to another browser.
 * An old guest session still reads as itself, and trades nothing.
 */

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nacvik-carry-'))
process.env.DB_FILE = path.join(dir, 'test.db')
after(() => fs.rmSync(dir, { recursive: true, force: true }))

const { NextRequest } = await import('next/server')
const { ensureUser } = await import('../lib/practice/book')
const { COOKIE, newGuestToken } = await import('../lib/session')
const carry = await import('../app/api/auth/carry/route')
const guest = await import('../app/api/auth/guest/route')

const start = (cookie = '', body = '{}') => guest.POST(new NextRequest('http://localhost/api/auth/guest', { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body }))

test('no new guest: signed out, the way in is your wallet', async () => {
  const r = await start()
  assert.equal(r.status, 410)
  assert.match(((await r.json()) as { error: string }).error, /Connect your Solana wallet/)
  assert.equal(r.headers.get('set-cookie'), null)
})

test('an old guest session reads as itself; a pass from it carries nothing', async () => {
  const g = newGuestToken()
  ensureUser(g.id)
  const cookie = `${COOKIE}=${g.token}`
  const r = await start(cookie)
  assert.equal(r.status, 200)
  assert.deepEqual(await r.json(), { wallet: g.id, guest: true })
  const pass = await carry.POST()
  assert.equal(pass.status, 410)
  // A carry from the practice days is ignored: still that same old session, nothing new made.
  const again = await start(cookie, JSON.stringify({ carry: 'anything' }))
  assert.deepEqual(await again.json(), { wallet: g.id, guest: true })
})

import crypto from 'node:crypto'
import type { NextRequest } from 'next/server'
import bs58 from 'bs58'
import nacl from 'tweetnacl'
import { db, now } from './db'

/**
 * Sign in with Solana: the wallet signs a one-time message, the server checks the signature with the
 * wallet's public key and keeps a signed session cookie. No password, no email.
 */

export const COOKIE = 'pp_session'
const DAYS = 30

function secret(): string {
  const s = process.env.SESSION_SECRET
  if (s && s.length >= 32) return s
  if (process.env.NODE_ENV === 'production') throw new Error('SESSION_SECRET is not set')
  return 'dev-only-secret-dev-only-secret-dev-only'
}

const mac = (body: string) => crypto.createHmac('sha256', secret()).update(body).digest('base64url')

export const isWallet = (s: string) => {
  try {
    return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s) && bs58.decode(s).length === 32
  } catch {
    return false
  }
}

/** A one-time message for this wallet to sign. */
export function newChallenge(wallet: string, host: string): { nonce: string; message: string } {
  const nonce = crypto.randomBytes(16).toString('hex')
  const message = `${host} wants you to sign in with your Solana account:\n${wallet}\n\nSign in to Nacvik. This costs nothing and sends no transaction.\n\nNonce: ${nonce}\nIssued At: ${new Date().toISOString()}`
  const d = db()
  d.prepare('DELETE FROM nonces WHERE created_at < ?').run(now() - 600)
  d.prepare('INSERT INTO nonces (nonce, wallet, message, created_at) VALUES (?, ?, ?, ?)').run(nonce, wallet, message, now())
  return { nonce, message }
}

/** Checks the signed challenge (once) and returns a session token for the wallet. */
export function verifyChallenge(wallet: string, nonce: string, signature: string): string {
  const row = db().prepare('SELECT * FROM nonces WHERE nonce = ? AND wallet = ?').get(nonce, wallet) as { message: string; created_at: number } | undefined
  if (!row || now() - row.created_at > 600) throw new Error('That sign-in request expired. Try again.')
  db().prepare('DELETE FROM nonces WHERE nonce = ?').run(nonce)
  let ok = false
  try {
    ok = nacl.sign.detached.verify(new TextEncoder().encode(row.message), bs58.decode(signature), bs58.decode(wallet))
  } catch {
    ok = false
  }
  if (!ok) throw new Error('The signature didn’t match this wallet.')
  const body = `${wallet}.${now() + DAYS * 86_400}`
  return `${body}.${mac(body)}`
}

/** The wallet a session token belongs to, or null if it's missing, forged or expired. */
export function walletOf(token: string | undefined | null): string | null {
  if (!token) return null
  const [wallet, exp, sig] = token.split('.')
  if (!wallet || !exp || !sig) return null
  const body = `${wallet}.${exp}`
  const want = mac(body)
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null
  if (Number(exp) < now()) return null
  return wallet
}

export const sessionWallet = (req: NextRequest) => walletOf(req.cookies.get(COOKIE)?.value)

/**
 * Practice without a wallet: a guest session gets the same $1,000 practice USDC and an agent that
 * learns. Signing in with a wallet later moves everything across (lib/practice/guest.ts). Going live
 * needs a real wallet, so guests can't.
 */
export const GUEST_PREFIX = 'guest_'
export const isGuest = (id: string | null | undefined): boolean => Boolean(id && id.startsWith(GUEST_PREFIX))

export function newGuestToken(): { id: string; token: string } {
  const id = GUEST_PREFIX + crypto.randomBytes(12).toString('hex')
  return { id, token: sessionTokenFor(id) }
}

/** A session cookie's value for an account that already exists (a guest carried to another browser). */
export function sessionTokenFor(id: string): string {
  const body = `${id}.${now() + DAYS * 86_400}`
  return `${body}.${mac(body)}`
}

// ---- carrying a guest to another browser ----

/** How long a carry pass lasts. */
export const CARRY_SEC = 600

let carryReady = false
function carryTable() {
  if (carryReady) return
  db().exec('CREATE TABLE IF NOT EXISTS carry_tokens (nonce TEXT PRIMARY KEY, guest TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER)')
  carryReady = true
}

/**
 * A one-time pass that carries a guest's practice to another browser, such as a wallet's own browser on a
 * phone: a random nonce and when it ends, signed with SESSION_SECRET; the guest it carries stays on the
 * server. Good for 10 minutes and once. Never logged, and it says nothing about the guest itself.
 */
export function newCarryToken(guest: string): string {
  if (!isGuest(guest)) throw new Error('Only a practice account without a wallet is carried this way.')
  carryTable()
  const t = now()
  const nonce = crypto.randomBytes(18).toString('base64url')
  const exp = t + CARRY_SEC
  const d = db()
  d.prepare('DELETE FROM carry_tokens WHERE expires_at < ?').run(t - 86_400)
  d.prepare('INSERT INTO carry_tokens (nonce, guest, expires_at) VALUES (?, ?, ?)').run(nonce, guest, exp)
  return `${nonce}.${exp}.${mac(`carry:${nonce}.${exp}`)}`
}

/** Spends a carry pass: the guest it carries, or null when it's forged, expired or already used. */
export function spendCarryToken(token: string): string | null {
  const [nonce, exp, sig, extra] = token.split('.')
  if (!nonce || !exp || !sig || extra != null || !/^\d+$/.test(exp)) return null
  const want = mac(`carry:${nonce}.${exp}`)
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null
  const t = now()
  if (Number(exp) <= t) return null
  carryTable()
  const d = db()
  const row = d.prepare('SELECT guest FROM carry_tokens WHERE nonce = ? AND expires_at = ?').get(nonce, Number(exp)) as { guest: string } | undefined
  if (!row) return null
  // Spending is one write: two browsers can't both take it.
  if (d.prepare('UPDATE carry_tokens SET used_at = ? WHERE nonce = ? AND used_at IS NULL AND expires_at > ?').run(t, nonce, t).changes !== 1) return null
  return row.guest
}

export const cookieOptions = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: DAYS * 86_400 }

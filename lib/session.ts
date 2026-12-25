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

/**
 * The name a wallet is shown when it signs in: this site's own, from its settings. Never the one a request says it came
 * to: another site could ask for a message in its own name, have it signed there, and sign in here with it. Where no name
 * is set, as on a laptop, it's the address that was asked.
 */
export function signInHost(asked: string | null): string {
  try {
    if (process.env.NEXT_PUBLIC_SITE_URL) return new URL(process.env.NEXT_PUBLIC_SITE_URL).host
  } catch {
    // Set to something that isn't an address: as if it weren't set.
  }
  return asked ?? 'nacvik.xyz'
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
 * Sessions without a wallet, from before Nacvik went real money only, start with this prefix. None are
 * made now (/api/auth/guest answers 410). An old one still reads as itself: it trades nothing, its agent
 * stays still, and Ask asks for a wallet.
 */
export const GUEST_PREFIX = 'guest_'
export const isGuest = (id: string | null | undefined): boolean => Boolean(id && id.startsWith(GUEST_PREFIX))

/** An old session without a wallet, the way they were made: for the tests that check such sessions stay still. */
export function newGuestToken(): { id: string; token: string } {
  const id = GUEST_PREFIX + crypto.randomBytes(12).toString('hex')
  return { id, token: sessionTokenFor(id) }
}

/** A session cookie's value for an account id, good for 30 days. */
export function sessionTokenFor(id: string): string {
  const body = `${id}.${now() + DAYS * 86_400}`
  return `${body}.${mac(body)}`
}

export const cookieOptions = { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: DAYS * 86_400 }

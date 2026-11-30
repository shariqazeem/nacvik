import crypto from 'node:crypto'
import bs58 from 'bs58'
import nacl from 'tweetnacl'

/**
 * Agent keys: one ed25519 key per user, made here, bound by the user's own wallet signature to their
 * Pacifica account, and used only to sign that account's trades. Stored encrypted (AES-256-GCM) with a
 * secret that lives only in the server's environment.
 */

function key(): Buffer {
  const s = process.env.LIVE_KEY_SECRET
  if (s && s.length >= 32) return crypto.createHash('sha256').update(s).digest()
  if (process.env.NODE_ENV === 'production') throw new Error('LIVE_KEY_SECRET is not set')
  return crypto.createHash('sha256').update('dev-only-live-key-secret-dev-only').digest()
}

export function seal(plain: Uint8Array): string {
  const iv = crypto.randomBytes(12)
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv)
  const ct = Buffer.concat([c.update(plain), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')
}

export function open(sealed: string): Uint8Array {
  const raw = Buffer.from(sealed, 'base64')
  const d = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12))
  d.setAuthTag(raw.subarray(12, 28))
  return new Uint8Array(Buffer.concat([d.update(raw.subarray(28)), d.final()]))
}

/** A fresh agent key: its address (base58 public key) and its sealed secret. */
export function newAgentKey(): { address: string; sealed: string } {
  const kp = nacl.sign.keyPair()
  return { address: bs58.encode(kp.publicKey), sealed: seal(kp.secretKey) }
}

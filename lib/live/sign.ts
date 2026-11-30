import bs58 from 'bs58'
import nacl from 'tweetnacl'

/**
 * Pacifica's request signing: the operation type, a timestamp and an expiry window, with the request's
 * fields under "data", every key sorted at every level, written as compact JSON and signed with ed25519.
 * The same bytes are signed by a wallet (binding an agent) or by the agent's own key (placing orders).
 */

export const PACIFICA_EXPIRY_MS = 5_000

export function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(value as Record<string, unknown>).sort()) out[k] = sortKeys((value as Record<string, unknown>)[k])
    return out
  }
  return value
}

/** The exact text that gets signed. JSON.stringify is already compact (no spaces), as Pacifica expects. */
export function messageFor(type: string, data: Record<string, unknown>, timestamp: number, expiryWindow = PACIFICA_EXPIRY_MS): string {
  return JSON.stringify(sortKeys({ timestamp, expiry_window: expiryWindow, type, data }))
}

/** Signs a message with a 64-byte ed25519 secret key; the signature is base58, as Pacifica wants it. */
export function signMessage(secretKey: Uint8Array, message: string): string {
  return bs58.encode(nacl.sign.detached(new TextEncoder().encode(message), secretKey))
}

/**
 * A ready-to-send request body: the account, who signed (the agent, if any), the signature, the
 * timestamp and expiry, and the operation's own fields at the top level (not under "data").
 */
export function signedRequest(o: {
  type: string
  data: Record<string, unknown>
  account: string
  secretKey: Uint8Array
  agentWallet?: string | null
  timestamp?: number
  expiryWindow?: number
}): Record<string, unknown> {
  const timestamp = o.timestamp ?? Date.now()
  const expiryWindow = o.expiryWindow ?? PACIFICA_EXPIRY_MS
  const signature = signMessage(o.secretKey, messageFor(o.type, o.data, timestamp, expiryWindow))
  return { account: o.account, agent_wallet: o.agentWallet ?? null, signature, timestamp, expiry_window: expiryWindow, ...o.data }
}

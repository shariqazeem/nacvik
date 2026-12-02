import { Keypair } from '@solana/web3.js'
import { db, now } from '@/lib/db'
import { newAgentKey, open } from '@/lib/live/keys'

/**
 * The lab's agent: one Phoenix key per wallet, made on the server. It becomes the trading key (the
 * position authority) on the wallet's Phoenix account; the wallet stays the owner. The secret is
 * encrypted with LIVE_KEY_SECRET (lib/live/keys.ts). Nothing here logs it or returns it: callers get
 * the address, and only agentKeypair() (for signing on the server) ever opens it.
 */

type Row = { wallet: string; address: string; sealed: string; created_at: number }
export type PhoenixAgent = { address: string; createdAt: number }

// Also in lib/db.ts SCHEMA; created here too so a server started before the table existed has it.
const TABLE = 'CREATE TABLE IF NOT EXISTS phoenix_agents (wallet TEXT PRIMARY KEY, address TEXT NOT NULL, sealed TEXT NOT NULL, created_at INTEGER NOT NULL)'
let ensured = false

function row(wallet: string): Row | undefined {
  if (!ensured) {
    db().exec(TABLE)
    ensured = true
  }
  return db().prepare('SELECT * FROM phoenix_agents WHERE wallet = ?').get(wallet) as Row | undefined
}

/** The wallet's agent, or null if it has none yet. */
export function phoenixAgentOf(wallet: string): PhoenixAgent | null {
  const r = row(wallet)
  return r ? { address: r.address, createdAt: r.created_at } : null
}

/** The wallet's agent, made on first use. */
export function phoenixAgent(wallet: string): PhoenixAgent & { created: boolean } {
  const have = phoenixAgentOf(wallet)
  if (have) return { ...have, created: false }
  const k = newAgentKey()
  db().prepare('INSERT OR IGNORE INTO phoenix_agents (wallet, address, sealed, created_at) VALUES (?, ?, ?, ?)').run(wallet, k.address, k.sealed, now())
  const made = phoenixAgentOf(wallet)
  if (!made) throw new Error('Couldn’t save the agent key.')
  return { ...made, created: made.address === k.address }
}

/** The agent's keypair, for signing on the server. Never send it anywhere. */
export function agentKeypair(wallet: string): Keypair {
  const r = row(wallet)
  if (!r) throw new Error('This wallet has no agent yet. Make it in step 0.')
  const kp = Keypair.fromSecretKey(open(r.sealed))
  if (kp.publicKey.toBase58() !== r.address) throw new Error('The stored agent key doesn’t match its address.')
  return kp
}

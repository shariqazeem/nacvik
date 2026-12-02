import { Connection } from '@solana/web3.js'
import { createPhoenixClient, type PhoenixClient } from '@ellipsis-labs/rise'

/**
 * Phoenix (phoenix.trade), the onchain perps exchange the lab tests against. Server only: the client
 * reads Phoenix's public API and our Solana RPC. Nothing here holds a key.
 */

export const PHOENIX_API = 'https://perp-api.phoenix.trade'
export const SOLANA_RPC = process.env.SOLANA_RPC ?? 'https://api.mainnet-beta.solana.com'

// Exchange metadata (markets, vaults, the trader index) is fetched once and reused; the client is
// remade every 10 minutes so a market or key change on Phoenix reaches us without a restart.
const FRESH_MS = 10 * 60_000
const g = globalThis as unknown as { __phoenix?: { client: PhoenixClient; at: number }; __phoenixRpc?: Connection }

export function phoenix(): PhoenixClient {
  if (typeof window !== 'undefined') throw new Error('The Phoenix client runs on the server only.')
  const cached = g.__phoenix
  if (cached && Date.now() - cached.at < FRESH_MS) return cached.client
  cached?.client.dispose()
  const client = createPhoenixClient({ apiUrl: PHOENIX_API, rpcUrl: SOLANA_RPC, ws: false, exchangeMetadata: { stream: false } })
  g.__phoenix = { client, at: Date.now() }
  return client
}

/** Our Solana RPC, for blockhashes, balances, account reads, simulations and sends. */
export function rpc(): Connection {
  if (typeof window !== 'undefined') throw new Error('The Phoenix lab RPC runs on the server only.')
  g.__phoenixRpc ??= new Connection(SOLANA_RPC, 'confirmed')
  return g.__phoenixRpc
}

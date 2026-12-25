import { NextResponse, type NextRequest } from 'next/server'
import { sessionWallet } from './session'
import { ensureUser } from './practice/book'

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } })
export const fail = (message: string, status = 400) => json({ error: message }, status)

/** The signed-in wallet, with its practice accounts made if this is its first visit; null when signed out. */
export function signedIn(req: NextRequest): string | null {
  const wallet = sessionWallet(req)
  if (wallet) ensureUser(wallet)
  return wallet
}

/**
 * The address a request came from, as nginx saw it. nginx adds that address at the end of X-Forwarded-For,
 * so the last entry is the one a client can't write (the first is whatever the client sent); then
 * X-Real-IP; 'local' with neither (dev, tests).
 */
export function clientIp(req: Request): string {
  const chain = (req.headers.get('x-forwarded-for') ?? '').split(',').map(s => s.trim()).filter(Boolean)
  return chain[chain.length - 1] || req.headers.get('x-real-ip')?.trim() || 'local'
}

/** At most `n` a rolling hour per key (a wallet, an address), counted in this process. */
export function perHour(n: number): (key: string) => boolean {
  const recent = new Map<string, number[]>()
  return key => {
    const t = Date.now()
    const hits = (recent.get(key) ?? []).filter(x => t - x < 3_600_000)
    if (hits.length >= n) return false
    hits.push(t)
    recent.set(key, hits)
    if (recent.size > 5_000) recent.clear()
    return true
  }
}

/**
 * Whether this address may have an account's trading history read now. Each read takes a good part of the exchange's window,
 * which everyone here shares. Past so many an hour, the engine's next round reads it instead (lib/live/learnreal.ts).
 */
export const mayReadNow = perHour(60)

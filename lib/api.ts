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

import type { NextRequest } from 'next/server'
import { fail, json, perHour, signedIn } from '@/lib/api'
import { addMark, marksOf, moveMark, removeMark } from '@/lib/agent/marks'

export const dynamic = 'force-dynamic'

const writes = perHour(300)
const SYMBOL = /^[A-Z0-9]{1,16}$/

const symbolOf = (v: unknown): string | null => (typeof v === 'string' && SYMBOL.test(v.trim().toUpperCase()) ? v.trim().toUpperCase() : null)

/** Your marks standing on one market: `?symbol=SOL`. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const symbol = symbolOf(req.nextUrl.searchParams.get('symbol'))
  if (!symbol) return fail('Which market?')
  return json({ marks: marksOf(wallet, symbol) })
}

/**
 * Marks a level, moves one or removes one:
 * `{ symbol, price }` marks, `{ id, price }` moves, `{ id, remove: true }` removes. Answers with the market's marks.
 */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  if (!writes(wallet)) return fail('That’s a lot of marks for one hour. Try again in a while.', 429)
  const b = (await req.json().catch(() => ({}))) as { symbol?: unknown; price?: unknown; id?: unknown; remove?: unknown }
  const price = typeof b.price === 'number' ? b.price : NaN
  try {
    if (typeof b.id === 'number' && Number.isInteger(b.id)) {
      const symbol = symbolOf(b.symbol)
      if (b.remove === true) {
        removeMark(wallet, b.id)
        return json({ marks: symbol ? marksOf(wallet, symbol) : [] })
      }
      const m = moveMark(wallet, b.id, price)
      return json({ mark: m, marks: marksOf(wallet, m.symbol) })
    }
    const symbol = symbolOf(b.symbol)
    if (!symbol) return fail('Which market?')
    const m = addMark(wallet, symbol, price)
    return json({ mark: m, marks: marksOf(wallet, symbol) })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'That mark didn’t save. Try again.')
  }
}

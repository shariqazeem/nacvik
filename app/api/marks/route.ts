import type { NextRequest } from 'next/server'
import { fail, json, perHour, signedIn } from '@/lib/api'
import { addMark, MARK_KINDS, marksOf, moveMark, removeMark, styleNews, type MarkKind } from '@/lib/agent/marks'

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

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const kindOf = (v: unknown): MarkKind | undefined => (typeof v === 'string' && (MARK_KINDS as readonly string[]).includes(v) ? (v as MarkKind) : undefined)

/**
 * Marks, moves or removes:
 * - `{ symbol, price }` marks a level; `{ symbol, kind: 'zone', price, price2 }` a zone; `{ symbol, kind: 'trend',
 *   price, t1, price2, t2 }` a line (times in seconds), and the same with `kind: 'fib'` a Fib, from where the move
 *   began; `{ symbol, kind: 'note', price, t1, text }` a note.
 * - `{ id, price }` moves a level or a note; `{ id, price, price2, t1, t2 }` moves any part of the others.
 * - `{ id, remove: true }` removes.
 * Answers with the market's marks.
 */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  if (!writes(wallet)) return fail('That’s a lot of marks for one hour. Try again in a while.', 429)
  const b = (await req.json().catch(() => ({}))) as { symbol?: unknown; kind?: unknown; price?: unknown; price2?: unknown; t1?: unknown; t2?: unknown; text?: unknown; id?: unknown; remove?: unknown }
  const price = num(b.price) ?? NaN
  try {
    if (typeof b.id === 'number' && Number.isInteger(b.id)) {
      const symbol = symbolOf(b.symbol)
      if (b.remove === true) {
        removeMark(wallet, b.id)
        styleNews(wallet)
        return json({ marks: symbol ? marksOf(wallet, symbol) : [] })
      }
      const geo = { price: num(b.price), price2: num(b.price2), t1: num(b.t1), t2: num(b.t2) }
      const m = moveMark(wallet, b.id, geo.price2 == null && geo.t1 == null && geo.t2 == null ? price : geo)
      styleNews(wallet)
      return json({ mark: m, marks: marksOf(wallet, m.symbol) })
    }
    const symbol = symbolOf(b.symbol)
    if (!symbol) return fail('Which market?')
    if (b.kind != null && !kindOf(b.kind)) return fail('A mark is a level, a zone, a line, a Fib or a note.')
    const m = addMark(wallet, symbol, { kind: kindOf(b.kind) ?? 'level', price, price2: num(b.price2), t1: num(b.t1), t2: num(b.t2), text: typeof b.text === 'string' ? b.text : null })
    styleNews(wallet)
    return json({ mark: m, marks: marksOf(wallet, symbol) })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'That mark didn’t save. Try again.')
  }
}

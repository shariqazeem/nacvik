import type { NextRequest } from 'next/server'
import { fail, json, perHour, signedIn } from '@/lib/api'
import { addMark, bringMark, MARK_KINDS, markOf, marksOf, moveMark, removeMark, styleNews, type Mark, type MarkKind } from '@/lib/agent/marks'
import { concerns, drawn, priceNow, ringing } from '@/lib/alerts'
import { db } from '@/lib/db'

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
 * - `{ id, remove: true }` removes; the first form with `back: true` is an undo of that, and with `along: true` one that a
 *   browser kept until a wallet connected there.
 * A price alert on it goes along, ends with it, or stands again, in the same step (lib/alerts.ts). Answers with the
 * market's marks, the alerts on them, and what there is to say about those.
 */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  if (!writes(wallet)) return fail('That’s a lot of marks for one hour. Try again in a while.', 429)
  const b = (await req.json().catch(() => ({}))) as { symbol?: unknown; kind?: unknown; price?: unknown; price2?: unknown; t1?: unknown; t2?: unknown; text?: unknown; id?: unknown; remove?: unknown; back?: unknown; along?: unknown }
  const price = num(b.price) ?? NaN
  const answer = (symbol: string, mark?: Mark, said?: string | null) => json({ ...(mark ? { mark } : {}), marks: marksOf(wallet, symbol), alerts: ringing(wallet, symbol), ...(said ? { said } : {}) })
  // Read for an alert alone, and the chart doesn't wait long for it: without it the engine finds out which side it waits on.
  const spot = async (symbol: string, was: Mark | null, is: Mark | null) => (concerns(wallet, symbol, was, is) ? ((await priceNow(symbol, 2_000))?.price ?? null) : null)
  try {
    if (typeof b.id === 'number' && Number.isInteger(b.id)) {
      const id = b.id
      const was = markOf(wallet, id)
      if (b.remove === true) {
        const symbol = was?.symbol ?? symbolOf(b.symbol)
        if (was)
          db()
            .transaction(() => {
              removeMark(wallet, id)
              drawn(wallet, was.symbol, was, null, null, marksOf(wallet, was.symbol))
            })
            .immediate()
        styleNews(wallet)
        return symbol ? answer(symbol) : json({ marks: [] })
      }
      const geo = { price: num(b.price), price2: num(b.price2), t1: num(b.t1), t2: num(b.t2) }
      const at = was && (await spot(was.symbol, was, null))
      const [m, said] = db()
        .transaction(() => {
          const m = moveMark(wallet, id, geo.price2 == null && geo.t1 == null && geo.t2 == null ? price : geo)
          return [m, was ? drawn(wallet, m.symbol, was, m, at) : null] as const
        })
        .immediate()
      styleNews(wallet)
      return answer(m.symbol, m, said)
    }
    const symbol = symbolOf(b.symbol)
    if (!symbol) return fail('Which market?')
    if (b.kind != null && !kindOf(b.kind)) return fail('A mark is a level, a zone, a line, a Fib or a note.')
    const m = (b.along === true ? bringMark : addMark)(wallet, symbol, { kind: kindOf(b.kind) ?? 'level', price, price2: num(b.price2), t1: num(b.t1), t2: num(b.t2), text: typeof b.text === 'string' ? b.text : null })
    const at = b.back === true ? await spot(symbol, null, m) : null
    // Taken away again while the price was read: then its alert stays over too.
    const said =
      b.back === true
        ? db()
            .transaction(() => (markOf(wallet, m.id) ? drawn(wallet, symbol, null, m, at) : null))
            .immediate()
        : null
    styleNews(wallet)
    return answer(symbol, m, said)
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'That mark didn’t save. Try again.')
  }
}

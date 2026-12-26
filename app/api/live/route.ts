import type { NextRequest } from 'next/server'
import { clientIp, fail } from '@/lib/api'
import { hearChart } from '@/lib/markets/charts'
import { pacCandlesNow, pacMarkets } from '@/lib/markets/pacifica'
import { DEEP, MARKET_ID } from '@/lib/markets/served'
import { TFS, type Candle, type Tf } from '@/lib/markets/types'

export const dynamic = 'force-dynamic'

/** So many at once, from one address (a whole room can be behind one) and from all of them. */
const EACH = 60
const MOST = 2_000
const open = new Map<string, number>()
let all = 0
/** A chart that's being watched is looked at this often, so it stays kept, and its connection never falls silent. */
const LOOK_MS = 25_000

/**
 * A chart as it moves: its newest candle, about once a second, for as long as the page has it open. The close is the price.
 * The page asks for the candles themselves at /api/candles, and goes back to asking when nothing comes here.
 */
export async function GET(req: NextRequest) {
  const id = req.nextUrl.searchParams.get('id') ?? ''
  const tf = (req.nextUrl.searchParams.get('tf') ?? '1h') as Tf
  if (!TFS.includes(tf)) return fail('Unknown timeframe.')
  const symbol = id.slice(4)
  if (!id.startsWith('pac-') || !MARKET_ID.test(id)) return fail('No such market.', 404)
  if (!(await pacMarkets().then(list => list.some(m => m.symbol === symbol), () => true))) return fail('No such market.', 404)
  const ip = clientIp(req)
  if (all >= MOST || (open.get(ip) ?? 0) >= EACH) return fail('Too many charts are open at once.', 429)

  const text = new TextEncoder()
  let stop = () => {}
  const body = new ReadableStream<Uint8Array>({
    start(out) {
      all++
      open.set(ip, (open.get(ip) ?? 0) + 1)
      const say = (s: string) => {
        try {
          out.enqueue(text.encode(s))
        } catch {
          stop()
        }
      }
      // To somebody whose connection can't keep up, only what's newest.
      const candle = (c: Candle) => (out.desiredSize ?? 1) > -40 && say(`data: ${JSON.stringify([c.ts, c.o, c.h, c.l, c.c, c.v])}\n\n`)
      const hears = hearChart(symbol, tf, candle)
      const look = () => pacCandlesNow(symbol, tf, DEEP)?.at(-1)
      const again = setInterval(() => {
        look()
        say(':\n\n')
      }, LOOK_MS)
      stop = () => {
        stop = () => {}
        hears()
        clearInterval(again)
        all--
        const left = (open.get(ip) ?? 1) - 1
        left > 0 ? open.set(ip, left) : open.delete(ip)
        try {
          out.close()
        } catch {}
      }
      req.signal.addEventListener('abort', () => stop())
      say('retry: 2000\n\n')
      const now = look()
      if (now) candle(now)
    },
    cancel: () => stop(),
  })
  return new Response(body, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' } })
}

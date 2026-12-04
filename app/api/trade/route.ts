import type { NextRequest } from 'next/server'
import { fail, json, signedIn } from '@/lib/api'
import { readMarket, tradeContext } from '@/lib/agent/read'
import { afterClose } from '@/lib/agent/trader'
import { getMarket, livePrice, pricesFor } from '@/lib/markets/universe'
import { TradeError, closePosition, equityOf, lastClosed, mergeContext, openPosition, positionById, positionsOf, setStops } from '@/lib/practice/book'
import type { Side } from '@/lib/practice/math'
import { now } from '@/lib/db'
import { cleanDraft, type RawDraft } from '@/lib/practice/draft'

export const dynamic = 'force-dynamic'

type Body = {
  action?: 'open' | 'close' | 'stops'
  market?: string
  side?: Side
  margin?: number
  leverage?: number
  stop?: number | null
  target?: number | null
  id?: number
  /** What happened while you wrote the trade: words you changed, advice you took or kept, your reason. */
  draft?: RawDraft
}

const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null)

/** The old practice orders (open, close, move the stops): closed to new use, kept only for tests (NACVIK_PRACTICE=1). */
export async function POST(req: NextRequest) {
  // Practice money is gone: you trade real USDC on Pacifica (/api/real). Older practice trades stay as they were.
  if (process.env.NACVIK_PRACTICE !== '1') return fail('Nacvik trades real USDC on Pacifica now. Connect your Solana wallet, add USDC and trade from the desk.', 410)
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const b = (await req.json().catch(() => ({}))) as Body
  try {
    if (b.action === 'open') {
      if (b.side !== 'long' && b.side !== 'short') return fail('Pick long or short.')
      const market = b.market ? await getMarket(b.market) : null
      if (!market) return fail('No such market.')
      const mark = await livePrice(market.id)
      if (!mark) return fail('No live price for this market right now. Try again in a moment.', 503)
      const open = positionsOf(wallet, 'you', 'open')
      const prices = await pricesFor(open.map(p => p.market_id))
      const { equity } = equityOf(wallet, 'you', prices)
      const read = await readMarket(market.id, mark)
      const side = b.side
      const leverage = Math.round(num(b.leverage) ?? 1)
      const margin = num(b.margin) ?? 0
      const stop = num(b.stop)
      const target = num(b.target)
      const prev = lastClosed(wallet, 'you')
      const p = await openPosition({
        wallet,
        who: 'you',
        market,
        side,
        margin,
        leverage,
        stop,
        target,
        mark,
        equity,
        context: (entry, eq) => {
          const draft = cleanDraft(b.draft)
          return { ...tradeContext(read, { side, leverage, margin, equity: eq, entry, stop, target }, prev, now()), ...(draft ? { draft: { edits: draft.edits, nudges: draft.nudges }, because: draft.because } : {}) }
        },
      })
      return json({ position: p })
    }
    if (b.action === 'close' || b.action === 'stops') {
      const p = b.id != null ? positionById(Number(b.id)) : undefined
      if (!p || p.wallet !== wallet || p.who !== 'you') return fail('No such position.', 404)
      if (b.action === 'stops') return json({ position: setStops(p, num(b.stop), num(b.target)) })
      if (p.status !== 'open') return fail('That position is already closed.')
      const mark = await livePrice(p.market_id)
      if (!mark) return fail('No live price right now. Try again in a moment.', 503)
      const closed = closePosition(p, mark, 'manual')
      // Closing a winner by hand before its take profit is something the agent learns from.
      if ((closed.pnl ?? 0) > 0 && p.target != null) mergeContext(p.id, { earlyWin: true })
      afterClose(positionById(p.id) ?? closed)
      return json({ position: positionById(p.id) })
    }
    return fail('Unknown action.')
  } catch (e) {
    if (e instanceof TradeError) return fail(e.message)
    throw e
  }
}

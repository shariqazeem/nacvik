import type { NextRequest } from 'next/server'
import { clientIp, fail, json, perHour } from '@/lib/api'
import { aroundOf } from '@/lib/agent/around'
import { ClaudeBudgetError, claudeOn } from '@/lib/agent/claude'
import { TooManyError, tryLessons, tryReading, tryRun, tryWords } from '@/lib/agent/tryout'
import type { PastRun } from '@/lib/agent/backtest'
import { strangersTry, wordsOpen } from '@/lib/open'

export const dynamic = 'force-dynamic'

/** Each read is a call to Claude: so many an hour from one address, and none for words read before that day. How many in all is counted where it's asked (lib/agent/budget.ts). */
const readsFrom = perHour(8)
/** With or without one: each try is held for half an hour, and there's room for so many (lib/agent/tryout.ts). */
const asksFrom = perHour(60)
const runsFrom = perHour(30)

const short = ({ trades, wins, pnl, days, markets, from, to, worstDay, curve, marginUsd, leverage, open, held, times, list }: PastRun) => ({ trades, wins, pnl, days, markets, from, to, worstDay, curve, marginUsd, leverage, open, held, times, list: list.slice(0, 200) })

/**
 * Trying it with no wallet (lib/agent/tryout.ts), as far as this server lets strangers (lib/open.ts). Nothing is stored.
 * - { words, chart, ahead }: reads them, by the chart you have open and your own clock. `tried` is every rule an agent would trade by; `ask` is the one thing to add.
 * - { run: id }: what that did on the last 30 days, after fees, with its trades, newest first, each as it went; `reading`
 *   while it needs prices from further back first.
 * - { answers, market }: the same for what your practice trades say (lib/course/first.ts), on the market you traded.
 */
export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => null)) as { words?: unknown; chart?: unknown; ahead?: unknown; run?: unknown; answers?: unknown; market?: unknown } | null
  if (!(b?.answers ? strangersTry() : wordsOpen())) return fail('Connect a wallet to try your strategy.', 403)
  const enough = () => fail('That’s a lot of strategies for one hour. Try again in a while, or connect a wallet.', 429)
  try {
    if (typeof b?.words === 'string') {
      if (!claudeOn()) return fail('It can’t read words just now. Try again later.', 503)
      if (!asksFrom(clientIp(req))) return enough()
      const r = await tryWords(b.words, aroundOf(b), () => readsFrom(clientIp(req)))
      return json('ask' in r ? r : { tried: r })
    }
    if (typeof b?.run === 'string') {
      if (tryReading(b.run)) return json({ run: null, reading: true })
      if (!runsFrom(clientIp(req))) return fail('That’s a lot of tests for one hour. Try again in a while.', 429)
      const run = await tryRun(b.run)
      return json({ run: run && short(run) })
    }
    if (b?.answers && typeof b.answers === 'object') {
      if (!runsFrom(clientIp(req))) return fail('That’s a lot of tests for one hour. Try again in a while.', 429)
      const run = await tryLessons(b.answers, b.market)
      return json({ run: run && short(run) })
    }
    return fail('Say how you trade, in your own words.')
  } catch (e) {
    if (e instanceof TooManyError) return enough()
    if (e instanceof ClaudeBudgetError) return fail(e.why === 'hour' ? 'A lot of strategies came in this hour. Try again in a while, or connect a wallet.' : 'It has read all it can for visitors today. Connect a wallet, or try again after 00:00 UTC.', 429)
    // Ours are plain sentences; anything from the network or Claude's side is not shown.
    const ours = e instanceof Error && e.constructor === Error && e.message.length < 160
    if (!ours) console.error('try', e instanceof Error ? e.message : e)
    return fail(ours ? (e as Error).message : 'It couldn’t read that just now. Try again.', ours ? 400 : 502)
  }
}

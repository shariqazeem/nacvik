import type { NextRequest } from 'next/server'
import { clientIp, fail, json, perHour, signedIn } from '@/lib/api'
import { aroundOf } from '@/lib/agent/around'
import { ClaudeBudgetError, claudeOn } from '@/lib/agent/claude'
import type { PastRun } from '@/lib/agent/backtest'
import { setupBy } from '@/lib/agent/setups'
import { draftReading, giveSetup, giveStrategy, keepStrategy, readStrategy, shownRules, testDraft, testOther } from '@/lib/agent/teach'
import { claimTry } from '@/lib/agent/tryout'
import { taughtOf, type Taught } from '@/lib/agent/taught'
import { isGuest } from '@/lib/session'

export const dynamic = 'force-dynamic'

/** Each read is a call to Claude: so many an hour for a wallet, and for an address however many wallets it signs in with. */
const reads = perHour(15)
const readsFrom = perHour(40)
/** A test is ours alone: past prices already kept, run on this server. */
const tests = perHour(60)

/** What a test sends: its totals, its curve, and its newest trades. */
const short = ({ trades, wins, pnl, days, markets, from, to, worstDay, curve, marginUsd, leverage, open, held, list }: PastRun) => ({ trades, wins, pnl, days, markets, from, to, worstDay, curve, marginUsd, leverage, open, held, list: list.slice(0, 200) })

/** What the screen shows of one: your words, and every rule it trades by, with the rules you already made laid over them. */
const shown = (wallet: string, t: Taught) => ({ id: t.id, words: t.words, headline: t.strategy.headline ?? '', rules: shownRules(wallet, t), leftOut: t.leftOut, at: t.at, keep: t.keep })

/** The strategy you last gave your agent in words, or null. */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const t = taughtOf(wallet)
  return json({ taught: t ? shown(wallet, t) : null })
}

/**
 * Giving your agent a strategy in your own words (lib/agent/teach.ts).
 * - { words, chart, ahead }: reads them, by the chart you have open and your own clock. `draft` is every rule it would trade by; `ask` is the one thing to add.
 * - { claim: id }: what you tried before you connected (app/api/try) becomes your draft.
 * - { test: id }: what that draft did on the last 30 days, after fees; `reading` while it needs prices from further back first.
 * - { test: 'trades' | 'theirs' }: the same for the strategy from your trades, or the one passed on to you, while it trades by another.
 * - { give: id }: it trades by it from now, practice first.
 * - { setup: key }: one of the setups it comes with, given the same way. Nothing has to be read.
 * - { keep: 'given' | 'trades' }: your words, or the strategy from your trades.
 */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet || isGuest(wallet)) return fail('Connect your Solana wallet to give your agent a strategy.', 401)
  const b = (await req.json().catch(() => null)) as { words?: unknown; chart?: unknown; ahead?: unknown; claim?: unknown; test?: unknown; give?: unknown; setup?: unknown; keep?: unknown } | null
  try {
    if (typeof b?.words === 'string') {
      if (!claudeOn()) return fail('Your agent can’t read words just now. Try again later.', 503)
      if (!reads(wallet) || !readsFrom(clientIp(req))) return fail('That’s a lot of strategies for one hour. Try again in a while.', 429)
      const r = await readStrategy(wallet, b.words, aroundOf(b))
      return json('ask' in r ? r : { draft: shown(wallet, r.draft) })
    }
    if (typeof b?.claim === 'string') return json({ draft: shown(wallet, claimTry(wallet, b.claim)) })
    if (Number.isInteger(b?.test)) {
      if (draftReading(wallet, b!.test as number)) return json({ run: null, reading: true })
      if (!tests(wallet)) return fail('That’s a lot of tests for one hour. Try again in a while.', 429)
      const run = await testDraft(wallet, b!.test as number)
      return json({ run: run && short(run) })
    }
    if (b?.test === 'trades' || b?.test === 'theirs') {
      if (!tests(wallet)) return fail('That’s a lot of tests for one hour. Try again in a while.', 429)
      const r = await testOther(wallet, b.test)
      return json({ run: r?.run ? short(r.run) : null, says: r?.says ?? null })
    }
    if (b?.setup !== undefined) {
      const s = setupBy(b.setup)
      if (!s) return fail('There’s no setup by that name.')
      return json({ taught: shown(wallet, await giveSetup(wallet, s.key)) })
    }
    if (Number.isInteger(b?.give)) return json({ taught: shown(wallet, giveStrategy(wallet, b!.give as number)) })
    if (b?.keep === 'given' || b?.keep === 'trades') return json({ ok: true, said: keepStrategy(wallet, b.keep) })
    return fail('Say how you trade, in your own words.')
  } catch (e) {
    if (e instanceof ClaudeBudgetError) return fail(e.why === 'hour' ? 'A lot of strategies came in this hour. Try again in a while.' : 'Your agent has read all it can for today. Try again tomorrow.', 503)
    // Ours are plain sentences; anything from the network or Claude's side is not shown.
    const ours = e instanceof Error && e.constructor === Error && e.message.length < 160
    if (!ours) console.error('teach', e instanceof Error ? e.message : e)
    return fail(ours ? (e as Error).message : 'It couldn’t read that just now. Try again.', ours ? 400 : 502)
  }
}

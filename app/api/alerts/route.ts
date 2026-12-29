import type { NextRequest } from 'next/server'
import { concerns, dropAlert, drawn, isHere, newHere, priceNow, ringing, setAlert, takeAlerts, type Spot } from '@/lib/alerts'
import { marksOf } from '@/lib/agent/marks'
import { placeOf, standsOn } from '@/lib/alertplace'
import { clientIp, fail, json, perHour, signedIn } from '@/lib/api'
import { spotOf, spotsOf } from '@/lib/spots'
import { px } from '@/lib/client/format'
import { db } from '@/lib/db'
import { alertUrl, pushCount, pushKey, subscribe, walletOfEndpoint, type PushSubscriptionInput } from '@/lib/push/notify'

export const dynamic = 'force-dynamic'

const sets = perHour(300)
/** By where the request comes from, with a wallet and without one: many people can share an address, and anybody can make a wallet. */
const setsFrom = perHour(600)
const setsHere = perHour(120)
const changes = perHour(1_200)
const SYMBOL = /^[A-Za-z0-9]{1,16}$/

const symbolOf = (v: unknown): string | null => (typeof v === 'string' && SYMBOL.test(v.trim()) ? v.trim() : null)
/** So many changes in one request: every line a browser can keep, taken away and brought back. */
const MOST = 1_000
type Change = { symbol: string; was: Spot | null; is: Spot | null; off: boolean }
const changesOf = (v: unknown): Change[] =>
  (Array.isArray(v) ? v.slice(0, MOST) : []).flatMap(c => {
    const symbol = symbolOf(c?.symbol)
    const [was, is] = [spotOf(c?.was), spotOf(c?.is)]
    return symbol && (was || is) ? [{ symbol, was, is, off: c.off === true }] : []
  })

/** Your price alerts on one market: `?symbol=SOL`. Signed in; a browser without a wallet asks with its own address (POST). */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Sign in first.', 401)
  const symbol = symbolOf(req.nextUrl.searchParams.get('symbol'))
  if (!symbol) return fail('Which market?')
  return json({ alerts: ringing(wallet, symbol) })
}

/**
 * - { action: 'set', symbol, mark, subscription } sets one on a mark: { kind: 'level', price }, or a zone or a line as it's
 *   drawn. The subscription is this browser's, so it can ring here; without it, it rings on your browsers that already get notices.
 * - { action: 'off', symbol, mark } takes it back.
 * - For a browser without a wallet, which keeps its marks itself (an account's go through app/api/marks, and nothing here
 *   moves them): { action: 'drawn', symbol, changes: [{ symbol, was, is }] } says what became of its marks, in the order it
 *   happened (with `off`, that you took back the alert on `was`), and { action: 'list' } asks for all of its alerts, on every market, to hold them against its own lines.
 * Without a session, `endpoint` (or the subscription's own) says whose they are: only that browser knows it. One that gets a
 * wallet's notices has no alerts of its own. Answers with what stands on that market, and with what there is to say about it.
 */
export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => ({}))) as { action?: unknown; symbol?: unknown; mark?: unknown; changes?: unknown; lines?: unknown; subscription?: PushSubscriptionInput; endpoint?: unknown }
  const endpoint = typeof b.endpoint === 'string' && b.endpoint ? b.endpoint : typeof b.subscription?.endpoint === 'string' ? b.subscription.endpoint : null
  const wallet = signedIn(req)
  const known = wallet ? null : walletOfEndpoint(endpoint)
  const owner = wallet ?? (isHere(known) ? known : null)
  if (b.action === 'list') return json({ alerts: ringing(owner) })
  const symbol = symbolOf(b.symbol)
  if (!symbol) return fail('Which market?')
  const now = (said: string | null = null) => json({ alerts: ringing(owner, symbol), ...(said ? { said } : {}) })
  try {
    const ip = clientIp(req)
    if (!(b.action !== 'set' ? changes(wallet ?? ip) : wallet ? sets(wallet) && setsFrom(ip) : setsHere(ip))) return fail('That’s a lot of alerts for one hour. Try again in a while.', 429)
    if (b.action === 'off') {
      // A page that still thinks you're connected: said as done, it would go on ringing.
      if (!owner && !endpoint) return fail('Your wallet isn’t connected any more. Connect it again, then cancel the alert.', 401)
      const mark = spotOf(b.mark)
      if (owner && mark) dropAlert(owner, symbol, mark)
      return now()
    }
    if (b.action === 'drawn') {
      const its = wallet || !owner ? [] : changesOf(b.changes)
      // Only for one that's moved or comes back, price is worth reading.
      const markets = [...new Set(its.filter(c => c.is && concerns(owner!, c.symbol, c.was, c.is)).map(c => c.symbol))]
      const prices = new Map(await Promise.all(markets.map(async m => [m, (await priceNow(m, 2_000))?.price ?? null] as const)))
      // All of them in one step, in the order it happened: a line moved twice is never left where it was in between.
      const said = db().transaction(() => its.map(c => (c.off ? (c.was && dropAlert(owner!, c.symbol, c.was), null) : drawn(owner!, c.symbol, c.was, c.is, prices.get(c.symbol) ?? null))).filter(Boolean)).immediate()
      return now(said.at(-1))
    }
    if (b.action !== 'set') return fail('Set an alert, or take it back.')

    const mark = spotOf(b.mark)
    if (!mark) return fail('An alert needs a price.')
    // Your session ran out, and your agent's notices still come here: an alert set now would be your wallet's, on a line it doesn't have.
    if (known && !owner) return fail('This browser’s notifications belong to your wallet. Connect it again, then set the alert.', 401)
    const at = await priceNow(symbol)
    if (!at) return fail(`No price for ${symbol} right now. Try again in a moment.`, 503)
    if (!pushKey()) return fail('Alerts aren’t set up on this server yet.', 503)
    if (!b.subscription && !(owner && pushCount(owner))) return fail('Turn notifications on first, so it can reach you.')
    const place = placeOf(mark, at.price)
    if (!place) return fail(mark.kind === 'zone' ? `${at.symbol} is in that zone right now.` : 'An alert stands on a level, a zone or a line.')
    let whose = owner ?? newHere()
    // In one step: an alert is never there without its line, nor without a browser that rings, nor a browser without its alert.
    db()
      .transaction(() => {
        // Whose this browser is may have changed while the price was read: a wallet connected in it, or another tab asked first.
        const by = wallet ? null : walletOfEndpoint(endpoint)
        if (by && !isHere(by)) throw new Error('A wallet has just connected here. Set the alert once more.')
        if (by) whose = by
        // An account's lines are kept here: it may have been moved since you pressed, or by another device since your page read them.
        if (wallet && !marksOf(wallet, symbol).some(m => standsOn(place, m))) throw new Error('That one has been moved or removed meanwhile. Choose it again.')
        const a = setAlert(whose, at.symbol, place, at.price)
        if (!b.subscription) return
        const had = walletOfEndpoint(endpoint)
        const here = isHere(whose)
        // The first notice says it works, and names what it's for.
        subscribe(whose, b.subscription, null, {
          title: here ? 'Your alert is set' : 'Notifications are on',
          body: `You’ll hear when ${a.symbol} gets to ${a.kind === 'trend' ? 'your line' : px(a.price)}${here ? '' : ', when your agent asks or opens a trade, and when a stop or take profit fills'}.`,
          url: alertUrl(a.symbol, a.price),
        })
        // What this browser asked for before a wallet connected here.
        if (had) takeAlerts(had, whose, spotsOf(b.lines))
      })
      .immediate()
    return json({ alerts: ringing(whose, symbol) })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'That alert didn’t save. Try again.')
  }
}

import type { NextRequest } from 'next/server'
import { concerns, dropAlert, drawn, isHere, newHere, priceNow, ringing, setAlert, takeAlerts, type AlertPlace, type Spot } from '@/lib/alerts'
import { chartKey, chartParts, signalBy, type ChartSetup } from '@/lib/agent/chartsetup'
import { marksOf } from '@/lib/agent/marks'
import { CHART } from '@/lib/agent/own'
import { alertUrl, placeOf, standsOn, studyUrl } from '@/lib/alertplace'
import { clientIp, fail, json, perHour, signedIn } from '@/lib/api'
import { spotOf, spotsOf } from '@/lib/spots'
import { px } from '@/lib/client/format'
import { db } from '@/lib/db'
import { pushCount, pushKey, subscribe, walletOfEndpoint, type PushSubscriptionInput } from '@/lib/push/notify'
import { askSetup, dropSetup, keepSetups, setupsOn } from '@/lib/setupalerts'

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
type Change = { symbol: string; was: Spot | null; is: Spot | null; off: boolean } | { setup: string }
const changesOf = (v: unknown): Change[] =>
  (Array.isArray(v) ? v.slice(0, MOST) : []).flatMap((c): Change[] => {
    const setup = signalBy(c?.setup)
    if (setup) return [{ setup: chartKey(setup) }]
    const symbol = symbolOf(c?.symbol)
    const [was, is] = [spotOf(c?.was), spotOf(c?.is)]
    return symbol && (was || is) ? [{ symbol, was, is, off: c.off === true }] : []
  })

/** Everything you wait for, on every market: prices you drew, and signals of your indicators. */
const standing = (owner: string | null) => ({ alerts: ringing(owner), setups: setupsOn(owner) })
/** The same for a page you've just opened: you're still here, so your indicators go on for another thirty days. */
const seen = (owner: string | null) => (owner && keepSetups(owner), standing(owner))

/** Everything you wait for. Signed in; a browser without a wallet asks with its own address (POST). */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  return wallet ? json(seen(wallet)) : fail('Sign in first.', 401)
}

/**
 * - { action: 'set', symbol, mark, subscription } sets one on a mark: { kind: 'level', price }, or a zone or a line as it's
 *   drawn. The subscription is this browser's, so it can ring here; without it, it rings on your browsers that already get notices.
 *   { action: 'set', setup, subscription } sets one on an indicator's signal, by its key (lib/agent/chartsetup.ts).
 * - { action: 'off', symbol, mark } or { action: 'off', setup } takes it back.
 * - For a browser without a wallet, which keeps its marks itself (an account's go through app/api/marks, and nothing here
 *   moves them): { action: 'drawn', changes: [{ symbol, was, is }] } says what became of its marks, in the order it happened
 *   (with `off`, that you took back the alert on `was`; { setup }, the one on an indicator), and { action: 'list' } asks for
 *   all of its alerts, on every market, to hold them against its own lines. With a session only what's taken back counts:
 *   a page can say so before it knows that a wallet has connected in another tab.
 * Without a session, `endpoint` (or the subscription's own) says whose they are: only that browser knows it. One that gets a
 * wallet's notices has no alerts of its own. Answers with everything that stands, and with what there is to say about it.
 */
export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => ({}))) as { action?: unknown; symbol?: unknown; setup?: unknown; mark?: unknown; changes?: unknown; lines?: unknown; subscription?: PushSubscriptionInput; endpoint?: unknown }
  const endpoint = typeof b.endpoint === 'string' && b.endpoint ? b.endpoint : typeof b.subscription?.endpoint === 'string' ? b.subscription.endpoint : null
  const wallet = signedIn(req)
  const known = wallet ? null : walletOfEndpoint(endpoint)
  const owner = wallet ?? (isHere(known) ? known : null)
  if (b.action === 'list') return json(seen(owner))
  const setup = signalBy(b.setup)
  if (b.setup !== undefined && !setup) return fail('That indicator has no signal to wait for.')
  const now = (said: string | null = null) => json({ ...standing(owner), ...(said ? { said } : {}) })
  try {
    const ip = clientIp(req)
    if (!(b.action !== 'set' ? changes(wallet ?? ip) : wallet ? sets(wallet) && setsFrom(ip) : setsHere(ip))) return fail('That’s a lot of alerts for one hour. Try again in a while.', 429)
    if (b.action === 'drawn') {
      const its = owner ? changesOf(b.changes).filter(c => !wallet || 'setup' in c || c.off) : []
      // Only for one that's moved or comes back, price is worth reading.
      const markets = [...new Set(its.flatMap(c => ('is' in c && c.is && concerns(owner!, c.symbol, c.was, c.is) ? [c.symbol] : [])))]
      const prices = new Map(await Promise.all(markets.map(async m => [m, (await priceNow(m, 2_000))?.price ?? null] as const)))
      const one = (c: Change): string | null => {
        if ('setup' in c) return dropSetup(owner!, c.setup), null
        if (c.off) return c.was && dropAlert(owner!, c.symbol, c.was), null
        return drawn(owner!, c.symbol, c.was, c.is, prices.get(c.symbol) ?? null)
      }
      // All of them in one step, in the order it happened: a line moved twice is never left where it was in between.
      const said = db().transaction(() => its.map(one).filter(Boolean)).immediate()
      return now(said.at(-1))
    }
    const symbol = setup?.on ?? symbolOf(b.symbol)
    if (!symbol) return fail('Which market?')
    if (b.action === 'off') {
      // A page that still thinks you're connected: said as done, it would go on ringing.
      if (!owner && !endpoint) return fail('Your wallet isn’t connected any more. Connect it again, then cancel the alert.', 401)
      const mark = spotOf(b.mark)
      if (owner && setup) dropSetup(owner, chartKey(setup))
      else if (owner && mark) dropAlert(owner, symbol, mark)
      return now()
    }
    if (b.action !== 'set') return fail('Set an alert, or take it back.')

    const mark = setup ? null : spotOf(b.mark)
    if (!setup && !mark) return fail('An alert needs a price.')
    // Your session ran out, and your agent's notices still come here: an alert set now would be your wallet's, on a line it doesn't have.
    if (known && !owner) return fail('This browser’s notifications belong to your wallet. Connect it again, then set the alert.', 401)
    const at = await priceNow(symbol)
    if (!at) return fail(`No price for ${symbol} right now. Try again in a moment.`, 503)
    if (!pushKey()) return fail('Alerts aren’t set up on this server yet.', 503)
    if (!b.subscription && !(owner && pushCount(owner))) return fail('Turn notifications on first, so it can reach you.')
    const place = mark && placeOf(mark, at.price)
    if (mark && !place) return fail(mark.kind === 'zone' ? `${at.symbol} is in that zone right now.` : 'An alert stands on a level, a zone or a line.')
    let whose = owner ?? newHere()
    const too = () => (isHere(whose) ? '' : ', when your agent asks or opens a trade, and when a stop or take profit fills')
    /** What it's for, in the first notice, and where a tap on that leads. */
    const forSetup = (s: ChartSetup) => ({ body: `${s.on}, ${chartParts(s).name}, ${CHART[s.tf]}. You’ll hear every time it comes up${too()}.`, url: studyUrl(s.on, askSetup(whose, s).key) })
    const forPrice = (place: AlertPlace) => {
      // An account's lines are kept here: it may have been moved since you pressed, or by another device since your page read them.
      if (wallet && !marksOf(wallet, symbol).some(m => standsOn(place, m))) throw new Error('That one has been moved or removed meanwhile. Choose it again.')
      const a = setAlert(whose, at.symbol, place, at.price)
      return { body: `You’ll hear when ${a.symbol} gets to ${a.kind === 'trend' ? 'your line' : px(a.price)}${too()}.`, url: alertUrl(a.symbol, a.price) }
    }
    // In one step: an alert is never there without its line, nor without a browser that rings, nor a browser without its alert.
    db()
      .transaction(() => {
        // Whose this browser is may have changed while the price was read: a wallet connected in it, or another tab asked first.
        const by = wallet ? null : walletOfEndpoint(endpoint)
        if (by && !isHere(by)) throw new Error('A wallet has just connected here. Set the alert once more.')
        if (by) whose = by
        const its = setup ? forSetup({ ...setup, on: at.symbol }) : forPrice(place!)
        if (!b.subscription) return
        const had = walletOfEndpoint(endpoint)
        // The first notice says it works, and names what it's for.
        subscribe(whose, b.subscription, null, { title: isHere(whose) ? 'Your alert is set' : 'Notifications are on', ...its })
        // What this browser asked for before a wallet connected here.
        if (had) takeAlerts(had, whose, spotsOf(b.lines))
      })
      .immediate()
    return json(standing(whose))
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'That alert didn’t save. Try again.')
  }
}

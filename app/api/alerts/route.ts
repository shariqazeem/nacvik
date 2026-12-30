import type { NextRequest } from 'next/server'
import { concerns, dropAlert, drawn, isHere, keepAlerts, newHere, priceNow, ringing, setAlert, takeAlerts, type AlertPlace, type Spot } from '@/lib/alerts'
import { chartKey, chartParts, signalBy, type ChartSetup } from '@/lib/agent/chartsetup'
import { marksOf } from '@/lib/agent/marks'
import { onPairs } from '@/lib/agent/often'
import { CHART } from '@/lib/agent/own'
import { draftAgain, draftTyped, shownTaught } from '@/lib/agent/teach'
import { triedOf, tryAgain } from '@/lib/agent/tryout'
import { alertUrl, placeOf, standsOn, studyUrl, typedKey, wordsUrl, type TypedKey } from '@/lib/alertplace'
import { clientIp, fail, json, perHour, signedIn } from '@/lib/api'
import { spotOf, spotsOf } from '@/lib/spots'
import { px } from '@/lib/client/format'
import { db } from '@/lib/db'
import { pushCount, pushKey, subscribe, walletOfEndpoint, type PushSubscriptionInput } from '@/lib/push/notify'
import { askSetup, askTyped, dropSetup, followTyped, setupsOn, typedAlert } from '@/lib/setupalerts'
import { typedOf, type Typed } from '@/lib/typedalerts'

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
    const [setup, typed] = [signalBy(c?.setup), typedKey(c?.setup)]
    if (setup || typed) return [{ setup: typed ?? chartKey(setup!) }]
    const symbol = symbolOf(c?.symbol)
    const [was, is] = [spotOf(c?.was), spotOf(c?.is)]
    return symbol && (was || is) ? [{ symbol, was, is, off: c.off === true }] : []
  })

/** Everything you wait for, on every market: prices you drew, signals of your indicators, and strategies you typed. */
const standing = (owner: string | null) => ({ alerts: ringing(owner), setups: setupsOn(owner) })
/** The same for a page you've just opened: you're still here, so all of it goes on for another thirty days. `who`: also when your sign-in has run out, and a page can't show you any of it. */
const seen = (owner: string | null, who = owner) => (who && keepAlerts(who), standing(owner))

/** Everything you wait for. Signed in; a browser without a wallet asks with its own address (POST). */
export async function GET(req: NextRequest) {
  const wallet = signedIn(req)
  return wallet ? json(seen(wallet)) : fail('Sign in first.', 401)
}

/**
 * - { action: 'set', symbol, mark, subscription } sets one on a mark: { kind: 'level', price }, or a zone or a line as it's
 *   drawn. The subscription is this browser's, so it can ring here; without it, it rings on your browsers that already get notices.
 *   { action: 'set', setup, subscription } sets one on an indicator's signal, by its key (lib/agent/chartsetup.ts).
 *   { action: 'set', typed, subscription } sets one on a strategy you typed, by the number of your draft (app/api/agent/teach)
 *   or by what you were given for it without a wallet (app/api/try). `typed` in the answer is the key it goes by from then on.
 *   You never have two on the same words. With `instead`, the key of one on other words, that one is over in the same step.
 * - { action: 'follow', typed }: those words were read anew, and if there's an alert on them, it goes by this reading from then on.
 * - { action: 'off', symbol, mark } or { action: 'off', setup } takes it back.
 * - { action: 'open', setup } reads out a strategy you wait for: `draft` with a wallet, `tried` without one, as if you had just typed it.
 * - For a browser without a wallet, which keeps its marks itself (an account's go through app/api/marks, and nothing here
 *   moves them): { action: 'drawn', changes: [{ symbol, was, is }] } says what became of its marks, in the order it happened
 *   (with `off`, that you took back the alert on `was`; { setup }, the one on an indicator), and { action: 'list' } asks for
 *   all of its alerts, on every market, to hold them against its own lines. With a session only what's taken back counts:
 *   a page can say so before it knows that a wallet has connected in another tab.
 * Without a session, `endpoint` (or the subscription's own) says whose they are: only that browser knows it. One that gets a
 * wallet's notices has no alerts of its own. Answers with everything that stands, and with what there is to say about it.
 */
export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => ({}))) as { action?: unknown; symbol?: unknown; setup?: unknown; typed?: unknown; instead?: unknown; mark?: unknown; changes?: unknown; lines?: unknown; subscription?: PushSubscriptionInput; endpoint?: unknown }
  const endpoint = typeof b.endpoint === 'string' && b.endpoint ? b.endpoint : typeof b.subscription?.endpoint === 'string' ? b.subscription.endpoint : null
  const wallet = signedIn(req)
  const known = wallet ? null : walletOfEndpoint(endpoint)
  const owner = wallet ?? (isHere(known) ? known : null)
  if (b.action === 'list') return json(seen(owner, owner ?? known))
  const [setup, key] = [signalBy(b.setup), typedKey(b.setup)]
  if (b.setup !== undefined && !setup && !key) return fail('That indicator has no signal to wait for.')
  const now = (said: string | null = null) => json({ ...standing(owner), ...(said ? { said } : {}) })
  try {
    const ip = clientIp(req)
    if (!(b.action !== 'set' ? changes(wallet ?? ip) : wallet ? sets(wallet) && setsFrom(ip) : setsHere(ip))) return fail('That’s a lot of alerts for one hour. Try again in a while.', 429)
    if (b.action === 'open') {
      // Your own words, and nobody else's: only who waits for them gets to read them.
      const who = owner ?? known
      const its = key && who ? typedAlert(who, key) : null
      const x = its && typedOf(its.key)
      if (!x) return fail('That alert is over. Type your strategy again to set a new one.', 404)
      if (!owner) return fail('This alert is your wallet’s. Connect it, and your setup opens.', 401)
      if (!wallet) return json({ tried: tryAgain(x) })
      const draft = draftAgain(wallet, x)
      // You read it by your own rules as they are now, so that's what it waits for from here on.
      followTyped(wallet, draftTyped(wallet, draft.id))
      return json({ draft: shownTaught(wallet, draft) })
    }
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
    /** A strategy you typed. It has pairs of its own, and no price is needed to wait for it. */
    const words: Typed | null = b.typed === undefined ? null : wallet && Number.isInteger(b.typed) ? draftTyped(wallet, b.typed as number) : triedOf(String(b.typed))
    if (b.action === 'follow') {
      const a = owner && words ? followTyped(owner, words) : null
      return json({ ...standing(owner), ...(a ? { typed: a.key } : {}) })
    }
    const symbol = setup?.on ?? symbolOf(b.symbol)
    if (!symbol && !words && !key) return fail('Which market?')
    if (b.action === 'off') {
      // A page that still thinks you're connected: said as done, it would go on ringing.
      if (!owner && !endpoint) return fail('Your wallet isn’t connected any more. Connect it again, then cancel the alert.', 401)
      const mark = spotOf(b.mark)
      if (owner && (setup || key)) dropSetup(owner, key ?? chartKey(setup!))
      else if (owner && mark && symbol) dropAlert(owner, symbol, mark)
      return now()
    }
    if (b.action !== 'set') return fail('Set an alert, or take it back.')

    const mark = setup || words ? null : spotOf(b.mark)
    if (!setup && !words && !mark) return fail('An alert needs a price.')
    // Your session ran out, and your agent's notices still come here: an alert set now would be your wallet's, on a line it doesn't have.
    if (known && !owner) return fail('This browser’s notifications belong to your wallet. Connect it again, then set the alert.', 401)
    const at = words ? null : await priceNow(symbol!)
    if (!words && !at) return fail(`No price for ${symbol} right now. Try again in a moment.`, 503)
    if (!pushKey()) return fail('Alerts aren’t set up on this server yet.', 503)
    if (!b.subscription && !(owner && pushCount(owner))) return fail('Turn notifications on first, so it can reach you.')
    const place = mark && placeOf(mark, at!.price)
    if (mark && !place) return fail(mark.kind === 'zone' ? `${at!.symbol} is in that zone right now.` : 'An alert stands on a level, a zone or a line.')
    let whose = owner ?? newHere()
    /** The key a strategy you typed goes by from now on. */
    const by: { typed?: TypedKey } = {}
    const too = () => (isHere(whose) ? '' : ', when your agent asks or opens a trade, and when a stop or take profit fills')
    /** What it's for, in the first notice, and where a tap on that leads. */
    const forSetup = (s: ChartSetup) => ({ body: `${s.on}, ${chartParts(s).name}, ${CHART[s.tf]}. You’ll hear every time it comes up${too()}.`, url: studyUrl(s.on, askSetup(whose, s).key) })
    const instead = typedKey(b.instead)
    const forWords = (x: Typed) => {
      // First, so there's room for it among your ten.
      if (instead) dropSetup(whose, instead)
      const a = askTyped(whose, x)
      by.typed = a.key
      return { body: `You’ll hear every time your setup comes up ${onPairs(a.pairs)}${too()}.`, url: wordsUrl(a.key) }
    }
    const forPrice = (place: AlertPlace, { symbol, price }: { symbol: string; price: number }) => {
      // An account's lines are kept here: it may have been moved since you pressed, or by another device since your page read them.
      if (wallet && !marksOf(wallet, symbol).some(m => standsOn(place, m))) throw new Error('That one has been moved or removed meanwhile. Choose it again.')
      const a = setAlert(whose, symbol, place, price)
      return { body: `You’ll hear when ${a.symbol} gets to ${a.kind === 'trend' ? 'your line' : px(a.price)}${too()}.`, url: alertUrl(a.symbol, a.price) }
    }
    // In one step: an alert is never there without its line, nor without a browser that rings, nor a browser without its alert.
    db()
      .transaction(() => {
        // Whose this browser is may have changed while the price was read: a wallet connected in it, or another tab asked first.
        const now = wallet ? null : walletOfEndpoint(endpoint)
        if (now && !isHere(now)) throw new Error('A wallet has just connected here. Set the alert once more.')
        if (now) whose = now
        const its = words ? forWords(words) : setup ? forSetup({ ...setup, on: at!.symbol }) : forPrice(place!, at!)
        if (!b.subscription) return
        const had = walletOfEndpoint(endpoint)
        // The first notice says it works, and names what it's for.
        subscribe(whose, b.subscription, null, { title: isHere(whose) ? 'Your alert is set' : 'Notifications are on', ...its })
        // What this browser asked for before a wallet connected here.
        if (had) takeAlerts(had, whose, spotsOf(b.lines))
      })
      .immediate()
    return json({ ...standing(whose), ...by })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'That alert didn’t save. Try again.')
  }
}

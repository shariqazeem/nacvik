import crypto from 'node:crypto'
import { alertUrl, studyUrl, typedUrl, type TypedKey } from '@/lib/alertplace'
import { db, keeps, now } from '@/lib/db'
import { andList, px, usd } from '@/lib/client/format'
import { chartBy, type ChartKey } from '@/lib/agent/chartsetup'
import { CHART, type OwnTf } from '@/lib/agent/own'
import { money, signed } from '@/lib/agent/steps'

/**
 * Web push, the part the web app and the engine share: the browsers that said yes (one row each, per
 * wallet) and the outbox. Anything that should reach you writes a notice with notify(); the engine sends
 * them (lib/push/send.ts), paced, so the web app never talks to a push service. A notice has a key, so one
 * thing is never sent twice, and a deadline after which it isn't worth sending (an ask that has expired).
 * What sends one: your agent asks, your agent opens a trade on its own, a stop or take profit fills on one
 * of its trades (or Pacifica liquidates it), an order of yours that waited at a price fills or is taken back, and real
 * trading stops for the day. And, for whoever asked: your setup comes up, and your agent opens a practice trade on it, price
 * gets to a line you drew (lib/alerts.ts), or an indicator on your chart gives a signal (lib/setupalerts.ts). For those last
 * two no wallet is needed: "wallet" is then the random name a browser goes by.
 */

export type NoticeKind = 'ask' | 'fill' | 'close' | 'order' | 'stop' | 'hello' | 'ready' | 'setup' | 'alert'
export type Notice = {
  kind: NoticeKind
  /** Once only: a second notice with the same key is dropped. */
  key: string
  title: string
  body: string
  /** The page a tap opens. */
  url: string
  /** When it happened (Unix seconds). Default: now. */
  at?: number
  /** Not sent after this (Unix seconds). Default: an hour on. */
  until?: number
  /** A newer notice with the same tag replaces this one on the device. */
  tag?: string
  /** Only this browser (the hello after turning notifications on); default: every browser of the wallet. */
  endpoint?: string
}

const SCHEMA = 3
const g = globalThis as unknown as { __pushSchema?: number }

export function ensurePush() {
  if (g.__pushSchema === SCHEMA) return
  db().exec(`
    CREATE TABLE IF NOT EXISTS push_subs (
      endpoint TEXT PRIMARY KEY,
      wallet TEXT NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      at INTEGER NOT NULL,
      ok_at INTEGER,
      fails INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS push_subs_by_wallet ON push_subs (wallet);
    CREATE TABLE IF NOT EXISTS push_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      wallet TEXT NOT NULL,
      kind TEXT NOT NULL,
      key TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      url TEXT NOT NULL,
      tag TEXT,
      endpoint TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      tries INTEGER NOT NULL DEFAULT 0,
      at INTEGER NOT NULL,
      until INTEGER NOT NULL,
      sent_at INTEGER,
      UNIQUE (wallet, key)
    );
    CREATE INDEX IF NOT EXISTS push_outbox_by_status ON push_outbox (status, at);
    CREATE INDEX IF NOT EXISTS push_outbox_sent ON push_outbox (wallet, sent_at);
    CREATE INDEX IF NOT EXISTS push_outbox_says ON push_outbox (at) WHERE title != '';
    CREATE INDEX IF NOT EXISTS push_outbox_only ON push_outbox (endpoint) WHERE endpoint IS NOT NULL;
    CREATE TABLE IF NOT EXISTS push_practice (wallet TEXT PRIMARY KEY, at INTEGER NOT NULL);
  `)
  if (keeps()) g.__pushSchema = SCHEMA
}

// ---- the browsers that said yes ----

/** The public half of this server's push keys, for the browser's subscribe call; null when it can't send (no pair). */
export function pushKey(): string | null {
  if (!process.env.VAPID_PRIVATE_KEY) return null
  return process.env.VAPID_PUBLIC_KEY || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null
}

// Only the browsers' own push services: the engine posts to the endpoint, so nothing else is accepted.
const PUSH_HOSTS = /^(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com)$/
const B64URL = /^[A-Za-z0-9_-]+={0,2}$/
/** Browsers per wallet; past this the one seen longest ago goes. */
const MAX_BROWSERS = 10

export type PushSubscriptionInput = { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } | null } | null | undefined

function checked(sub: PushSubscriptionInput): { endpoint: string; p256dh: string; auth: string } {
  const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint : ''
  let url: URL | null = null
  try {
    url = new URL(endpoint)
  } catch {
    url = null
  }
  if (!url || url.protocol !== 'https:' || url.port || url.username || !PUSH_HOSTS.test(url.hostname) || endpoint.length > 1024) {
    throw new Error('This browser’s notifications aren’t supported here.')
  }
  const p256dh = sub?.keys?.p256dh
  const auth = sub?.keys?.auth
  const ok =
    typeof p256dh === 'string' &&
    typeof auth === 'string' &&
    B64URL.test(p256dh) &&
    B64URL.test(auth) &&
    Buffer.from(p256dh, 'base64url').length === 65 &&
    Buffer.from(auth, 'base64url').length >= 16
  if (!ok) throw new Error('Notifications didn’t turn on. Try again in a moment.')
  return { endpoint, p256dh: p256dh as string, auth: auth as string }
}

/**
 * This browser says yes, for this wallet. Telling it again is harmless (the screens do on every visit),
 * and a browser that signs in with another wallet moves to it. `replaces`: the subscription the browser
 * just swapped out (its service worker reports a new one). True when it's new for this wallet. `hello`: the first notice's
 * words, when it was turned on for one thing.
 */
export function subscribe(wallet: string, sub: PushSubscriptionInput, replaces?: string | null, hello?: { title: string; body: string; url: string }): { added: boolean } {
  ensurePush()
  const s = checked(sub)
  const d = db()
  const t = now()
  const had = d.prepare('SELECT wallet FROM push_subs WHERE endpoint = ?').get(s.endpoint) as { wallet: string } | undefined
  const swapped = Boolean(replaces && replaces !== s.endpoint && d.prepare('SELECT 1 FROM push_subs WHERE endpoint = ? AND wallet = ?').get(replaces, wallet))
  d.transaction(() => {
    if (replaces && replaces !== s.endpoint) {
      d.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(replaces)
      d.prepare("UPDATE push_outbox SET endpoint = ? WHERE endpoint = ? AND status IN ('pending', 'sending')").run(s.endpoint, replaces)
    }
    d.prepare(
      'INSERT INTO push_subs (endpoint, wallet, p256dh, auth, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET wallet = excluded.wallet, p256dh = excluded.p256dh, auth = excluded.auth, at = excluded.at, fails = 0',
    ).run(s.endpoint, wallet, s.p256dh, s.auth, t)
    d.prepare('DELETE FROM push_subs WHERE wallet = ? AND endpoint NOT IN (SELECT endpoint FROM push_subs WHERE wallet = ? ORDER BY at DESC LIMIT ?)').run(wallet, wallet, MAX_BROWSERS)
  })()
  const added = !swapped && (!had || had.wallet !== wallet)
  if (added) {
    notify(wallet, {
      kind: 'hello',
      key: `hello:${crypto.createHash('sha256').update(s.endpoint).digest('base64url').slice(0, 16)}:${t}`,
      endpoint: s.endpoint,
      title: hello?.title ?? 'Notifications are on',
      body:
        hello?.body ??
        (tellsPractice(wallet)
          ? 'You’ll hear when your setup comes up, when your agent asks, and when a stop or take profit fills.'
          : 'You’ll hear when your agent asks, when it opens a trade, when a stop or take profit fills, and if real trading stops for the day.'),
      url: hello?.url ?? '/agent',
      until: t + 600,
    })
  }
  return { added }
}

/** This browser says no more. Its address goes, also from the notices that were for it alone; one that's on its way right now loses it a few minutes later (forgetSaid). */
export function unsubscribe(endpoint: string) {
  ensurePush()
  if (typeof endpoint !== 'string' || !endpoint) return
  const d = db()
  d.transaction(() => {
    d.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(endpoint)
    d.prepare("UPDATE push_outbox SET endpoint = NULL, status = CASE status WHEN 'pending' THEN 'none' ELSE status END WHERE endpoint = ? AND status != 'sending'").run(endpoint)
  }).immediate()
}

/** Whose browser this is (for a service worker swapping its subscription, which has no session). */
export function walletOfEndpoint(endpoint: string | null | undefined): string | null {
  if (!endpoint) return null
  ensurePush()
  return (db().prepare('SELECT wallet FROM push_subs WHERE endpoint = ?').get(endpoint) as { wallet: string } | undefined)?.wallet ?? null
}

/** How many of your browsers get notifications. */
export function pushCount(wallet: string): number {
  ensurePush()
  return (db().prepare('SELECT COUNT(*) AS n FROM push_subs WHERE wallet = ?').get(wallet) as { n: number }).n
}

/** Whether you hear of its practice trades too. No money moves in them, so nobody does who hasn't asked. */
export function tellsPractice(wallet: string): boolean {
  ensurePush()
  return Boolean(db().prepare('SELECT 1 FROM push_practice WHERE wallet = ?').get(wallet))
}
export function tellPractice(wallet: string, on: boolean) {
  ensurePush()
  if (on) db().prepare('INSERT OR IGNORE INTO push_practice (wallet, at) VALUES (?, ?)').run(wallet, now())
  else db().prepare('DELETE FROM push_practice WHERE wallet = ?').run(wallet)
}

// ---- the outbox ----

/** Something to tell you. Only written when you have a browser that said yes; never throws. */
export function notify(wallet: string, n: Notice) {
  try {
    ensurePush()
    const d = db()
    if (!d.prepare('SELECT 1 FROM push_subs WHERE wallet = ? LIMIT 1').get(wallet)) return
    const t = now()
    d.prepare('INSERT OR IGNORE INTO push_outbox (wallet, kind, key, title, body, url, tag, endpoint, at, until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      wallet,
      n.kind,
      n.key,
      n.title.slice(0, 120),
      n.body.slice(0, 400),
      n.url,
      n.tag ?? null,
      n.endpoint ?? null,
      n.at ?? t,
      n.until ?? t + 3_600,
    )
  } catch (e) {
    console.error('notify', e instanceof Error ? e.message : e)
  }
}

/** So long after what it's about, a notice that's done with loses its words (seconds). */
const SAID_SEC = 600
/**
 * A notice that has gone out, or never will, keeps neither what it said nor which browser it was for. That there was one stays,
 * so nothing is said twice and the count of the day holds.
 */
export function forgetSaid(t = now()) {
  ensurePush()
  db().prepare("UPDATE push_outbox SET title = '', body = '', url = '', endpoint = NULL WHERE title != '' AND at < ? AND status NOT IN ('pending', 'sending')").run(t - SAID_SEC)
}

/** All notices of one alert on an indicator begin so, also one that a single browser of yours still has to get (./send.ts). */
const ofStudy = (id: number) => `study:${id}:`
/** You took that alert back: what it still had to say goes out no more. */
export function withdrawStudy(wallet: string, id: number) {
  ensurePush()
  db().prepare("UPDATE push_outbox SET status = 'stale' WHERE wallet = ? AND status = 'pending' AND substr(key, 1, ?) = ?").run(wallet, ofStudy(id).length, ofStudy(id))
}

// ---- the words ----

type Account = 'practice' | 'real'
const where = (a: Account) => (a === 'real' ? 'Real money' : 'Practice money')
const lev = (x: number) => `${Number(x.toFixed(1))}×`

/** Your agent asks first: it waits for your answer until the proposal expires. */
export function askNotice(o: { account: Account; id: number; symbol: string; side: string; marginUsd: number; leverage: number; worstUsd: number; expiresAt: number }): Notice {
  const mins = Math.max(1, Math.round((o.expiresAt - now()) / 60))
  return {
    kind: 'ask',
    key: `ask:${o.account}:${o.id}`,
    title: `Your agent asks: ${o.side} ${o.symbol}`,
    body: `${where(o.account)}: ${money(o.marginUsd)} at ${lev(o.leverage)}, −${usd(o.worstUsd)} at its stop. It waits ${mins} minute${mins === 1 ? '' : 's'} for your answer.`,
    url: '/agent',
    until: o.expiresAt,
    tag: `ask-${o.account}-${o.id}`,
  }
}

/** Your agent opened a trade on its own. */
export function fillNotice(o: { account: Account; id: number; symbol: string; side: string; marginUsd: number; leverage: number; fill: number | null; stop: number | null }): Notice {
  const parts = [`${where(o.account)}: ${money(o.marginUsd)} at ${lev(o.leverage)}`, o.fill != null ? `filled at ${px(o.fill)}` : null, o.stop != null ? `stop ${px(o.stop)}` : null].filter(Boolean)
  return {
    kind: 'fill',
    key: `fill:${o.account}:${o.id}`,
    title: `Your agent went ${o.side} ${o.symbol}`,
    body: `${parts.join(', ')}.`,
    url: '/agent',
    until: now() + 3_600,
    tag: `trade-${o.account}-${o.id}`,
  }
}

/** Your setup has come up, and your agent opened a practice trade on it. All of it is here, for whoever wants to take it too: a tap opens its chart. */
export function setupNotice(o: { id: number; name: string; symbol: string; side: string; entry: number; stop: number | null; target: number | null; why: string }): Notice {
  const lines = [o.stop != null ? `stop ${px(o.stop)}` : null, o.target != null ? `target ${px(o.target)}` : null].filter(Boolean).join(', ')
  return {
    kind: 'setup',
    key: `setup:${o.id}`,
    title: `${o.name}: ${o.side} ${o.symbol} at ${px(o.entry)}`,
    body: `${o.why}${lines ? ` ${lines[0].toUpperCase()}${lines.slice(1)}.` : ''} Your agent is in with practice money.`,
    url: `/trade?m=${encodeURIComponent(`pac-${o.symbol}`)}`,
    // Half an hour on, price is somewhere else.
    until: now() + 1_800,
    tag: `trade-practice-${o.id}`,
  }
}

/** A stop or take profit filled on one of your agent's trades, its own rule closed it (`left`: what came true), or it was liquidated. `trade`: the number its page goes by, to play it back. */
export function closeNotice(o: { account: Account; id: number; symbol: string; side: string; reason: 'stop' | 'target' | 'rule' | 'liquidated'; exit: number | null; pnl: number; at?: number; trade?: number | null; left?: string | null }): Notice {
  const what = o.reason === 'target' ? 'hit its take profit' : o.reason === 'stop' ? 'hit its stop' : o.reason === 'rule' ? 'closed by its rule' : 'was liquidated'
  const at = o.exit != null ? ` at ${px(o.exit)}` : ''
  return {
    kind: 'close',
    key: `close:${o.account}:${o.id}`,
    title: `Your agent’s ${o.symbol} ${o.side} ${what}`,
    body: `${where(o.account)}: closed${at}, ${signed(o.pnl)} after fees.${o.left ? ` ${o.left[0].toUpperCase()}${o.left.slice(1)}.` : ''}`,
    // Without its number: the list it's in.
    url: o.trade != null ? `/agent/trades/${o.account === 'real' ? 'r' : 'p'}${o.trade}` : o.account === 'real' ? '/agent/trades?of=real' : '/agent/trades',
    // A close found long after it happened (the engine was down) isn't news anymore.
    until: (o.at ?? now()) + 6 * 3_600,
    tag: `trade-${o.account}-${o.id}`,
  }
}

/** Your agent says it's ready: its practice beat luck. Unlocking it is yours, on the Agent page. */
export function readyNotice(o: { at: number; n: number; odds: string }): Notice {
  return {
    kind: 'ready',
    key: `ready:${o.at}`,
    title: 'Your agent says it’s ready',
    body: `It practised your strategy ${o.n} times, and luck alone gets that far ${o.odds}. See why, then unlock it if you want.`,
    url: '/agent',
    until: o.at + 86_400,
    tag: 'agent-ready',
  }
}

/** Its live test ended on its own: its trades, its week or its −$2 (lib/live/livetest.ts). */
export function testNotice(o: { id: number; text: string }): Notice {
  return { kind: 'stop', key: `test:${o.id}`, title: 'Your agent’s live test is over', body: o.text.replace(/^My live test is over: (.)/, (_, c: string) => c.toUpperCase()), url: '/agent/test', until: now() + 86_400, tag: 'live-test' }
}

/**
 * An order of yours that waited at a price: it filled, or it was taken back by anything but you (lib/live/atprice.ts has the
 * words). `bare`: what filled has no stop yet. `after`: what became of it after all, when you had been told something else.
 */
export function orderNotice(o: { id: number; symbol: string; title: string; body: string; bare?: boolean; after?: boolean }): Notice {
  return {
    kind: o.bare ? 'stop' : 'order',
    key: `at-price:${o.id}${o.bare ? ':stop' : o.after ? ':after' : ''}`,
    title: o.title,
    body: o.body,
    url: `/trade?m=${encodeURIComponent(`pac-${o.symbol}`)}`,
    until: now() + 6 * 3_600,
    tag: `at-price-${o.id}`,
  }
}

const ago = (sec: number) => {
  const m = Math.round(sec / 60)
  const h = Math.round(sec / 3_600)
  return m < 1 ? 'less than a minute' : m < 60 ? `${m} minute${m === 1 ? '' : 's'}` : h < 48 ? `${h} hour${h === 1 ? '' : 's'}` : `${Math.round(sec / 86_400)} days`
}
/** Price got to a level, a zone or a line of yours that you asked about (lib/alerts.ts). What happened, and nothing about what to do. */
export function alertNotice(o: { id: number; symbol: string; kind: 'level' | 'zone' | 'trend'; price: number; was: number; asked: number; met: number; told: number }): Notice {
  return {
    kind: 'alert',
    key: `alert:${o.id}`,
    title: `${o.symbol} got to your ${o.kind === 'trend' ? 'line' : o.kind} at ${px(o.price)}`,
    body: `It was at ${px(o.was)} when you asked, ${ago(o.met - o.asked)} before.`,
    url: alertUrl(o.symbol, o.price),
    // A phone that was off gets it up to a day later, and says how long ago that was (public/sw.js).
    at: o.met,
    until: o.told + 86_400,
    tag: `alert-${o.id}`,
  }
}

/** What you wait for from an indicator on your chart has come up (lib/setupalerts.ts): what happened, on which candles and at what price, and nothing about what to do. */
export function studyNotice(o: { id: number; key: ChartKey; title: string; tf: OwnTf; price: number; at: number; until: number }): Notice {
  return {
    kind: 'alert',
    key: `${ofStudy(o.id)}${o.at}`,
    title: o.title,
    body: `On ${CHART[o.tf]}, at ${px(o.price)}.`,
    url: studyUrl(chartBy(o.key)!.on, o.key),
    at: o.at,
    until: o.until,
    // The newest one takes the place of the one before.
    tag: `study-${o.id}`,
  }
}

/**
 * A strategy you typed came up, on one of its pairs or on several at once. What it says is what your own rules say: where
 * they go in, and the lines they go in with.
 */
export function typedNotice(o: { id: number; key: TypedKey; at: number; until: number; came: { on: string; side: 'long' | 'short'; price: number; stop: number; target: number | null; why: string }[] }): Notice {
  const [c, ...more] = o.came
  const pairs = o.came.map(x => x.on)
  return {
    kind: 'alert',
    key: `${ofStudy(o.id)}${o.at}:${pairs.join(',')}`,
    title: `Your setup came up on ${andList(pairs)}`,
    body: more.length
      ? `By your rules: ${andList(o.came.map(x => `${x.on} ${x.side} at ${px(x.price)}`))}.`
      : `By your rules: ${c.side} at ${px(c.price)}, stop ${px(c.stop)}${c.target != null ? `, take profit ${px(c.target)}` : ''}. ${c.why}`,
    url: typedUrl(c.on, o.key),
    at: o.at,
    until: o.until,
    // It takes the place of the one before on the same pairs, never of another pair's.
    tag: `study-${o.id}-${pairs.join('-')}`,
  }
}

/** You haven't been here for as long as your alerts last without you: a day before they end, so none goes quiet unnoticed. */
export function endingNotice(o: { n: number; until: number; at: number }): Notice {
  const many = o.n > 1
  return {
    kind: 'alert',
    key: `ends:${o.until}`,
    // Not "tomorrow": a phone that was off gets it later, until the first of them ends.
    title: many ? 'Your alerts end within a day' : 'Your alert ends within a day',
    body: `You haven’t been here for a while. Open Nacvik, and ${many ? 'they stay' : 'it stays'} on for another 30 days.`,
    url: '/trade',
    at: o.at,
    until: o.until,
    tag: 'alerts-end',
  }
}

/** Real trading stopped for the day at your day stop. */
export function stopNotice(o: { day: number; lossUsd: number; limitUsd: number }): Notice {
  return {
    kind: 'stop',
    key: `stop:${o.day}`,
    title: 'Real trading stopped for today',
    body: `Down ${usd(o.lossUsd)}, past the −${usd(o.limitUsd).replace(/\.00$/, '')} daily stop. It opens again at 00:00 UTC.`,
    url: '/account',
    until: (o.day + 1) * 86_400,
    tag: 'daily-stop',
  }
}

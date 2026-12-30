import crypto from 'node:crypto'
import { sendNotification, type PushSubscription, type RequestOptions } from 'web-push'
import { db, now } from '@/lib/db'
import { deadline } from '@/lib/deadline'
import { ensurePush, forgetSaid } from './notify'

/**
 * The engine's half of web push: it sends what's in the outbox (lib/push/notify.ts), paced per wallet so a
 * busy minute never becomes a buzzing phone: one notification every 20 seconds at most (the rest wait their
 * turn), 8 an hour and 40 a day (past that they're dropped; the step log still has everything). When a push service
 * has trouble of its own, the browser it's for gets another try after a pause, longer each time, for as long as the
 * notice is worth sending; your other browsers have it already. A browser whose push service says it's gone (404 or 410)
 * is forgotten, and so is one it keeps refusing; an outage says nothing about a browser. Signed with this server's own keys
 * from .env.local. Never logs an endpoint or a key.
 */

export const PACE = { gapSec: 20, perHour: 8, perDay: 40, maxFails: 20 }
/** Seconds until the next try, after the first that failed, the second, and so on. */
export const PAUSES = [3, 10, 30, 60, 120, 300, 600, 900]
/**
 * What never waits for the others and takes none of their turns: a price alert, asked for with a tap of its own, which rings
 * once; the first notice, which answers a tap; and what one of your browsers still has to get, which was counted when the
 * others got it (its key ends in ~…).
 */
const FREE = "(kind IN ('alert', 'hello') OR key LIKE '%~%')"
/** So many go out side by side: those that keep to the pace, and those. Apart, so a crowd of alerts never stands in the way of a real trade's. */
const PLACES = [8, 12] as const
/** A push service that hasn't answered by then is silent (ms). Its own time-out may end the request without a word (lib/deadline.ts). */
const SILENT_MS = 12_000

export type Sender = (sub: PushSubscription, payload: string, options: RequestOptions) => Promise<unknown>
/** The call to the push service, kept swappable so tests can answer for it. */
export const pushDeps: { send: Sender } = { send: (sub, payload, options) => sendNotification(sub, payload, options) }

function vapid(): { subject: string; publicKey: string; privateKey: string } | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  if (!publicKey || !privateKey) return null
  return { subject: process.env.VAPID_SUBJECT || 'https://nacvik.xyz', publicKey, privateKey }
}

type OutRow = { id: number; wallet: string; kind: string; key: string; title: string; body: string; url: string; tag: string | null; endpoint: string | null; tries: number; at: number; until: number; free: 0 | 1 }
type SubRow = { endpoint: string; wallet: string; p256dh: string; auth: string }

const statusOf = (e: unknown): number | null => {
  const s = (e as { statusCode?: unknown } | null)?.statusCode
  return typeof s === 'number' ? s : null
}
/** The browser unsubscribed, or its subscription expired. */
const gone = (s: number | null) => s === 404 || s === 410
/** Worth another try: no answer, too many requests, or the push service's own trouble. */
const transient = (s: number | null) => s == null || s === 429 || s >= 500

/** So long a pool goes by the list it has read (ms): what comes meanwhile and matters more isn't behind all of it. */
const FRESH_MS = 3_000

/**
 * On their way now: one for each owner, in each of the two, and beside it one for each browser that still has to get
 * something. One slow answer holds up nobody else's, and nothing goes out twice.
 */
const flying = new Map<string, number>()
const laneOf = (n: Pick<OutRow, 'free' | 'wallet' | 'endpoint'>) => (n.free ? `1 ${n.wallet} ${n.endpoint ?? ''}` : `0 ${n.wallet}`)
const busy: [number, number] = [0, 0]
let pruned = 0
let cleared = 0
/** Which notices wait for their next try, and until when. Forgotten with a restart, and then tried at once. */
const later = new Map<number, number>()

/** For tests: every pause is over. */
export const pausesPass = () => later.clear()

/** One notice, to every browser it's for. */
async function deliver(n: OutRow, keys: NonNullable<ReturnType<typeof vapid>>): Promise<'sent' | 'dropped' | null> {
  const d = db()
  const t = now()
  const set = (status: string) => void d.prepare('UPDATE push_outbox SET status = ? WHERE id = ?').run(status, n.id)
  if (!n.free) {
    const { last } = d.prepare(`SELECT MAX(sent_at) AS last FROM push_outbox WHERE wallet = ? AND status = 'sent' AND NOT ${FREE}`).get(n.wallet) as { last: number | null }
    if (last != null && t - last < PACE.gapSec) return null
    const sentSince = (since: number) => (d.prepare(`SELECT COUNT(*) AS n FROM push_outbox WHERE wallet = ? AND status = 'sent' AND NOT ${FREE} AND sent_at > ?`).get(n.wallet, since) as { n: number }).n
    if (sentSince(t - 3_600) >= PACE.perHour || sentSince(t - 86_400) >= PACE.perDay) {
      set('limited')
      return 'dropped'
    }
  }
  const subs = (n.endpoint ? d.prepare('SELECT * FROM push_subs WHERE wallet = ? AND endpoint = ?').all(n.wallet, n.endpoint) : d.prepare('SELECT * FROM push_subs WHERE wallet = ?').all(n.wallet)) as SubRow[]
  if (!subs.length) {
    set('none')
    return null
  }
  if (d.prepare("UPDATE push_outbox SET status = 'sending', tries = tries + 1 WHERE id = ? AND status = 'pending'").run(n.id).changes !== 1) return null

  const payload = JSON.stringify({ title: n.title, body: n.body, url: n.url, tag: n.tag, kind: n.kind, at: n.at })
  const options: RequestOptions = { vapidDetails: keys, TTL: Math.max(60, Math.min(n.until - t, 86_400)), urgency: n.kind === 'ask' || n.kind === 'stop' || n.kind === 'alert' ? 'high' : 'normal', timeout: 10_000 }
  const results = await Promise.allSettled(subs.map(s => deadline(SILENT_MS, () => pushDeps.send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, options))))
  let ok = 0
  const missed: string[] = []
  results.forEach((r, i) => {
    const { endpoint } = subs[i]
    if (r.status === 'fulfilled') {
      ok++
      d.prepare('UPDATE push_subs SET ok_at = ?, fails = 0 WHERE endpoint = ?').run(now(), endpoint)
      return
    }
    const code = statusOf(r.reason)
    if (gone(code)) {
      d.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(endpoint)
      return
    }
    if (transient(code)) missed.push(endpoint)
    else {
      d.prepare('UPDATE push_subs SET fails = fails + 1 WHERE endpoint = ?').run(endpoint)
      d.prepare('DELETE FROM push_subs WHERE endpoint = ? AND fails >= ?').run(endpoint, PACE.maxFails)
    }
    console.error(`push: the ${n.kind} notification wasn’t delivered (${code ?? 'no answer'})`)
  })
  later.delete(n.id)
  if (ok) {
    d.prepare("UPDATE push_outbox SET status = 'sent', sent_at = ? WHERE id = ?").run(now(), n.id)
    for (const endpoint of missed) {
      const key = `${n.key}~${crypto.createHash('sha256').update(endpoint).digest('base64url').slice(0, 16)}`
      const { changes, lastInsertRowid } = d
        .prepare('INSERT OR IGNORE INTO push_outbox (wallet, kind, key, title, body, url, tag, endpoint, tries, at, until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
        .run(n.wallet, n.kind, key, n.title, n.body, n.url, n.tag, endpoint, n.at, n.until)
      if (changes) later.set(Number(lastInsertRowid), now() + PAUSES[0])
    }
    return 'sent'
  }
  if (!missed.length) {
    set('failed')
    return 'dropped'
  }
  set('pending')
  later.set(n.id, now() + PAUSES[Math.min(n.tries, PAUSES.length - 1)])
  return null
}

/** The first one due in each lane. What a browser still has to get, and the first notice, come before alerts, and what's tried again comes after what never was. */
function due(free: 0 | 1): number[] {
  const t = now()
  const paused = JSON.stringify([...later].filter(([, until]) => until > t).map(([id]) => id))
  return db()
    .prepare(
      `SELECT id FROM (
         SELECT id, kind, tries, at, ROW_NUMBER() OVER (PARTITION BY wallet${free ? ', endpoint' : ''} ORDER BY kind = 'alert', at, id) AS nth
         FROM push_outbox WHERE status = 'pending' AND ${FREE} = ? AND id NOT IN (SELECT value FROM json_each(?))
       ) WHERE nth = 1 ORDER BY kind = 'alert', tries > 0, at, id`,
    )
    .pluck()
    .all(free, paused) as number[]
}

/** Fills the places that are free, for as long as anything is due. */
async function pool(free: 0 | 1, keys: NonNullable<ReturnType<typeof vapid>>, did: { sent: number; dropped: number }) {
  /** Whose turn hasn't come: not looked at again before the next call. */
  const waits = new Set<string>()
  let list: number[] = []
  let read = -Infinity
  const next = (): OutRow | undefined => {
    for (let fresh = false; ; ) {
      if (!fresh && (!list.length || Date.now() - read > FRESH_MS)) {
        list = due(free)
        read = Date.now()
        fresh = true
      }
      const id = list.shift()
      if (id == null && fresh) return undefined
      // As it stands now: since the list was read, its browser may have connected a wallet, or changed its address.
      const n = id == null ? undefined : (db().prepare("SELECT *, ? AS free FROM push_outbox WHERE id = ? AND status = 'pending' AND until > ?").get(free, id, now()) as OutRow | undefined)
      if (n && !waits.has(laneOf(n)) && !flying.has(laneOf(n))) return n
    }
  }
  const work = async () => {
    busy[free]++
    try {
      for (let n = next(); n; n = next()) {
        const lane = laneOf(n)
        flying.set(lane, n.id)
        try {
          const what = await deliver(n, keys)
          if (what) did[what]++
          else waits.add(lane)
        } finally {
          flying.delete(lane)
        }
      }
    } finally {
      busy[free]--
    }
  }
  await Promise.all(Array.from({ length: PLACES[free] - busy[free] }, work))
}

/** Sends what's due, beside whatever is still on its way. The engine calls it every few seconds and waits for none of it. */
export async function drainPush(): Promise<{ sent: number; dropped: number }> {
  const did = { sent: 0, dropped: 0 }
  const keys = vapid()
  if (!keys) return did
  ensurePush()
  const d = db()
  const t = now()
  if (t - pruned > 3_600) {
    pruned = t
    d.prepare("DELETE FROM push_outbox WHERE at < ? AND status NOT IN ('pending', 'sending')").run(t - 30 * 86_400)
    for (const [id, until] of later) if (until < t - 3_600) later.delete(id)
  }
  if (t - cleared > 60) {
    cleared = t
    forgetSaid(t)
  }
  // A send cut short (the engine restarted mid-send) gets its next try, if it's still worth sending.
  d.prepare("UPDATE push_outbox SET status = 'pending' WHERE status = 'sending' AND id NOT IN (SELECT value FROM json_each(?))").run(JSON.stringify([...flying.values()]))
  d.prepare("UPDATE push_outbox SET status = 'stale' WHERE status = 'pending' AND until <= ?").run(t)
  await Promise.all([pool(0, keys, did), pool(1, keys, did)])
  return did
}

import { sendNotification, type PushSubscription, type RequestOptions } from 'web-push'
import { db, now } from '@/lib/db'
import { ensurePush } from './notify'

/**
 * The engine's half of web push: it sends what's in the outbox (lib/push/notify.ts), paced per wallet so a
 * busy minute never becomes a buzzing phone: one notification every 20 seconds at most (the rest wait their
 * turn), 8 an hour and 40 a day (past that they're dropped; the step log still has everything). A browser
 * whose push service says it's gone (404 or 410) is forgotten, and so is one that keeps failing. Signed with
 * this server's own keys from .env.local. Never logs an endpoint or a key.
 */

export const PACE = { gapSec: 20, perHour: 8, perDay: 40, tries: 3, maxFails: 20 }

export type Sender = (sub: PushSubscription, payload: string, options: RequestOptions) => Promise<unknown>
/** The call to the push service, kept swappable so tests can answer for it. */
export const pushDeps: { send: Sender } = { send: (sub, payload, options) => sendNotification(sub, payload, options) }

function vapid(): { subject: string; publicKey: string; privateKey: string } | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  if (!publicKey || !privateKey) return null
  return { subject: process.env.VAPID_SUBJECT || 'https://parallaxpay.xyz', publicKey, privateKey }
}

type OutRow = { id: number; wallet: string; kind: string; key: string; title: string; body: string; url: string; tag: string | null; endpoint: string | null; tries: number; at: number; until: number }
type SubRow = { endpoint: string; wallet: string; p256dh: string; auth: string }

const statusOf = (e: unknown): number | null => {
  const s = (e as { statusCode?: unknown } | null)?.statusCode
  return typeof s === 'number' ? s : null
}
/** The browser unsubscribed, or its subscription expired. */
const gone = (s: number | null) => s === 404 || s === 410
/** Worth another try: no answer, too many requests, or the push service's own trouble. */
const transient = (s: number | null) => s == null || s === 429 || s >= 500

let draining = false
let pruned = 0

/** Sends what's due, one per wallet per call. The engine calls it every few seconds. */
export async function drainPush(): Promise<{ sent: number; dropped: number }> {
  const keys = vapid()
  if (draining || !keys) return { sent: 0, dropped: 0 }
  draining = true
  let sent = 0
  let dropped = 0
  try {
    ensurePush()
    const d = db()
    const t = now()
    if (t - pruned > 3_600) {
      pruned = t
      d.prepare("DELETE FROM push_outbox WHERE at < ? AND status != 'pending'").run(t - 30 * 86_400)
    }
    d.prepare("UPDATE push_outbox SET status = 'stale' WHERE status = 'pending' AND until <= ?").run(t)
    // A send cut short (the engine restarted mid-send) gets its next try.
    d.prepare("UPDATE push_outbox SET status = 'pending' WHERE status = 'sending' AND at < ?").run(t - 120)
    const rows = d.prepare("SELECT * FROM push_outbox WHERE status = 'pending' ORDER BY at, id LIMIT 200").all() as OutRow[]
    const turn = new Set<string>()
    for (const n of rows) {
      if (turn.has(n.wallet)) continue
      turn.add(n.wallet)
      const last = (d.prepare("SELECT MAX(sent_at) AS t FROM push_outbox WHERE wallet = ? AND status = 'sent'").get(n.wallet) as { t: number | null }).t
      if (last != null && t - last < PACE.gapSec) continue
      const sentSince = (since: number) => (d.prepare("SELECT COUNT(*) AS n FROM push_outbox WHERE wallet = ? AND status = 'sent' AND sent_at > ?").get(n.wallet, since) as { n: number }).n
      if (sentSince(t - 3_600) >= PACE.perHour || sentSince(t - 86_400) >= PACE.perDay) {
        d.prepare("UPDATE push_outbox SET status = 'limited' WHERE id = ?").run(n.id)
        dropped++
        continue
      }
      const subs = (n.endpoint ? d.prepare('SELECT * FROM push_subs WHERE wallet = ? AND endpoint = ?').all(n.wallet, n.endpoint) : d.prepare('SELECT * FROM push_subs WHERE wallet = ?').all(n.wallet)) as SubRow[]
      if (!subs.length) {
        d.prepare("UPDATE push_outbox SET status = 'none' WHERE id = ?").run(n.id)
        continue
      }
      if (d.prepare("UPDATE push_outbox SET status = 'sending', tries = tries + 1 WHERE id = ? AND status = 'pending'").run(n.id).changes !== 1) continue

      const payload = JSON.stringify({ title: n.title, body: n.body, url: n.url, tag: n.tag, kind: n.kind, at: n.at })
      const options: RequestOptions = { vapidDetails: keys, TTL: Math.max(60, Math.min(n.until - t, 86_400)), urgency: n.kind === 'ask' || n.kind === 'stop' ? 'high' : 'normal', timeout: 10_000 }
      const results = await Promise.allSettled(subs.map(s => pushDeps.send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, options)))
      let ok = 0
      let retry = 0
      results.forEach((r, i) => {
        const endpoint = subs[i].endpoint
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
        if (transient(code)) retry++
        d.prepare('UPDATE push_subs SET fails = fails + 1 WHERE endpoint = ?').run(endpoint)
        d.prepare('DELETE FROM push_subs WHERE endpoint = ? AND fails >= ?').run(endpoint, PACE.maxFails)
        console.error(`push: the ${n.kind} notification wasn’t delivered (${code ?? 'no answer'})`)
      })
      if (ok) {
        d.prepare("UPDATE push_outbox SET status = 'sent', sent_at = ? WHERE id = ?").run(now(), n.id)
        sent++
      } else if (retry && n.tries + 1 < PACE.tries) {
        d.prepare("UPDATE push_outbox SET status = 'pending' WHERE id = ?").run(n.id)
      } else {
        d.prepare("UPDATE push_outbox SET status = 'failed' WHERE id = ?").run(n.id)
        dropped++
      }
    }
  } finally {
    draining = false
  }
  return { sent, dropped }
}

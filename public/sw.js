/*
 * Nacvik's service worker, for notifications only: price gets to a line you drew, your setup comes up, your agent asks,
 * opens a trade on its own, a stop or take profit fills on one of its trades, or real trading stops for the day. The server
 * sends a push, this shows it, and a tap opens the page it names. No caching and no fetch handler: pages load the way they always do.
 */

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

/** An alert that comes late, to a phone that was off or after a pause of ours, says so. That yours are about to end is still to come. */
const late = n => {
  const min = n.kind === 'alert' && n.tag !== 'alerts-end' && typeof n.at === 'number' ? (Date.now() / 1000 - n.at) / 60 : 0
  return min <= 10 ? '' : `That was ${min < 90 ? `${Math.round(min)} minutes` : `${Math.round(min / 60)} hours`} ago. `
}

self.addEventListener('push', event => {
  let n = {}
  try {
    n = event.data ? event.data.json() : {}
  } catch {
    n = { body: event.data ? event.data.text() : '' }
  }
  const options = {
    body: late(n) + (typeof n.body === 'string' ? n.body : ''),
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    data: { url: typeof n.url === 'string' && n.url.startsWith('/') ? n.url : '/' },
    timestamp: typeof n.at === 'number' ? n.at * 1000 : Date.now(),
  }
  if (typeof n.tag === 'string' && n.tag) {
    options.tag = n.tag
    options.renotify = true
  }
  // An ask waits for your answer, so it stays on screen until you act on it.
  if (n.kind === 'ask') options.requireInteraction = true
  event.waitUntil(self.registration.showNotification(typeof n.title === 'string' && n.title ? n.title : 'Nacvik', options))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin)
  if (target.origin !== self.location.origin) return
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const open = windows.find(c => new URL(c.url).origin === target.origin)
      if (!open) return self.clients.openWindow(target.href)
      const focused = (await open.focus().catch(() => null)) || open
      const at = new URL(focused.url)
      const there = at.pathname === target.pathname && (!target.search || at.search === target.search)
      if (!there && 'navigate' in focused) await focused.navigate(target.href).catch(() => null)
    })(),
  )
})

const keyBytes = b64 => {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(s, c => c.charCodeAt(0))
}

// The browser swapped the subscription (it expired or was renewed): the server hears about the new one.
self.addEventListener('pushsubscriptionchange', event => {
  event.waitUntil(
    (async () => {
      const old = event.oldSubscription || null
      let sub = event.newSubscription || null
      if (!sub) {
        let key = old && old.options ? old.options.applicationServerKey : null
        if (!key) {
          const b = await fetch('/api/push', { credentials: 'same-origin' }).then(r => r.json()).catch(() => ({}))
          if (!b.publicKey) return
          key = keyBytes(b.publicKey)
        }
        sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
      }
      await fetch('/api/push', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'subscribe', subscription: sub.toJSON(), replaces: old ? old.endpoint : null }),
      })
    })().catch(() => null),
  )
})

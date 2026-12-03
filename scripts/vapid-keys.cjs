// Web push keys for this machine, made once and kept in .env.local (never printed, never copied between
// machines: each server signs its own notifications, and the browser subscribes with that server's public key).
//   node scripts/vapid-keys.cjs            (adds the keys to ./.env.local if they're missing)
// The keys are a P-256 pair in the form web-push uses: the public key is the uncompressed point, the private
// key the 32-byte scalar, both base64url.
const fs = require('node:fs')
const path = require('node:path')
const { generateKeyPairSync } = require('node:crypto')

const file = path.join(process.cwd(), '.env.local')
const have = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
if (/^VAPID_PRIVATE_KEY=./m.test(have)) {
  console.log('push keys: already there')
  process.exit(0)
}
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
const pub = publicKey.export({ format: 'jwk' })
const priv = privateKey.export({ format: 'jwk' })
const point = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, 'base64url'), Buffer.from(pub.y, 'base64url')]).toString('base64url')
// Push services want an https (or mailto) subject; a local http address falls back to the public site.
const own = (have.match(/^NEXT_PUBLIC_SITE_URL=(.+)$/m)?.[1] ?? '').trim()
const site = own.startsWith('https://') ? own : 'https://parallaxpay.xyz'
const lines = [`VAPID_PUBLIC_KEY=${point}`, `VAPID_PRIVATE_KEY=${priv.d}`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY=${point}`, `VAPID_SUBJECT=${site}`]
// Blank placeholders (from .env.example) go, so each key appears once.
const kept = have.replace(/^(VAPID_PUBLIC_KEY|VAPID_PRIVATE_KEY|NEXT_PUBLIC_VAPID_PUBLIC_KEY|VAPID_SUBJECT)=[ \t]*\r?\n?/gm, '')
fs.writeFileSync(file, (kept && !kept.endsWith('\n') ? kept + '\n' : kept) + lines.join('\n') + '\n', { mode: 0o600 })
fs.chmodSync(file, 0o600)
console.log('push keys: added to .env.local')

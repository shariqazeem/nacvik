import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import config from '../next.config'

/** No link in the app leads nowhere, and every old address still leads somewhere. */

const files = (dir: string, ends: RegExp) => fs.readdirSync(path.join(process.cwd(), dir), { recursive: true, encoding: 'utf8' }).filter(f => ends.test(f)).map(f => `${dir}/${f}`)
/** Every page, as the parts of its address. [name] is any name. */
const PAGES = files('app', /(^|\/)page\.tsx$/).map(f => f.split('/').slice(1, -1))
const parts = (href: string) => href.split(/[?#]/)[0].split('/').filter(Boolean)
const page = (href: string) => PAGES.find(p => p.length === parts(href).length && p.every((x, i) => x === parts(href)[i] || x.startsWith('[')))

test('every link in the app leads to a page', () => {
  const links = new Map<string, string>()
  for (const f of ['app', 'components', 'lib'].flatMap(d => files(d, /\.tsx?$/)))
    for (const [, , to] of fs.readFileSync(path.join(process.cwd(), f), 'utf8').matchAll(/(?:href(?:=\{?|: )|\[)(['"`])(\/[^'"`]*)/g)) {
      // What's worked out in an address stands for one name: `/r/${name}`.
      const at = to.split('${')[0]
      links.set(at.endsWith('/') && at !== '/' ? `${at}x` : at, f)
    }
  assert.ok(links.size > 25, `${links.size} of them`)
  for (const [to, f] of links) if (!to.startsWith('/api/')) assert.ok(page(to), `${f}: ${to}`)
})

test('a link to any page shows its words and a picture where it’s shared', async () => {
  const { shared } = await import('../lib/share')
  const { title, openGraph, twitter, alternates } = shared({ title: 'How it works', description: 'In five steps.', path: '/how' })
  const [o, t] = [openGraph, twitter] as unknown as { title: string; description: string; images: { url: string; width: number; height: number }[] }[]
  assert.deepEqual([title, o.title, t.title, o.description, t.description, alternates!.canonical], ['How it works', 'How it works · Nacvik', 'How it works · Nacvik', 'In five steps.', 'In five steps.', '/how'])
  assert.equal(shared({ title: 'Trade', headline: 'Chart and trade', description: '', path: '/trade' }).openGraph!.title, 'Chart and trade')
  for (const { images: [card] } of [o, t]) {
    const png = fs.readFileSync(path.join(process.cwd(), 'app', card.url))
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [card.width, card.height])
  }
  // A page's own openGraph takes the place of the site's, picture and all: four pages were shared without one.
  for (const f of files('app', /(^|\/)page\.tsx$/))
    if (/openGraph:/.test(fs.readFileSync(path.join(process.cwd(), f), 'utf8'))) assert.ok(fs.existsSync(path.join(process.cwd(), path.dirname(f), 'opengraph-image.tsx')), `${f}: use shared() from lib/share.ts`)
})

test('an old address leads to a page, and there’s none left behind it', async () => {
  const old = await config.redirects!()
  assert.ok(old.length > 3)
  for (const { source, destination } of old) {
    assert.ok(page(destination), `${source} leads to ${destination}`)
    assert.equal(page(source.replace('/:path*', '')), undefined, `${source}: nobody would ever see that page`)
  }
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ImageResponse } from 'next/og'
import { publicAgent } from '@/lib/agent/public'
import { agentCard, cardOf } from '@/lib/og/agent'
import { OG_SIZE, ogFonts } from '@/lib/og/card'

/**
 * The card an agent's public link shows: how far its practice has got, its ring, its name, and what its trades made,
 * losses too. Every number is the server's. When there's no such agent, it's the site's own card.
 */
export const alt = 'An AI trading agent on Nacvik: how close its practice is to Ready, and what its trades made.'
export const size = OG_SIZE
export const contentType = 'image/png'
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** The last cards drawn: one takes a second, and says the same until a trade closes. */
const drawn = new Map<string, { said: string; png: ArrayBuffer }>()
const MOST = 40

const png = (body: BodyInit) => new Response(body, { headers: { 'content-type': contentType, 'cache-control': 'public, max-age=300' } })

export default async function Image({ params }: { params: Promise<{ name: string }> }) {
  const { name } = await params
  let a = null
  try {
    a = publicAgent(decodeURIComponent(name))
  } catch {}
  if (!a) return png(new Uint8Array(readFileSync(join(process.cwd(), 'app/opengraph-image.png'))))
  const card = cardOf(a)
  const said = JSON.stringify([card.state, card.facts, card.ring.loops.length, card.climb.steps.length, card.ring.pot])
  const had = drawn.get(a.name)
  if (had?.said === said) return png(had.png)
  const made = await new ImageResponse(agentCard(card), { ...size, fonts: ogFonts() }).arrayBuffer()
  drawn.delete(a.name)
  drawn.set(a.name, { said, png: made })
  if (drawn.size > MOST) drawn.delete(drawn.keys().next().value!)
  return png(made)
}

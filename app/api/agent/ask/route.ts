import type { NextRequest } from 'next/server'
import { fail, signedIn } from '@/lib/api'
import { askStream, claudeOn } from '@/lib/agent/claude'
import { recordOf } from '@/lib/agent/mind'

export const dynamic = 'force-dynamic'

// Plenty for a real conversation, and a ceiling on what one person can spend.
const recent = new Map<string, number[]>()
function allowed(wallet: string): boolean {
  const t = Date.now()
  const hits = (recent.get(wallet) ?? []).filter(x => t - x < 3_600_000)
  if (hits.length >= 30) return false
  hits.push(t)
  recent.set(wallet, hits)
  if (recent.size > 5_000) recent.clear()
  return true
}

/** Ask your agent about your own trading: it answers from your record, streamed as it writes. */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Make a trade first, then ask your agent about it.', 401)
  if (!claudeOn()) return fail('Your agent’s AI isn’t switched on yet.', 503)
  if (!allowed(wallet)) return fail('That’s a lot of questions for one hour. Ask again in a while.', 429)
  const b = (await req.json().catch(() => ({}))) as { question?: unknown; history?: unknown }
  const question = String(b.question ?? '').trim().slice(0, 600)
  if (!question) return fail('Ask your agent a question.')
  const history = (Array.isArray(b.history) ? b.history : [])
    .filter((h): h is { role: 'user' | 'assistant'; text: string } => Boolean(h) && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string')
    .slice(-8)
    .map(h => ({ role: h.role, text: h.text.slice(0, 2000) }))
  const stream = askStream(recordOf(wallet), history, question)
  const enc = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const ev of stream) {
          if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') controller.enqueue(enc.encode(ev.delta.text))
        }
      } catch (e) {
        console.error('ask', e instanceof Error ? e.message : e)
        controller.enqueue(enc.encode('\n\nI lost the thread there. Ask me again.'))
      }
      controller.close()
    },
    cancel() {
      stream.abort()
    },
  })
  return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } })
}

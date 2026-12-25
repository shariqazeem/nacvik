import type { NextRequest } from 'next/server'
import { clientIp, fail, perHour, signedIn } from '@/lib/api'
import { askRecord, CLAUDE_OFF, recordAnswer } from '@/lib/agent/answer'
import { askStream, ClaudeBudgetError, claudeOn } from '@/lib/agent/claude'
import { plainStream } from '@/lib/agent/plain'
import { isGuest } from '@/lib/session'

export const dynamic = 'force-dynamic'

// Plenty for a real conversation, and a ceiling on what one person, or one address making guests, can
// spend. Everyone's questions together have an hourly cap and a share of the day (lib/agent/budget.ts).
const perWallet = perHour(30)
const perAddress = perHour(20)

const TEXT = { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }

/**
 * Ask your agent about your own trading: it answers from your record in plain sentences, streamed as it
 * writes. Once today's Claude limit for questions is reached, or with no Claude at all, the answer comes from
 * the record without it, and says so.
 */
export async function POST(req: NextRequest) {
  const wallet = signedIn(req)
  // An old practice session (a guest) has no record to answer from now: it asks with a wallet.
  if (!wallet || isGuest(wallet)) return fail('Connect your Solana wallet, then ask your agent about your trades.', 401)
  if (!perWallet(wallet)) return fail('That’s a lot of questions for one hour. Ask again in a while.', 429)
  if (!perAddress(clientIp(req))) return fail('That’s a lot of questions from here for one hour. Ask again in a while.', 429)
  const b = (await req.json().catch(() => ({}))) as { question?: unknown; history?: unknown }
  const question = String(b.question ?? '').trim().slice(0, 600)
  if (!question) return fail('Ask your agent a question.')
  if (!claudeOn()) return new Response(recordAnswer(wallet, question, CLAUDE_OFF), { headers: TEXT })
  const history = (Array.isArray(b.history) ? b.history : [])
    .filter((h): h is { role: 'user' | 'assistant'; text: string } => Boolean(h) && (h.role === 'user' || h.role === 'assistant') && typeof h.text === 'string')
    .slice(-8)
    .map(h => ({ role: h.role, text: h.text.slice(0, 2000) }))
  let stream: ReturnType<typeof askStream>
  try {
    stream = askStream(askRecord(wallet), history, question)
  } catch (e) {
    if (!(e instanceof ClaudeBudgetError)) throw e
    if (e.why === 'hour') return fail('Your agent is answering a lot of questions right now. Ask again in a few minutes.', 429)
    return new Response(recordAnswer(wallet, question), { headers: TEXT })
  }
  const enc = new TextEncoder()
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const plain = plainStream()
      try {
        for await (const ev of stream) {
          if (ev.type !== 'content_block_delta' || ev.delta.type !== 'text_delta') continue
          const text = plain.push(ev.delta.text)
          if (text) controller.enqueue(enc.encode(text))
        }
        const rest = plain.end()
        if (rest) controller.enqueue(enc.encode(rest))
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
  return new Response(body, { headers: TEXT })
}

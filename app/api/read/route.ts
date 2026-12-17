import type { NextRequest } from 'next/server'
import { clientIp, fail, perHour } from '@/lib/api'
import { isAddress, readHeld, ReadError, type AddressRead, type ReadErrorCode, type ReadStep } from '@/lib/live/readaddress'

export const dynamic = 'force-dynamic'

/** Reads asked for from one IP in an hour, held ones included. */
const fromHere = perHour(8)
/** New reads across everyone in an hour: each costs Pacifica's window and one Claude call. */
const newOnes = perHour(60)

const SAY: Record<ReadErrorCode, string> = {
  address: 'That isn’t a Solana address.',
  none: 'No trades on Pacifica for this address yet.',
  private: 'This trader keeps their Pacifica account private, so Nacvik doesn’t read it.',
  busy: 'Lots of reads right now. Try again in a few minutes.',
  pacifica: 'Pacifica didn’t answer. Try again in a minute.',
}

export type ReadLine = ReadStep | { step: 'tick' } | { step: 'done'; read: AddressRead } | { step: 'error'; error: string; code: ReadErrorCode | 'limit' }

/**
 * Read my trades by address. The address comes in the body, not the URL, so no log keeps it. The answer
 * streams one JSON line per step (fills read so far, orders, trades found, writing), then the read.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as { address?: unknown } | null
  const address = typeof body?.address === 'string' ? body.address.trim() : ''
  if (!isAddress(address)) return fail(SAY.address)
  if (!fromHere(clientIp(req))) return fail('That’s 8 reads from here this hour. Try again later.', 429)

  const enc = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (line: ReadLine) => {
        try {
          controller.enqueue(enc.encode(`${JSON.stringify(line)}\n`))
        } catch {
          // They left; the read still finishes and is held for the next ask.
        }
      }
      // A line every 10 s while it waits in line or for Pacifica, so no proxy closes a quiet stream.
      const beat = setInterval(() => send({ step: 'tick' }), 10_000)
      try {
        const read = await readHeld(address, send, () => newOnes('all'))
        send({ step: 'done', read })
      } catch (e) {
        const code: ReadErrorCode = e instanceof ReadError ? e.code : 'pacifica'
        // Something other than Pacifica's answer went wrong: logged without any address in it.
        if (!(e instanceof ReadError)) console.error(`read: ${String(e instanceof Error ? e.stack ?? e.message : e).replace(/[1-9A-HJ-NP-Za-km-z]{32,44}/g, ':w')}`)
        send({ step: 'error', code, error: SAY[code] })
      } finally {
        clearInterval(beat)
        try {
          controller.close()
        } catch {
          // Already closed.
        }
      }
    },
  })
  return new Response(stream, { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' } })
}

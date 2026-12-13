import type { NextRequest } from 'next/server'
import { clientIp, fail, json, perHour, signedIn } from '@/lib/api'
import { acceptPass, passInfo } from '@/lib/agent/pass'
import { relearn } from '@/lib/agent/trader'
import { setAgentMode } from '@/lib/live/real'

export const dynamic = 'force-dynamic'

const looks = perHour(120)
const accepts = perHour(10)

type Ctx = { params: Promise<{ code: string }> }

/** What a link passes on: the agent's name, its dated record and rules. Open to anyone holding the link; never the wallet. */
export async function GET(req: NextRequest, { params }: Ctx) {
  if (!looks(clientIp(req))) return fail('Too many looks for one hour. Try again in a while.', 429)
  const { code } = await params
  const info = passInfo(code)
  if (!info) return fail('That link isn’t right. Ask for a new one.', 404)
  return json({ pass: info })
}

/** Accepts the link: your agent takes the skill, and earns every step again on your account. */
export async function POST(req: NextRequest, { params }: Ctx) {
  const wallet = signedIn(req)
  if (!wallet) return fail('Connect your Solana wallet first.', 401)
  if (!accepts(wallet)) return fail('Too many tries for one hour. Try again in a while.', 429)
  const { code } = await params
  try {
    const inherited = acceptPass(wallet, code)
    // Trust starts again: real money waits until the new skill has earned its steps on this account.
    try {
      setAgentMode(wallet, 'off')
    } catch {
      // No real account yet: nothing to turn off.
    }
    relearn(wallet)
    return json({ inherited })
  } catch (e) {
    return fail(e instanceof Error ? e.message : 'That didn’t go through. Try again.')
  }
}
